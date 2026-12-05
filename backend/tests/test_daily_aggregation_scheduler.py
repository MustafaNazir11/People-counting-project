"""In-process scheduler for the daily footfall jobs: enable flag, start/stop, one loop per
worker, error isolation, and the FastAPI lifespan wiring. No database needed (the DB-level
lock and job behaviour is covered in test_daily_aggregation.py)."""
import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
import pytest_asyncio

from app import main
from app.services import daily_aggregation_service as svc

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture(autouse=True)
async def clean_scheduler():
    yield
    await svc.stop_scheduler()


@pytest.fixture
def ticks(monkeypatch):
    calls = []

    async def fake_tick():
        calls.append(1)
    monkeypatch.setattr(svc, "run_scheduled_jobs", fake_tick)
    return calls


async def test_disabled_by_default(monkeypatch):
    monkeypatch.delenv("DAILY_AGGREGATION_SCHEDULER_ENABLED", raising=False)
    assert svc.scheduler_enabled() is False
    for value, expected in (("true", True), ("1", True), ("false", False), ("no", False)):
        monkeypatch.setenv("DAILY_AGGREGATION_SCHEDULER_ENABLED", value)
        assert svc.scheduler_enabled() is expected


async def test_start_runs_ticks_and_stop_ends_cleanly(ticks):
    task = svc.start_scheduler(interval_seconds=0.01)
    await asyncio.sleep(0.1)
    assert len(ticks) >= 2                                  # first tick immediately, then every interval
    await svc.stop_scheduler()
    assert task.cancelled() and svc._scheduler_task is None
    count = len(ticks)
    await asyncio.sleep(0.05)
    assert len(ticks) == count                              # really stopped


async def test_start_twice_in_one_worker_keeps_a_single_loop(ticks):
    first = svc.start_scheduler(interval_seconds=0.01)
    assert svc.start_scheduler(interval_seconds=0.01) is first
    loops = [t for t in asyncio.all_tasks() if t.get_name() == "daily-footfall-scheduler"]
    assert loops == [first]


async def test_stop_does_not_wait_for_an_in_flight_job(monkeypatch):
    started = asyncio.Event()

    async def long_job():
        started.set()
        await asyncio.sleep(3600)
    monkeypatch.setattr(svc, "run_scheduled_jobs", long_job)
    task = svc.start_scheduler()
    await started.wait()
    await asyncio.wait_for(svc.stop_scheduler(), timeout=1)
    assert task.cancelled()


async def test_failing_job_is_logged_recorded_and_others_still_run(monkeypatch, caplog):
    ran, recorded = [], []

    async def ok(name):
        ran.append(name)

    async def boom():
        raise RuntimeError("db down")

    async def record(error, job_name, session_factory):
        recorded.append((job_name, str(error)))
    monkeypatch.setattr(svc, "record_aggregation_error", record)
    fake = SimpleNamespace(session_factory=None, run_incremental=boom,
                           run_daily_closing=lambda: ok("closing"),
                           run_reconciliation=lambda: ok("reconcile"))
    await svc.run_scheduled_jobs(fake)
    assert recorded == [(svc.JOB_NAME, "db down")]
    assert ran == ["closing", "reconcile"]
    assert "daily_footfall_5min failed" in caplog.text


class FakeEngine:
    """Stands in for app.database.engine so the real lifespan runs without PostgreSQL."""

    @asynccontextmanager
    async def begin(self):
        async def noop(*args, **kwargs):
            return None
        yield SimpleNamespace(run_sync=noop, execute=noop)


@pytest.mark.parametrize("enabled", [False, True])
async def test_lifespan_starts_scheduler_only_when_enabled_and_stops_it(monkeypatch, ticks, enabled):
    monkeypatch.setattr(main, "engine", FakeEngine())
    monkeypatch.setenv("DAILY_AGGREGATION_SCHEDULER_ENABLED", "true" if enabled else "false")
    async with main.lifespan(main.app):
        task = svc._scheduler_task
        assert (task is not None) is enabled
        await asyncio.sleep(0.01)
        assert bool(ticks) is enabled
    assert svc._scheduler_task is None
    if enabled:
        assert task.cancelled()
