"""Daily footfall aggregation (app/services/daily_aggregation_service.py).

Integration tests: they need a real PostgreSQL and run only when TEST_DATABASE_URL is
set to a database whose name ends in "_test" (tables are dropped and recreated):

    TEST_DATABASE_URL=postgresql+asyncpg://user:pass@127.0.0.1:5432/peoplecounting_test pytest tests/test_daily_aggregation.py
"""
import asyncio
import logging
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest
import pytest_asyncio
from sqlalchemy import insert, make_url, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.database import Base
from app.models import Organization, Sensor, SensorLineReading, Store
from app.services import daily_aggregation_service as svc
from app.services.daily_aggregation_service import AggregationError, DailyFootfallAggregator

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL")
MIGRATIONS = Path(__file__).resolve().parent.parent / "migrations"
AGGREGATION_MIGRATIONS = (
    "0012_daily_footfall_aggregates.sql",
    "0013_received_at_index_and_aggregation_jobs.sql",
    "0014_sensor_event_at_index.sql",
    "0015_aggregation_job_retry_state.sql",
)
KUWAIT = timezone(timedelta(hours=3))  # Kuwait has no DST
D1, D2 = date(2026, 12, 1), date(2026, 12, 2)

pytestmark = [
    pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set"),
    pytest.mark.asyncio,
]
DROP_AGGREGATES = "DROP TABLE IF EXISTS daily_footfall_aggregates, aggregation_jobs"


@pytest_asyncio.fixture
async def db():
    assert make_url(TEST_DATABASE_URL).database.endswith("_test"), \
        "refusing to drop tables in a database whose name does not end in _test"
    engine = create_async_engine(TEST_DATABASE_URL)
    async with engine.begin() as conn:
        await conn.execute(text(DROP_AGGREGATES))  # FK to sensors would block drop_all
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    # CREATE INDEX CONCURRENTLY (0013) cannot run inside a transaction block.
    async with engine.connect() as conn:
        conn = await conn.execution_options(isolation_level="AUTOCOMMIT")
        for name in AGGREGATION_MIGRATIONS:
            for statement in (MIGRATIONS / name).read_text().split(";"):
                if statement.strip():
                    await conn.exec_driver_sql(statement)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    async with sessions() as s:
        org = Organization(name="Org")
        s.add(org)
        await s.flush()
        store = Store(organization_id=org.id, name="Store", country_code="KW")
        s.add(store)
        await s.flush()
        sensor = Sensor(store_id=store.id, name="A", serial_number="SN-A")
        s.add(sensor)
        await s.commit()
    try:
        yield sessions, sensor.id, DailyFootfallAggregator(sessions), engine
    finally:
        async with engine.begin() as conn:
            await conn.execute(text(DROP_AGGREGATES))  # keep other suites' drop_all working
        await engine.dispose()


async def add(sessions, sensor_id, local_start: str, people_in=0, people_out=0, *, uuid="line-1",
              name="Door", line_id=1, male_in=0, group_in=0, children_in=0, age=None,
              correction=False, with_period=True, received_at=None):
    """Insert one 5-minute reading whose period starts at a Kuwait-local time."""
    start = datetime.fromisoformat(local_start).replace(tzinfo=KUWAIT)
    async with sessions() as s:
        await s.execute(insert(SensorLineReading).values(
            sensor_id=sensor_id, line_id=line_id, line_name=name, line_uuid=uuid,
            individuals_in=people_in, individuals_out=people_out, male_in=male_in, male_out=0,
            female_in=people_in - male_in, female_out=people_out, group_in=group_in, group_out=0,
            children_in=children_in, children_out=0, age_dist=age or [0] * 8,
            period_start_at=start if with_period else None,
            recorded_at=start + timedelta(minutes=5),
            received_at=received_at or datetime.now(timezone.utc),
            is_correction=correction,
        ))
        await s.commit()


async def rows(sessions):
    async with sessions() as s:
        result = await s.execute(text(
            "SELECT *, entries_by_hour[1] AS pg_hour_index_1 FROM daily_footfall_aggregates "
            "ORDER BY local_date, line_uuid"))
        return result.mappings().all()


