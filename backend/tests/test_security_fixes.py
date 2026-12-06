"""Regression tests for the occupancy-reset removal and local credential hygiene."""
import re
import shutil
import subprocess
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

from app.auth.dependencies import get_current_user
from app.main import app
from app.services import midnight_reset

REPO = Path(__file__).resolve().parents[2]
RESET = "/sensors/vs125/reset-occupancy"
NOTES = ["important commands.md", "important commands.txt", "commands hussain masaji temp.md"]


def _routes() -> set[tuple[str, str]]:
    # app.routes holds lazy _IncludedRouter wrappers in this FastAPI version; OpenAPI lists every path.
    return {(m.upper(), path) for path, ops in app.openapi()["paths"].items() for m in ops}


# --- occupancy reset: removed, it reset every organization's data ---------------

def test_reset_endpoint_not_registered():
    assert not any(path == RESET for _, path in _routes())


def test_other_sensor_endpoints_still_registered():
    expected = {
        ("POST", "/sensors/vs125/ingest"), ("POST", "/sensors/vs125/device-webhook"),
        ("GET", "/sensors/vs125/readings"), ("GET", "/sensors/vs125/occupancy"),
        ("GET", "/sensors/vs125/regions"), ("GET", "/sensors/"),
    }
    assert expected <= _routes()


@pytest.mark.asyncio
async def test_authenticated_user_cannot_trigger_reset(monkeypatch):
    calls = []

    async def spy(*args, **kwargs):
        calls.append(args)
        return {}

    monkeypatch.setattr(midnight_reset, "run_midnight_reset", spy)
    app.dependency_overrides[get_current_user] = lambda: {"id": 1, "role": "org_admin", "organization_id": 1}
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(RESET, headers={"Authorization": "Bearer x"})
    finally:
        app.dependency_overrides.pop(get_current_user, None)
    assert response.status_code in (404, 405)
    assert calls == []


@pytest.mark.asyncio
async def test_readings_still_requires_auth():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        response = await client.get("/sensors/vs125/readings")
    assert response.status_code == 401


# --- local credential hygiene --------------------------------------------------

needs_git = pytest.mark.skipif(
    shutil.which("git") is None or not (REPO / ".git").exists(), reason="needs a git checkout"
)


@needs_git
@pytest.mark.parametrize("path", NOTES + ["backend/.env"])
def test_sensitive_local_files_are_git_ignored(path):
    result = subprocess.run(["git", "-C", str(REPO), "check-ignore", "-q", "--", path])
    assert result.returncode == 0, f"{path} is not ignored by git"


@needs_git
def test_env_example_is_still_tracked_and_notes_are_not():
    tracked = subprocess.run(["git", "-C", str(REPO), "ls-files"], capture_output=True, text=True).stdout.splitlines()
    assert "backend/.env.example" in tracked
    assert not set(NOTES) & set(tracked)


# Credential shapes, so the test never has to contain a secret itself.
SECRET_PATTERNS = [
    re.compile(r"postgres(?:ql)?(?:\+asyncpg)?://[^:/\s]+:(?!<)[^@\s]+@"),  # URL with an inline password
    re.compile(r"vs125(?:\\)?_[A-Za-z0-9_\\-]{30,}"),                      # sensor ingest token
    re.compile(r"JWT(?:\\)?_SECRET(?:\\)?_KEY=(?!<)\S{16,}"),               # JWT signing key
]


@pytest.mark.parametrize("name", NOTES)
def test_notes_contain_no_credentials(name):
    path = REPO / name
    if not path.exists():
        pytest.skip(f"{name} not present on this machine")
    text = path.read_text(encoding="utf-8", errors="ignore")
    for pattern in SECRET_PATTERNS:
        assert not pattern.search(text), f"{name} matches credential pattern {pattern.pattern!r}"
