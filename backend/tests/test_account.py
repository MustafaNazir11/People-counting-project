import asyncio
from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.routers.account import ActivityIn, activity_logs, license_status

START, END = date(2026, 1, 1), date(2026, 12, 31)


def test_license_status():
    assert license_status(None, None, START) == {"status": "none", "percent": None}
    assert license_status(START, END, date(2026, 3, 1))["status"] == "active"
    assert license_status(START, END, date(2026, 12, 1))["status"] == "expiring_soon"  # > 90% elapsed
    assert license_status(START, END, END)["status"] == "expiring_soon"  # last day still valid
    assert license_status(START, END, date(2027, 1, 1)) == {"status": "expired", "percent": 100.0}
    assert license_status(START, END, date(2025, 6, 1))["percent"] == 0.0  # not started yet


def test_store_user_cannot_read_logs():
    with pytest.raises(HTTPException) as exc:
        asyncio.run(activity_logs(limit=50, offset=0, current_user={"id": 1, "role": "store_user", "organization_id": 1}, db=None))
    assert exc.value.status_code == 403


def test_client_cannot_forge_server_actions():
    with pytest.raises(ValidationError):
        ActivityIn(action="login")
    with pytest.raises(ValidationError):
        ActivityIn(action="comparison_run", details={"x": "y" * 5000})