async def test_normal_readings_hourly_indexes_and_age(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T00:30", 2, 1, male_in=1, group_in=1, children_in=1,
              age=[1, 1, 0, 0, 0, 0, 0, 0])
    await add(sessions, sid, "2026-12-01T10:15", 5, 3, male_in=2, age=[0, 0, 5, 0, 0, 0, 0, 0])
    await add(sessions, sid, "2026-12-01T23:55", 1, 0)

    assert await agg.backfill(D1, D1) == 1
    (row,) = await rows(sessions)
    assert (row["entries"], row["exits"], row["male_entries"], row["readings"]) == (8, 4, 3, 3)
    assert row["female_unclassified_entries"] == 5
    assert (row["group_entries"], row["children_entries"]) == (1, 1)
    assert row["age_entries"] == [1, 1, 5, 0, 0, 0, 0, 0]
    assert row["pg_hour_index_1"] == 2                   # PG index 1 = 00:00-00:59
    assert row["entries_by_hour"][10] == 5               # Python index 10 = PG index 11 = 10:00
    assert row["entries_by_hour"][23] == 1
    assert sum(row["entries_by_hour"]) == 8 and len(row["entries_by_hour"]) == 24
    assert row["exits_by_hour"][0] == 1 and row["exits_by_hour"][10] == 3
    assert row["readings_by_hour"][0] == 1
    assert await agg.verify(D1, D1) == []


async def test_correction_readings_are_excluded(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 4, 0)
    await add(sessions, sid, "2026-12-01T10:05", 0, 9, correction=True)
    await agg.backfill(D1, D1)
    (row,) = await rows(sessions)
    assert (row["entries"], row["exits"], row["readings"]) == (4, 0, 1)
    assert await agg.verify(D1, D1) == []


async def test_two_counting_lines_stay_separate(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, uuid="line-1", line_id=1)
    await add(sessions, sid, "2026-12-01T10:00", 7, 0, uuid="line-2", line_id=2, name="Side door")
    await agg.backfill(D1, D1)
    assert [(r["line_uuid"], r["entries"]) for r in await rows(sessions)] == [("line-1", 3), ("line-2", 7)]
    assert await agg.verify(D1, D1) == []


async def test_line_rename_with_same_uuid_is_one_line(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T09:00", 2, 0, name="Door")
    await add(sessions, sid, "2026-12-01T15:00", 3, 0, name="Main entrance")
    await agg.backfill(D1, D1)
    (row,) = await rows(sessions)
    assert (row["entries"], row["line_name"]) == (5, "Main entrance")


async def test_kuwait_midnight_boundary_and_recorded_at_fallback(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T23:59", 1, 0)                     # 20:59 UTC Dec 1
    await add(sessions, sid, "2026-12-02T00:00", 10, 0)                    # 21:00 UTC Dec 1
    await add(sessions, sid, "2026-12-01T23:50", 100, 0, with_period=False)  # recorded 23:55 -> Dec 1
    await agg.backfill(D1, D2)
    day1, day2 = await rows(sessions)
    assert (day1["local_date"], day1["entries"], day1["entries_by_hour"][23]) == (D1, 101, 101)
    assert (day2["local_date"], day2["entries"], day2["pg_hour_index_1"]) == (D2, 10, 10)
    assert await agg.verify(D1, D2) == []


async def test_late_arriving_reading_is_reported_then_fixed_by_rerun(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await agg.backfill(D1, D1)
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)                     # arrives later
    assert "entries raw=7 aggregate=3" in " ".join(await agg.verify(D1, D1))
    await agg.backfill(D1, D1)
    assert (await rows(sessions))[0]["entries"] == 7
    assert await agg.verify(D1, D1) == []


async def test_incremental_picks_up_late_reading_and_advances_watermark(db):
    sessions, sid, agg, _ = db
    old = datetime.now(timezone.utc) - timedelta(hours=2)
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=old)
    await agg.backfill(D1, D1)
    assert await agg.initialize_watermark() == (old, 0)
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)                     # late, received now
    assert await agg.run_incremental() == 1
    assert (await rows(sessions))[0]["entries"] == 7
    assert (await job_row(sessions)).watermark > old


async def test_empty_days_create_no_rows(db):
    sessions, sid, agg, _ = db
    assert await agg.backfill(D1, D2) == 0
    assert await rows(sessions) == []
    assert await agg.verify(D1, D2) == []


async def test_rerun_does_not_double_count(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 2)
    await agg.backfill(D1, D1)
    await agg.backfill(D1, D1)
    (row,) = await rows(sessions)
    assert (row["entries"], row["exits"], row["readings"]) == (3, 2, 1)


