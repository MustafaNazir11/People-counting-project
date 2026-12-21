"""Request-level protection: per-IP rate limits, a request-body cap and security headers.

shortcut: limits live in process memory, so each Uvicorn worker counts on its own and a
restart resets them; move to Redis if you run several workers or hosts. Volumetric DDoS
must be stopped at the edge (Cloudflare / AWS Shield); this only blunts app-layer floods.
"""

import os
import time
from ipaddress import ip_address, ip_network

from fastapi import HTTPException, Request
from starlette.responses import JSONResponse


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


class RateLimiter:
    """Fixed window: at most `limit` hits per key per `window` seconds.
    Two numbers per key, so a flood from many addresses costs little memory."""

    MAX_KEYS = 50_000

    def __init__(self, limit: int, window: float):
        self.limit, self.window = limit, window
        self.hits: dict[str, list] = {}  # key -> [window_start, count]

    def _entry(self, key: str, now: float) -> list:
        entry = self.hits.get(key)
        if entry is None or entry[0] <= now - self.window:
            if entry is None and len(self.hits) >= self.MAX_KEYS:
                self._prune(now)
            entry = self.hits[key] = [now, 0]
        return entry

    def _prune(self, now: float) -> None:
        for k in [k for k, (start, _) in self.hits.items() if start <= now - self.window]:
            del self.hits[k]
        if len(self.hits) >= self.MAX_KEYS:  # all still active: drop the oldest half
            for k in list(self.hits)[: self.MAX_KEYS // 2]:
                del self.hits[k]

    def blocked(self, key: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        return self._entry(key, now)[1] >= self.limit

    def hit(self, key: str, now: float | None = None) -> bool:
        """Record a hit; True if the key is now over its limit (this hit is refused)."""
        now = time.monotonic() if now is None else now
        entry = self._entry(key, now)
        if entry[1] >= self.limit:
            return True
        entry[1] += 1
        return False

    def reset(self, key: str) -> None:
        self.hits.pop(key, None)


def _is_local(addr: str | None) -> bool:
    try:
        return addr is not None and ip_address(addr).is_loopback
    except ValueError:
        return False


def _limit_key(addr: str) -> str:
    """IPv6 hosts get a whole /64, so one host could rotate addresses: count per /64."""
    try:
        ip = ip_address(addr)
    except ValueError:
        return addr
    return str(ip_network(f"{ip}/64", strict=False)) if ip.version == 6 else addr


def client_ip(headers: dict[str, str], peer: str | None) -> str:
    """The real client address, as a rate-limit key. X-Forwarded-For is used only when the
    peer is a local proxy (nginx / cloudflared on this host): walking from the right, local
    hops are skipped and the first other address is the one our proxy saw. Entries further
    left were written by the client and are ignored, as is CF-Connecting-IP (forgeable
    when nginx, not Cloudflare, is in front)."""
    addr = peer or "unknown"
    if _is_local(peer):
        for hop in reversed(headers.get("x-forwarded-for", "").split(",")):
            hop = hop.strip()
            if hop and not _is_local(hop):
                addr = hop
                break
    return _limit_key(addr)


def request_ip(request: Request) -> str:
    return client_ip(
        {k.lower(): v for k, v in request.headers.items()},
        request.client.host if request.client else None,
    )


# Failed logins: per client address, and per account so a botnet cannot spread guesses.
LOGIN_FAILURES_PER_IP = RateLimiter(_env_int("LOGIN_MAX_FAILURES_PER_IP", 10), 15 * 60)
LOGIN_FAILURES_PER_ACCOUNT = RateLimiter(_env_int("LOGIN_MAX_FAILURES_PER_ACCOUNT", 5), 15 * 60)

_TOO_MANY_LOGINS = HTTPException(
    status_code=429,
    detail="Too many failed sign-in attempts. Please wait 15 minutes and try again.",
    headers={"Retry-After": "900"},
)


def check_login_allowed(request: Request, account: str) -> None:
    if LOGIN_FAILURES_PER_IP.blocked(request_ip(request)) or LOGIN_FAILURES_PER_ACCOUNT.blocked(account):
        raise _TOO_MANY_LOGINS


def record_login_failure(request: Request, account: str) -> None:
    LOGIN_FAILURES_PER_IP.hit(request_ip(request))
    LOGIN_FAILURES_PER_ACCOUNT.hit(account)


def record_login_success(account: str) -> None:
    LOGIN_FAILURES_PER_ACCOUNT.reset(account)


SECURITY_HEADERS = [
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"no-referrer"),
    (b"strict-transport-security", b"max-age=31536000; includeSubDomains"),
    (b"cross-origin-opener-policy", b"same-origin"),
]
# The API returns JSON and files only, so nothing it serves may run scripts or be framed.
API_CSP = (b"content-security-policy", b"default-src 'none'; frame-ancestors 'none'")
DOCS_PATHS = ("/docs", "/redoc")  # Swagger UI loads its scripts from a CDN


class _BodyTooLarge(HTTPException):
    # An HTTPException so FastAPI's body parsing re-raises it as a 413, not a generic 400.
    def __init__(self):
        super().__init__(status_code=413, detail="Request body is too large.")


class SecurityMiddleware:
    """Pure ASGI (so it can count a streamed body): per-IP request rate limit,
    request-body cap, and security headers on every response."""

    def __init__(self, app):
        self.app = app
        self.max_body = _env_int("MAX_REQUEST_BODY_BYTES", 1_000_000)
        self.limiter = RateLimiter(_env_int("RATE_LIMIT_PER_MINUTE", 300), 60)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        peer = scope["client"][0] if scope.get("client") else None
        if self.limiter.hit(client_ip(headers, peer)):
            return await self._reply(send, 429, "Too many requests. Please slow down.", [(b"retry-after", b"60")])

        length = headers.get("content-length", "")
        if length.isdigit() and int(length) > self.max_body:
            return await self._reply(send, 413, "Request body is too large.")

        received = 0

        async def capped_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_body:  # chunked bodies carry no Content-Length
                    raise _BodyTooLarge
            return message

        is_docs = scope["path"].startswith(DOCS_PATHS) or scope["path"] == "/openapi.json"
        started = False

        async def send_with_headers(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
                extra = SECURITY_HEADERS if is_docs else [*SECURITY_HEADERS, API_CSP]
                message["headers"] = [*message.get("headers", []), *extra]
            await send(message)

        try:
            await self.app(scope, capped_receive, send_with_headers)
        except _BodyTooLarge:
            if not started:
                await self._reply(send_with_headers, 413, "Request body is too large.")

    @staticmethod
    async def _reply(send, status: int, detail: str, extra_headers=()):
        response = JSONResponse({"detail": detail}, status_code=status)
        response.raw_headers.extend(extra_headers)
        await send({"type": "http.response.start", "status": status, "headers": response.raw_headers})
        await send({"type": "http.response.body", "body": response.body})
