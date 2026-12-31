import asyncio
from datetime import date

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.routers.account import MAX_DETAILS_CHARS, ActivityIn, activity_logs, license_status

START, END = date(2026, 1, 1), date(2026, 12, 31)


def test_license_status():
    assert license_status(None, None, START) == "none"
    assert license_status(START, END, date(2026, 3, 1)) == "active"
    assert license_status(START, END, date(2026, 12, 1)) == "expiring_soon"  # > 90% elapsed
    assert license_status(START, END, END) == "expiring_soon"  # last day still valid
    assert license_status(START, START, START) == "expiring_soon"  # one-day term
    assert license_status(START, END, date(2027, 1, 1)) == "expired"
    assert license_status(START, END, date(2025, 6, 1)) == "scheduled"


def test_store_user_cannot_read_logs():
    with pytest.raises(HTTPException) as exc:
        asyncio.run(activity_logs(limit=50, offset=0, current_user={"id": 1, "role": "store_user", "organization_id": 1}, db=None))
    assert exc.value.status_code == 403


def test_client_cannot_forge_server_actions():
    with pytest.raises(ValidationError):
        ActivityIn(action="login")
    with pytest.raises(ValidationError):
        ActivityIn(action="comparison_run", details={"x": "y" * MAX_DETAILS_CHARS})


def test_largest_real_comparison_fits_the_details_limit():
    # What Comparison.jsx sends with the report API's maximum of 20 lines on both sides. It is over 5,000
    # characters, so a limit that low would silently drop genuine audit entries.
    keys = [{"sensor_id": 100000 + i, "line_uuid": "u" * 100} for i in range(20)]
    side = {"label": "Avenues", "start_date": "2026-01-01", "end_date": "2026-12-31", "store_ids": [1], "sensor_ids": [], "line_keys": keys}
    details = {"sides": {"a": side, "b": side}}
    assert 5000 < len(str(details)) <= MAX_DETAILS_CHARS
    assert ActivityIn(action="comparison_run", details=details).details == details