async def test_verify_flags_tampered_hour_and_backfill_scoped_by_sensor(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    assert await agg.backfill(D1, D1, sensor_ids=[sid + 999]) == 0         # other sensor: nothing
    assert await agg.backfill(D1, D1, sensor_ids=[sid]) == 1
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET entries_by_hour[11] = 0"))
        await s.commit()
    assert await agg.verify(D1, D1) == [
        f"sensor={sid} line_uuid=line-1 date={D1}: entries_by_hour[11] (10:00) raw=3 aggregate=0"]


# ---- scheduler jobs: locking, watermark, closing, reconciliation -------------------------

async def job_row(sessions, name=svc.JOB_NAME):
    async with sessions() as s:
        return (await s.execute(text(
            "SELECT watermark, last_success_at, last_error FROM aggregation_jobs WHERE job_name = :j"),
            {"j": name})).first()


async def entries_on(sessions, day):
    return [r["entries"] for r in await rows(sessions) if r["local_date"] == day]


async def insert_stale_row(sessions, sid, day, uuid="line-stale"):
    async with sessions() as s:
        await s.execute(text(
            "INSERT INTO daily_footfall_aggregates (sensor_id, line_uuid, local_date, line_id, line_name, entries) "
            "VALUES (:s, :u, :d, 9, 'Old', 42)"), {"s": sid, "u": uuid, "d": day})
        await s.commit()


def slow_recompute(monkeypatch, delay=0.5):
    original = DailyFootfallAggregator._recompute_sensor_day

    async def slow(self, session, sensor_id, local_date):
        await asyncio.sleep(delay)
        return await original(self, session, sensor_id, local_date)
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", slow)


def failing_recompute(monkeypatch, fail_on_call=1):
    original = DailyFootfallAggregator._recompute_sensor_day
    calls = {"n": 0}

    async def fail(self, session, sensor_id, local_date):
        calls["n"] += 1
        if calls["n"] >= fail_on_call:
            raise RuntimeError("boom")
        return await original(self, session, sensor_id, local_date)
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", fail)


async def test_two_workers_run_the_same_job_only_one_executes(db, monkeypatch):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=datetime.now(timezone.utc) - timedelta(hours=1))
    await agg.initialize_watermark()
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)
    # A second engine = a second Uvicorn worker process with its own connection pool.
    engine_b = create_async_engine(TEST_DATABASE_URL)
    worker_b = DailyFootfallAggregator(async_sessionmaker(engine_b, expire_on_commit=False))
    slow_recompute(monkeypatch)
    try:
        results = await asyncio.gather(agg.run_incremental(), worker_b.run_incremental())
    finally:
        await engine_b.dispose()
    assert sorted(results, key=lambda r: r is None) == [1, None]
    assert await entries_on(sessions, D1) == [7]


async def test_held_lock_makes_every_job_skip_cleanly(db):
    sessions, sid, agg, engine = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    async with engine.connect() as holder, holder.begin():
        await holder.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": svc.ADVISORY_LOCK_KEY})
        with pytest.raises(AggregationError, match="holds the lock"):
            await agg.initialize_watermark()
        assert await agg.run_incremental() is None
        assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 0, 20)) is None
        assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30)) is None
        assert await agg.run_reconciliation(force=True) is None
    assert await rows(sessions) == []                       # nothing ran
    assert (await job_row(sessions)).watermark is None
    assert (await agg.initialize_watermark())[1] == 1       # lock released -> runs


async def test_initialize_watermark_catches_up_and_never_runs_twice(db):
    sessions, sid, agg, _ = db
    old = datetime.now(timezone.utc) - timedelta(hours=2)
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=old)
    await agg.backfill(D1, D1)
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)      # arrived after the backfill
    await add(sessions, sid, "2026-12-02T10:00", 5, 0)      # day the backfill never covered
    async with sessions() as s:
        newest = (await s.execute(text("SELECT MAX(received_at) FROM sensor_line_readings"))).scalar_one()

    assert await agg.initialize_watermark() == (newest, 2)  # only the 2 affected sensor-days
    assert await agg.verify(D1, D2) == []
    assert (await job_row(sessions)).watermark == newest
    with pytest.raises(AggregationError, match="already initialized"):
        await agg.initialize_watermark()
    assert (await job_row(sessions)).watermark == newest    # never moved


async def test_failed_initialization_rolls_back_and_can_be_retried(db, monkeypatch):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await add(sessions, sid, "2026-12-02T10:00", 5, 0)
    failing_recompute(monkeypatch, fail_on_call=2)          # day 1 succeeds, day 2 fails
    with pytest.raises(RuntimeError, match="boom"):
        await agg.initialize_watermark()
    assert (await job_row(sessions)).watermark is None
    assert await rows(sessions) == []                       # day 1 work rolled back too
    monkeypatch.undo()
    assert (await agg.initialize_watermark())[1] == 2
    assert await agg.verify(D1, D2) == []


