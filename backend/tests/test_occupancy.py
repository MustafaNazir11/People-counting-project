"""Live occupancy (sensor_occupancy): entries and exits move it independently,
it carries across days, and duplicate reports never move it twice.
Runs against TEST_DATABASE_URL like the other integration tests."""
import asyncio

import pytest
from sqlalchemy import select

from app.models import SensorOccupancy
from tests.test_vs125_device_auth import WEBHOOK, basic, env, requires_db  # noqa: F401  (env is a fixture)


def line_report(minute: int, people_in: int, people_out: int, *, day="2026-12-01",
                in_counted: int | None = None, out_counted: int | None = None) -> dict:
    total = {"in": people_in, "out": people_out, "male_in": 0, "male_out": 0,
             "female_in": 0, "female_out": 0}
    if in_counted is not None:  # cumulative counters the VS125 also sends; must be ignored
        total |= {"in_counted": in_counted, "out_counted": out_counted}
    return {
        "time_info": {"start_time": f"{day}T10:{minute:02d}:00+03:00",
                      "end_time": f"{day}T10:{minute + 1:02d}:00+03:00"},
        "line_periodic_data": [{
            "line": 1, "line_name": "Door", "line_uuid": "line-1", "total": total,
            "group": {"in": 0, "out": 0}, "children": {"in": 0, "out": 0},
        }],
    }


async def send(env, payload):
    r = await env.client.post(WEBHOOK, json=payload, headers=basic("SN-A", env.token_a))
    assert r.status_code == 200, r.text
    return r.json()


async def occupancy(env):
    async with env.sessions() as db:
        return (await db.execute(select(SensorOccupancy.occupancy)
                                 .where(SensorOccupancy.sensor_id == env.ids["a"]))).scalar_one_or_none()


pytestmark = [requires_db, pytest.mark.asyncio]


async def test_entries_and_exits_move_occupancy_independently(env):
    await send(env, line_report(0, 1, 0))
    assert await occupancy(env) == 1                       # 1. one enters
    await send(env, line_report(1, 1, 0))
    assert await occupancy(env) == 2                       # 2. another enters
    await send(env, line_report(2, 0, 1))
    assert await occupancy(env) == 1                       # 3. one exits
    await send(env, line_report(3, 1, 0))
    assert await occupancy(env) == 2                       # 4. entry without exit stays


async def test_exit_without_entry_in_period_and_across_days(env):
    await send(env, line_report(0, 3, 0, day="2026-12-01"))
    # 6. date changes: next day's first report carries the opening occupancy
    await send(env, line_report(0, 0, 0, day="2026-12-02"))
    assert await occupancy(env) == 3
    # 5. exits on a day with no entries still decrease occupancy
    await send(env, line_report(1, 0, 2, day="2026-12-02"))
    assert await occupancy(env) == 1


async def test_duplicate_payload_counts_once(env):
    p = line_report(0, 2, 0)
    first, dup = await send(env, p), await send(env, p | {"isRetransmission": True})
    assert first["periodic_records_saved"] == 1 and dup["periodic_records_saved"] == 0
    assert await occupancy(env) == 2                       # 7.


async def test_cumulative_counters_are_not_added(env):
    # 8. reading carries cumulative 10/8 then 11/8; only the interval delta (1/0) counts
    await send(env, line_report(0, 0, 0, in_counted=10, out_counted=8))
    await send(env, line_report(1, 1, 0, in_counted=11, out_counted=8))
    assert await occupancy(env) == 1
    # 9. counter reset to 0 on the device: no negative or huge jump
    await send(env, line_report(2, 0, 0, in_counted=0, out_counted=0))
    assert await occupancy(env) == 1


async def test_never_negative(env):
    await send(env, line_report(0, 1, 0))
    await send(env, line_report(1, 0, 5))
    assert await occupancy(env) == 0
    await send(env, line_report(2, 1, 0))
    assert await occupancy(env) == 1


async def test_concurrent_reports_do_not_lose_updates(env):
    # 10. 20 distinct windows ingested at once, each +1
    await asyncio.gather(*(send(env, line_report(m, 1, 0)) for m in range(20)))
    assert await occupancy(env) == 20
