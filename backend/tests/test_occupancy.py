"""Live occupancy (GET /sensors/vs125/occupancy): today's (Kuwait) entries - exits
per line, floored at 0. Lines are never added together, earlier days never carry
over, and duplicate reports count once.
Runs against TEST_DATABASE_URL like the other integration tests."""
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models import Sensor, Store
from app.routers.vs125_router import get_vs125_occupancy
from tests.test_vs125_device_auth import WEBHOOK, basic, env, requires_db  # noqa: F401  (env is a fixture)

TODAY = datetime.now(timezone(timedelta(hours=3))).date()  # Kuwait is UTC+3 with no DST


def line_report(minute: int, people_in: int, people_out: int, *, line=1, day=TODAY,
                in_counted: int | None = None, out_counted: int | None = None) -> dict:
    total = {"in": people_in, "out": people_out, "male_in": 0, "male_out": 0,
             "female_in": 0, "female_out": 0}
    if in_counted is not None:  # cumulative counters the VS125 also sends; must be ignored
        total |= {"in_counted": in_counted, "out_counted": out_counted}
    return {
        "time_info": {"start_time": f"{day}T10:{minute:02d}:00+03:00",
                      "end_time": f"{day}T10:{minute + 1:02d}:00+03:00"},
        "line_periodic_data": [{
            "line": line, "line_name": f"Door {line}", "line_uuid": f"line-{line}", "total": total,
            "group": {"in": 0, "out": 0}, "children": {"in": 0, "out": 0},
        }],
    }


async def send(env, payload):
    r = await env.client.post(WEBHOOK, json=payload, headers=basic("SN-A", env.token_a))
    assert r.status_code == 200, r.text
    return r.json()


async def occupancy(env) -> dict:
    """{line_uuid: occupancy} for sensor A, as an org admin sees it."""
    async with env.sessions() as db:
        org = (await db.execute(select(Store.organization_id).join(Sensor, Sensor.store_id == Store.id)
                                .where(Sensor.id == env.ids["a"]))).scalar_one()
        res = await get_vs125_occupancy(current_user={"organization_id": org, "role": "org_admin", "id": 0}, db=db)
    return {s["line_uuid"]: s["occupancy"] for s in res["sensors"] if s["sensor_id"] == env.ids["a"]}


pytestmark = [requires_db, pytest.mark.asyncio]


async def test_entries_and_exits_move_occupancy(env):
    await send(env, line_report(0, 2, 0))
    await send(env, line_report(1, 0, 1))
    assert await occupancy(env) == {"line-1": 1}


async def test_lines_are_counted_separately(env):
    await send(env, line_report(0, 3, 0, line=1))
    await send(env, line_report(0, 1, 0, line=2))
    assert await occupancy(env) == {"line-1": 3, "line-2": 1}


async def test_earlier_days_do_not_carry_over(env):
    await send(env, line_report(0, 5, 0, day=TODAY - timedelta(days=1)))
    await send(env, line_report(0, 1, 0))
    assert await occupancy(env) == {"line-1": 1}


async def test_duplicate_payload_counts_once(env):
    p = line_report(0, 2, 0)
    first, dup = await send(env, p), await send(env, p | {"isRetransmission": True})
    assert first["periodic_records_saved"] == 1 and dup["periodic_records_saved"] == 0
    assert await occupancy(env) == {"line-1": 2}


async def test_never_negative(env):
    await send(env, line_report(0, 1, 0))
    await send(env, line_report(1, 0, 5))
    assert await occupancy(env) == {"line-1": 0}