async def test_failed_incremental_keeps_watermark_and_records_error(db, monkeypatch):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=datetime.now(timezone.utc) - timedelta(hours=1))
    watermark, _ = await agg.initialize_watermark()
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)
    failing_recompute(monkeypatch)
    await svc.run_scheduled_jobs(agg)                       # logs + records, does not raise
    job = await job_row(sessions)
    assert job.watermark == watermark and "RuntimeError: boom" in job.last_error
    assert await entries_on(sessions, D1) == [3]
    monkeypatch.undo()
    assert await agg.run_incremental() == 1
    job = await job_row(sessions)
    assert job.watermark > watermark and job.last_error is None
    assert await entries_on(sessions, D1) == [7]


async def test_readings_arriving_during_a_run_are_picked_up_next_run(db, monkeypatch):
    sessions, sid, agg, _ = db
    now = datetime.now(timezone.utc)
    await add(sessions, sid, "2026-12-01T09:00", 1, 0, received_at=now - timedelta(hours=1))
    await agg.initialize_watermark()
    upper = now - timedelta(minutes=10)
    await add(sessions, sid, "2026-12-01T10:00", 2, 0, received_at=upper)
    original = DailyFootfallAggregator._recompute_sensor_day

    async def recompute_then_new_rows_arrive(self, session, sensor_id, local_date):
        result = await original(self, session, sensor_id, local_date)
        monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", original)
        await add(sessions, sid, "2026-12-01T11:00", 4, 0, received_at=now)             # after upper
        await add(sessions, sid, "2026-12-02T10:00", 8, 0,                              # committed late,
                  received_at=upper - timedelta(minutes=1))                             # older received_at
        return result
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", recompute_then_new_rows_arrive)

    assert await agg.run_incremental() == 1
    assert (await job_row(sessions)).watermark == upper     # fixed upper bound, not the newer row
    assert await entries_on(sessions, D1) == [3]
    assert await entries_on(sessions, D2) == []
    assert await agg.run_incremental() == 2                 # D1 (newer row) + D2 (via overlap window)
    assert await entries_on(sessions, D1) == [7]
    assert await entries_on(sessions, D2) == [8]
    assert (await job_row(sessions)).watermark == now
    assert await agg.verify(D1, D2) == []


async def test_correction_only_day_removes_stale_aggregate_on_incremental(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=datetime.now(timezone.utc) - timedelta(hours=1))
    await agg.initialize_watermark()
    await insert_stale_row(sessions, sid, D2)
    await add(sessions, sid, "2026-12-02T10:00", 0, 5, correction=True)   # only a correction arrives
    assert await agg.run_incremental() == 2                 # D2 + D1 (still inside the overlap window)
    assert await entries_on(sessions, D2) == []             # stale row gone, nothing counted
    assert await agg.verify(D1, D2) == []


async def test_daily_closing_recomputes_previous_day_once_and_keeps_watermark(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await agg.backfill(D1, D1)
    await add(sessions, sid, "2026-12-01T23:58", 4, 0)      # late reading for D1
    assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 0, 10)) is None   # before 00:15
    assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 0, 20)) == 1
    assert await entries_on(sessions, D1) == [7]
    assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 6, 0)) is None    # done today
    assert await agg.run_daily_closing(now=datetime(2026, 12, 3, 0, 15)) == 0      # next day, no data
    assert (await job_row(sessions)).watermark is None     # incremental watermark untouched
    assert (await job_row(sessions, svc.CLOSING_JOB)).last_success_at is not None


async def test_reconciliation_repairs_incorrect_totals(db, caplog):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await agg.backfill(D1, D1)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET entries = 99"))
        await s.commit()
    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 2, 59)) is None   # before 03:00
    with caplog.at_level(logging.WARNING, logger=svc.__name__):
        assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30)) == []
    assert "entries raw=3 aggregate=99" in caplog.text
    assert await entries_on(sessions, D1) == [3]
    job = await job_row(sessions, svc.RECONCILE_JOB)
    assert job.last_success_at is not None and job.last_error is None
    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 9, 0)) is None    # once per day


