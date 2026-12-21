import pytest
from fastapi import FastAPI, HTTPException, Request
from httpx import ASGITransport, AsyncClient

from app import security
from app.security import RateLimiter, SecurityMiddleware, client_ip


def test_rate_limiter_window():
    rl = RateLimiter(limit=2, window=10)
    assert not rl.hit("a", now=0) and not rl.hit("a", now=1)
    assert rl.hit("a", now=2)            # third hit in the window is refused
    assert not rl.hit("b", now=2)        # keys are independent
    assert not rl.hit("a", now=10.5)     # first hit expired
    rl.reset("a")
    assert not rl.blocked("a", now=11)


def test_rate_limiter_memory_is_bounded(monkeypatch):
    monkeypatch.setattr(RateLimiter, "MAX_KEYS", 10)
    rl = RateLimiter(limit=5, window=60)
    for i in range(100):
        rl.hit(f"ip{i}", now=i * 0.01)
    assert len(rl.hits) <= 10


def test_client_ip_trusts_proxy_headers_only_from_localhost():
    fwd = {"x-forwarded-for": "6.6.6.6, 1.2.3.4", "cf-connecting-ip": "5.5.5.5"}
    assert client_ip(fwd, "203.0.113.9") == "203.0.113.9"   # remote peer: headers are forgeable
    assert client_ip(fwd, "127.0.0.1") == "1.2.3.4"          # rightmost hop; client-written ones ignored
    # cloudflared -> nginx -> app: nginx appends 127.0.0.1, which is skipped.
    assert client_ip({"x-forwarded-for": "6.6.6.6, 1.2.3.4, 127.0.0.1"}, "127.0.0.1") == "1.2.3.4"
    assert client_ip({}, "127.0.0.1") == "127.0.0.1"
    assert client_ip({}, None) == "unknown"


def test_ipv6_clients_are_limited_per_64():
    a = client_ip({}, "2001:db8:1:2:aaaa::1")
    b = client_ip({}, "2001:db8:1:2:ffff::9")
    assert a == b == "2001:db8:1:2::/64"
    assert client_ip({}, "2001:db8:1:3::1") != a


def test_pdf_renders_are_capped(monkeypatch):
    import asyncio
    from app.services import pdf_service

    async def scenario():
        monkeypatch.setattr(pdf_service, "_PDF_SLOTS", asyncio.Semaphore(0))  # every slot busy
        monkeypatch.setattr(pdf_service, "PDF_QUEUE_TIMEOUT_S", 0.05)
        monkeypatch.setattr(pdf_service, "render_html", lambda r, lang: "<p></p>")
        with pytest.raises(asyncio.TimeoutError):
            await pdf_service.render_pdf({"lines": []}, "en")

    asyncio.run(scenario())


def _app(monkeypatch, per_minute=100, max_body=100):
    monkeypatch.setenv("RATE_LIMIT_PER_MINUTE", str(per_minute))
    monkeypatch.setenv("MAX_REQUEST_BODY_BYTES", str(max_body))
    app = FastAPI()
    app.add_middleware(SecurityMiddleware)

    @app.post("/echo")
    async def echo(request: Request):
        return {"n": len(await request.body())}

    return AsyncClient(transport=ASGITransport(app=app), base_url="http://t")


@pytest.mark.asyncio
async def test_headers_body_cap_and_rate_limit(monkeypatch):
    async with _app(monkeypatch, per_minute=3) as c:
        ok = await c.post("/echo", content=b"x" * 10)
        assert ok.json() == {"n": 10}
        assert ok.headers["x-content-type-options"] == "nosniff"
        assert ok.headers["x-frame-options"] == "DENY"
        assert "default-src 'none'" in ok.headers["content-security-policy"]

        big = await c.post("/echo", content=b"x" * 101)
        assert big.status_code == 413

        async def chunks():  # streamed: no Content-Length to check up front
            for _ in range(5):
                yield b"x" * 30

        streamed = await c.post("/echo", content=chunks())
        assert streamed.status_code == 413

        limited = await c.post("/echo", content=b"")
        assert limited.status_code == 429 and limited.headers["retry-after"] == "60"


def _req(ip="9.9.9.9"):
    return Request({"type": "http", "headers": [], "client": (ip, 1)})


def test_login_lockout_per_account_and_ip(monkeypatch):
    monkeypatch.setattr(security, "LOGIN_FAILURES_PER_IP", RateLimiter(10, 900))
    monkeypatch.setattr(security, "LOGIN_FAILURES_PER_ACCOUNT", RateLimiter(5, 900))
    for i in range(5):  # different addresses, one account (spread-out guessing)
        security.check_login_allowed(_req(f"1.1.1.{i}"), "a@x.com")
        security.record_login_failure(_req(f"1.1.1.{i}"), "a@x.com")
    with pytest.raises(HTTPException) as e:
        security.check_login_allowed(_req("2.2.2.2"), "a@x.com")
    assert e.value.status_code == 429
    security.check_login_allowed(_req("2.2.2.2"), "b@x.com")  # other accounts unaffected

    for i in range(10):  # one address, many accounts (credential stuffing)
        security.record_login_failure(_req("3.3.3.3"), f"u{i}@x.com")
    with pytest.raises(HTTPException):
        security.check_login_allowed(_req("3.3.3.3"), "fresh@x.com")