async def test_reconciliation_repairs_incorrect_hourly_array(db, caplog):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 2)
    await agg.backfill(D1, D1)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET exits_by_hour[11] = 0, entries_by_hour[1] = 5"))
        await s.commit()
    with caplog.at_level(logging.WARNING, logger=svc.__name__):
        assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30)) == []
    assert "entries_by_hour[1] (00:00) raw=0 aggregate=5" in caplog.text
    assert "exits_by_hour[11] (10:00) raw=2 aggregate=0" in caplog.text
    assert await agg.verify(D1, D1) == []


async def test_reconciliation_reports_missing_and_unexpected_rows(db, caplog):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)      # never aggregated -> missing
    await insert_stale_row(sessions, sid, D2)               # no raw readings -> unexpected
    with caplog.at_level(logging.WARNING, logger=svc.__name__):
        assert await agg.run_reconciliation(now=datetime(2026, 12, 3, 3, 30)) == []
    assert "date=2026-12-01: missing aggregate row" in caplog.text
    assert "date=2026-12-02: aggregate row has no raw readings" in caplog.text
    assert await entries_on(sessions, D1) == [3] and await entries_on(sessions, D2) == []


async def test_reconciliation_logs_and_records_unresolved_mismatches(db, monkeypatch, caplog):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)

    async def broken(self, session, sensor_id, local_date):
        return 0
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", broken)
    with caplog.at_level(logging.ERROR, logger=svc.__name__):
        unresolved = await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30))
    assert unresolved == [f"sensor={sid} line_uuid=line-1 date={D1}: missing aggregate row"]
    assert "UNRESOLVED" in caplog.text
    assert (await job_row(sessions, svc.RECONCILE_JOB)).last_error.startswith("1 unresolved mismatches")


async def test_reconciliation_covers_exactly_the_previous_35_days(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-11-30T10:00", 1, 0)      # 36 days before 2027-01-05
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)      # 35 days before
    await agg.backfill(date(2026, 11, 30), D1)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET entries = 99"))
        await s.commit()
    assert await agg.run_reconciliation(now=datetime(2027, 1, 5, 3, 30)) == []
    assert await entries_on(sessions, D1) == [3]
    assert await entries_on(sessions, date(2026, 11, 30)) == [99]   # outside the window


# ---- performance, timeouts, cancellation, backoff, full verification ---------------------

INDEX_NAME = "ix_sensor_line_readings_sensor_event_at"


async def lock_is_free(engine) -> bool:
    async with engine.connect() as conn, conn.begin():
        return bool((await conn.execute(text("SELECT pg_try_advisory_xact_lock(:k)"),
                                        {"k": svc.ADVISORY_LOCK_KEY})).scalar())


async def wait_until_lock_free(engine, seconds=5.0) -> bool:
    for _ in range(int(seconds / 0.1)):
        if await lock_is_free(engine):
            return True
        await asyncio.sleep(0.1)
    return False


async def initialized_with_pending_reading(sessions, sid, agg):
    """Watermark set, D1 aggregated with 3 entries, plus a newer reading (4) still pending."""
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=datetime.now(timezone.utc) - timedelta(hours=1))
    watermark, _ = await agg.initialize_watermark()
    await add(sessions, sid, "2026-12-01T11:00", 4, 0)
    return watermark


def recompute_then(monkeypatch, after):
    """Do the real recompute (so aggregates ARE written inside the transaction), then `after`."""
    original = DailyFootfallAggregator._recompute_sensor_day

    async def patched(self, session, sensor_id, local_date):
        result = await original(self, session, sensor_id, local_date)
        await after(session)
        return result
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", patched)


async def assert_rolled_back(sessions, engine, watermark):
    assert (await job_row(sessions)).watermark == watermark   # not advanced
    assert await entries_on(sessions, D1) == [3]              # recompute (would be 7) rolled back
    assert await wait_until_lock_free(engine)                 # advisory lock released


async def test_kuwait_midnight_boundary_to_the_microsecond(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-11-30T23:59:59.999999", 1, 0)   # previous day: never in D1
    await add(sessions, sid, "2026-12-01T00:00:00", 2, 0)          # first instant of D1
    await add(sessions, sid, "2026-12-01T23:59:59.999999", 4, 0)   # last instant of D1
    await add(sessions, sid, "2026-12-02T00:00:00", 8, 0)          # first instant of D2
    assert await agg.backfill(D1, D1) == 1
    (row,) = await rows(sessions)
    assert (row["local_date"], row["entries"]) == (D1, 6)
    assert row["entries_by_hour"][0] == 2 and row["entries_by_hour"][23] == 4
    await agg.backfill(date(2026, 11, 30), D2)
    assert [r["entries"] for r in await rows(sessions)] == [1, 6, 8]
    assert await agg.verify(date(2026, 11, 30), D2) == []


async def test_index_matches_query_and_planner_uses_it_on_large_history(db):
    sessions, sid, agg, _ = db
    async with sessions() as s:
        indexdef = (await s.execute(text("SELECT indexdef FROM pg_indexes WHERE indexname = :n"),
                                    {"n": INDEX_NAME})).scalar_one()
        # One year of 5-minute readings for this sensor (~105k rows).
        await s.execute(text("""
            INSERT INTO sensor_line_readings (sensor_id, line_id, line_name, line_uuid, individuals_in,
                individuals_out, male_in, male_out, female_in, female_out, group_in, group_out,
                children_in, children_out, age_dist, period_start_at, recorded_at, received_at,
                is_correction, source_event_id)
            SELECT :sid, 1, 'Door', 'line-1', (extract(minute FROM ts)::int % 5), 1, 0, 0, 0, 0, 0, 0, 0, 0,
                   ARRAY[0,0,0,0,0,0,0,0], ts, ts + interval '5 min', ts + interval '6 min', false, ts::text
            FROM generate_series(timestamptz '2025-12-01 00:00+03', timestamptz '2026-12-01 00:00+03',
                                 interval '5 min') AS ts"""), {"sid": sid})
        await s.commit()
        await s.execute(text("ANALYZE sensor_line_readings"))
    assert "COALESCE(period_start_at, recorded_at)" in indexdef and "(sensor_id," in indexdef
    assert svc._EVENT_AT.replace("r.", "") == "COALESCE(period_start_at, recorded_at)"

    params = {"sensor_id": sid, "local_date": date(2026, 6, 15)}
    for mode in ("auto", "force_generic_plan"):   # literal values and generic prepared plans
        async with sessions() as s, s.begin():
            await s.execute(text(f"SET LOCAL plan_cache_mode = {mode}"))
            plan = "\n".join((await s.execute(text("EXPLAIN " + svc._RECOMPUTE_SQL), params)).scalars())
        assert INDEX_NAME in plan, plan

    assert await agg.backfill(date(2026, 6, 15), date(2026, 6, 15)) == 1
    (row,) = await rows(sessions)
    assert row["readings"] == 288 and sum(row["readings_by_hour"]) == 288   # exactly one Kuwait day
    assert await agg.verify(date(2026, 6, 15), date(2026, 6, 15)) == []


async def test_statement_timeout_rolls_back_everything_and_releases_lock(db, monkeypatch):
    sessions, sid, agg, engine = db
    watermark = await initialized_with_pending_reading(sessions, sid, agg)
    slow_agg = DailyFootfallAggregator(sessions, statement_timeout_ms=300)

    async def slow_statement(session):
        await session.execute(text("SELECT pg_sleep(3)"))
    recompute_then(monkeypatch, slow_statement)
    with pytest.raises(Exception, match="statement timeout"):
        await slow_agg.run_incremental()
    await assert_rolled_back(sessions, engine, watermark)


async def test_idle_in_transaction_timeout_rolls_back_and_releases_lock(db, monkeypatch):
    sessions, sid, agg, engine = db
    watermark = await initialized_with_pending_reading(sessions, sid, agg)
    idle_agg = DailyFootfallAggregator(sessions, idle_in_transaction_timeout_ms=300)

    async def client_stalls(session):
        await asyncio.sleep(1.5)                     # server kills the idle session meanwhile
    recompute_then(monkeypatch, client_stalls)
    with pytest.raises(Exception):
        await idle_agg.run_incremental()
    await assert_rolled_back(sessions, engine, watermark)


async def test_cancellation_rolls_back_and_releases_lock(db, monkeypatch):
    sessions, sid, agg, engine = db
    watermark = await initialized_with_pending_reading(sessions, sid, agg)
    started = asyncio.Event()

    async def long_statement(session):
        started.set()
        await session.execute(text("SELECT pg_sleep(30)"))
    recompute_then(monkeypatch, long_statement)
    task = asyncio.create_task(agg.run_incremental())
    await asyncio.wait_for(started.wait(), 5)
    await asyncio.sleep(0.3)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    await assert_rolled_back(sessions, engine, watermark)


async def test_scheduler_job_timeout_is_recorded_and_rolled_back(db, monkeypatch):
    sessions, sid, agg, engine = db
    watermark = await initialized_with_pending_reading(sessions, sid, agg)

    async def hang(session):
        await session.execute(text("SELECT pg_sleep(30)"))
    recompute_then(monkeypatch, hang)
    monkeypatch.setattr(svc, "JOB_TIMEOUT_SECONDS", 1)
    monkeypatch.setattr(DailyFootfallAggregator, "run_daily_closing", lambda self: asyncio.sleep(0))
    monkeypatch.setattr(DailyFootfallAggregator, "run_reconciliation", lambda self: asyncio.sleep(0))
    await svc.run_scheduled_jobs(agg)
    job = await job_row(sessions)
    assert job.last_error.startswith("TimeoutError")
    await assert_rolled_back(sessions, engine, watermark)


async def retry_state(sessions, name):
    async with sessions() as s:
        return (await s.execute(text(
            "SELECT consecutive_failures, retry_after, last_success_at, last_error, "
            "EXTRACT(EPOCH FROM retry_after - NOW()) AS retry_in FROM aggregation_jobs WHERE job_name = :j"),
            {"j": name})).first()


async def test_persistent_failures_back_off_exponentially_per_job(db):
    sessions, sid, agg, _ = db
    for _ in range(3):
        await svc.record_aggregation_error(RuntimeError("db down"), svc.RECONCILE_JOB, sessions)
    reconcile = await retry_state(sessions, svc.RECONCILE_JOB)
    assert reconcile.consecutive_failures == 3 and reconcile.last_success_at is None
    assert 2 * 3600 - 60 < reconcile.retry_in <= 2 * 3600           # 30 min * 2^2
    for _ in range(10):
        await svc.record_aggregation_error(RuntimeError("db down"), svc.RECONCILE_JOB, sessions)
    assert (await retry_state(sessions, svc.RECONCILE_JOB)).retry_in <= 6 * 3600   # capped

    await svc.record_aggregation_error(RuntimeError("x"), svc.CLOSING_JOB, sessions)
    assert 240 < (await retry_state(sessions, svc.CLOSING_JOB)).retry_in <= 300     # 5 min

    await svc.record_aggregation_error(RuntimeError("x"), svc.JOB_NAME, sessions)
    incremental = await retry_state(sessions, svc.JOB_NAME)
    assert incremental.consecutive_failures == 1 and incremental.retry_after is None  # no backoff


async def test_backoff_skips_daily_jobs_but_not_incremental_and_success_clears_it(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, received_at=datetime.now(timezone.utc) - timedelta(hours=1))
    await agg.initialize_watermark()
    async with sessions() as s:
        await s.execute(text(
            "UPDATE aggregation_jobs SET consecutive_failures = 4, last_error = 'old', "
            "retry_after = TIMESTAMP '2026-12-02 05:00' AT TIME ZONE 'Asia/Kuwait' "
            "WHERE job_name IN (:c, :r)"), {"c": svc.CLOSING_JOB, "r": svc.RECONCILE_JOB})
        await s.commit()
    assert await agg.run_incremental() is not None                             # unaffected
    assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 4, 59)) is None
    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 4, 59)) is None
    assert await agg.run_daily_closing(now=datetime(2026, 12, 2, 5, 1)) == 1
    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 5, 1)) == []
    for name in (svc.CLOSING_JOB, svc.RECONCILE_JOB):
        state = await retry_state(sessions, name)
        assert (state.consecutive_failures, state.retry_after, state.last_error) == (0, None, None)
        assert state.last_success_at is not None


async def test_reconciliation_after_failed_repair_is_not_success_and_recovers(db, monkeypatch, caplog):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await agg.backfill(D1, D1)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET entries = 99"))
        await s.commit()

    async def repair_does_nothing(self, session, sensor_id, local_date):
        return 0
    monkeypatch.setattr(DailyFootfallAggregator, "_recompute_sensor_day", repair_does_nothing)
    with caplog.at_level(logging.ERROR, logger=svc.__name__):
        unresolved = await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30))
    assert any("entries raw=3 aggregate=99" in m for m in unresolved) and "UNRESOLVED" in caplog.text
    state = await retry_state(sessions, svc.RECONCILE_JOB)
    assert state.last_success_at is None and state.consecutive_failures == 1        # not "successful"
    assert state.last_error.startswith(f"{len(unresolved)} unresolved mismatches")
    monkeypatch.undo()

    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 45)) is None   # backing off (until 04:00)
    assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 4, 1)) == []      # retried and repaired
    assert await entries_on(sessions, D1) == [3]
    state = await retry_state(sessions, svc.RECONCILE_JOB)
    assert (state.consecutive_failures, state.retry_after, state.last_error) == (0, None, None)


async def test_reconciliation_exception_rolls_back_repairs_and_stays_recoverable(db, monkeypatch):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0)
    await add(sessions, sid, "2026-12-02T10:00", 5, 0)
    await agg.backfill(D1, D2)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET entries = 99"))
        await s.commit()
    failing_recompute(monkeypatch, fail_on_call=2)          # D1 repaired, then D2 repair raises
    with pytest.raises(RuntimeError):
        await agg.run_reconciliation(now=datetime(2026, 12, 3, 3, 30))
    assert [r["entries"] for r in await rows(sessions)] == [99, 99]   # D1 repair rolled back too
    monkeypatch.undo()
    assert await agg.run_reconciliation(force=True, now=datetime(2026, 12, 3, 3, 31)) == []
    assert [r["entries"] for r in await rows(sessions)] == [3, 5]


ARRAY_SIZES = {"age_entries": 8, "entries_by_hour": 24, "exits_by_hour": 24, "readings_by_hour": 24}


@pytest.mark.parametrize("field, corruption", [
    ("entries", "entries = 99"),
    ("exits", "exits = 99"),
    ("male_entries", "male_entries = 99"),
    ("male_exits", "male_exits = 99"),
    ("group_entries", "group_entries = 99"),
    ("children_entries", "children_entries = 99"),
    ("readings", "readings = 99"),
    ("last_recorded_at", "last_recorded_at = last_recorded_at - interval '1 hour'"),
    ("age_entries", "age_entries = array_fill(9, ARRAY[8])"),
    ("entries_by_hour", "entries_by_hour = array_fill(7, ARRAY[24])"),
    ("exits_by_hour", "exits_by_hour = array_fill(7, ARRAY[24])"),
    ("readings_by_hour", "readings_by_hour = array_fill(7, ARRAY[24])"),
])
async def test_reconciliation_detects_and_repairs_every_field(db, caplog, field, corruption):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 2, male_in=1, group_in=1, children_in=1,
              age=[1, 2, 0, 0, 0, 0, 0, 0])
    async with sessions() as s:   # the helper leaves male_out at 0; make it non-zero too
        await s.execute(text("UPDATE sensor_line_readings SET male_out = 1"))
        await s.commit()
    await agg.backfill(D1, D1)
    assert await agg.verify(D1, D1) == []
    async with sessions() as s:
        await s.execute(text(f"UPDATE daily_footfall_aggregates SET {corruption}"))
        await s.commit()

    found = await agg.verify(D1, D1)
    if field in ARRAY_SIZES:      # every position is wrong and reported individually
        assert len([m for m in found if f": {field}[" in m]) == ARRAY_SIZES[field]
    else:
        assert any(f": {field} raw=" in m for m in found), found
    with caplog.at_level(logging.WARNING, logger=svc.__name__):
        assert await agg.run_reconciliation(now=datetime(2026, 12, 2, 3, 30)) == []
    assert field in caplog.text
    assert await agg.verify(D1, D1) == []


async def test_verify_age_semantics_short_and_long_arrays(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 1, 0, age=[5])                          # missing buckets = 0
    await add(sessions, sid, "2026-12-01T11:00", 1, 0, age=[1, 1, 1, 1, 1, 1, 1, 1, 9, 9])  # extras ignored
    await agg.backfill(D1, D1)
    (row,) = await rows(sessions)
    assert row["age_entries"] == [6, 1, 1, 1, 1, 1, 1, 1]
    assert await agg.verify(D1, D1) == []


async def test_verify_reports_female_derived_value_and_missing_or_unexpected_rows(db):
    sessions, sid, agg, _ = db
    await add(sessions, sid, "2026-12-01T10:00", 3, 0, male_in=1)
    await agg.backfill(D1, D1)
    async with sessions() as s:
        await s.execute(text("UPDATE daily_footfall_aggregates SET male_entries = 3"))
        await s.commit()
    found = await agg.verify(D1, D1)
    assert any(": female_unclassified_entries raw=2 aggregate=0" in m for m in found)
    await insert_stale_row(sessions, sid, D2)
    await add(sessions, sid, "2026-12-03T10:00", 1, 0)
    found = " ".join(await agg.verify(D1, date(2026, 12, 3)))
    assert "date=2026-12-02: aggregate row has no raw readings" in found
    assert "date=2026-12-03: missing aggregate row" in found
