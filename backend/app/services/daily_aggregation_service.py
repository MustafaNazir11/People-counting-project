"""
Daily footfall aggregation: sensor_line_readings -> daily_footfall_aggregates.

Rules (shared by every job and by verification):
- Correction rows (is_correction) never count.
- A reading belongs to the Asia/Kuwait date/hour of COALESCE(period_start_at, recorded_at).
  Day filters are written as timestamp ranges [local midnight, next local midnight) so the
  (sensor_id, COALESCE(period_start_at, recorded_at)) index (migration 0014) can be used.
- A line is identified by (sensor_id, line_uuid); line_id/line_name are taken from the
  latest reading of the day, so renames never split a line.
- Whole sensor-days are recomputed from raw rows, so re-runs and late arrivals never
  double-count. Raw readings are never modified.
- Hourly arrays are PostgreSQL 1-based: index 1 = 00:00-00:59, index 24 = 23:00-23:59.

Jobs (all serialized across every worker by one transaction-level advisory lock):
- run_incremental()       every 5 min: sensor-days touched by newly received readings.
- run_daily_closing()     once per day after 00:15 Kuwait: the previous Kuwait day.
- run_reconciliation()    once per day after 03:00 Kuwait: verify + repair the last 35 days.
- initialize_watermark()  one-off, manual: catch up and seed the incremental watermark.
- backfill() / verify()   manual tools (no lock, never touch the watermark).

Locked jobs run with transaction-local statement / idle-in-transaction timeouts, and each
scheduled job has a wall-clock timeout. Failed closing/reconciliation runs back off
exponentially (aggregation_jobs.retry_after, migration 0015); incremental retries every tick.

The scheduler (start_scheduler/stop_scheduler) is started from app.main's lifespan only
when DAILY_AGGREGATION_SCHEDULER_ENABLED=true. See backend/DAILY_AGGREGATION.md.
"""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress
from datetime import date, datetime, time, timedelta
from typing import AsyncIterator, Optional, Sequence

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.database import AsyncSessionLocal

logger = logging.getLogger(__name__)

REPORT_TIMEZONE = "Asia/Kuwait"
JOB_NAME = "daily_footfall_5min"
CLOSING_JOB = "daily_footfall_closing"
RECONCILE_JOB = "daily_footfall_reconcile"
ADVISORY_LOCK_KEY = 731904215
DEFAULT_OVERLAP_MINUTES = 15
SCHEDULER_INTERVAL_SECONDS = 300
CLOSING_AT = time(0, 15)      # Kuwait local
RECONCILE_AT = time(3, 0)     # Kuwait local
RECONCILE_DAYS = 35
AGE_BUCKETS = 8

# Generous on purpose: one reconciliation statement scans 35 days of raw readings.
STATEMENT_TIMEOUT_MS = 15 * 60 * 1000
# Kills a lock holder whose client vanished (crash, half-open TCP) mid-transaction.
IDLE_IN_TRANSACTION_TIMEOUT_MS = 5 * 60 * 1000
# Wall-clock cap per scheduled job, also covering client-side hangs the server cannot see.
JOB_TIMEOUT_SECONDS = 30 * 60
# Retry backoff after a failed run: (base, cap) seconds, doubling per consecutive failure.
# 0 = no backoff (incremental keeps its 5-minute cadence).
RETRY_BACKOFF_SECONDS = {
    JOB_NAME: (0, 0),
    CLOSING_JOB: (5 * 60, 60 * 60),
    RECONCILE_JOB: (30 * 60, 6 * 60 * 60),
}

# Inlined as a literal (constant, not user input) so every query uses the same zone.
_EVENT_AT = "COALESCE(r.period_start_at, r.recorded_at)"
_LOCAL_EVENT_AT = f"({_EVENT_AT} AT TIME ZONE '{REPORT_TIMEZONE}')"
_SENSOR_FILTER = (
    "(CAST(:sensor_ids AS integer[]) IS NULL OR r.sensor_id = ANY(CAST(:sensor_ids AS integer[])))"
)


def _event_in_local_days(start_param: str, end_param: str) -> str:
    """Index-friendly form of `local_date BETWEEN :start AND :end` (Kuwait dates):
    event_at in [local midnight of start, local midnight of end + 1 day)."""
    return (
        f"{_EVENT_AT} >= (CAST(:{start_param} AS date)::timestamp AT TIME ZONE '{REPORT_TIMEZONE}') "
        f"AND {_EVENT_AT} < ((CAST(:{end_param} AS date) + 1)::timestamp AT TIME ZONE '{REPORT_TIMEZONE}')"
    )


_RECOMPUTE_SQL = f"""
WITH source AS (
    SELECT r.sensor_id, r.line_uuid, r.line_id, r.line_name,
           r.individuals_in, r.individuals_out, r.male_in, r.male_out,
           r.group_in, r.children_in, r.age_dist, r.recorded_at, r.received_at,
           {_EVENT_AT} AS event_at,
           EXTRACT(HOUR FROM {_LOCAL_EVENT_AT})::integer AS local_hour
    FROM sensor_line_readings AS r
    WHERE r.sensor_id = :sensor_id
      AND r.is_correction IS NOT TRUE
      AND {_event_in_local_days("local_date", "local_date")}
),
line_totals AS (
    SELECT sensor_id, line_uuid,
           (array_agg(line_id ORDER BY event_at DESC, received_at DESC))[1] AS line_id,
           (array_agg(line_name ORDER BY event_at DESC, received_at DESC))[1] AS line_name,
           SUM(individuals_in)::integer AS entries,
           SUM(male_in)::integer AS male_entries,
           SUM(group_in)::integer AS group_entries,
           SUM(children_in)::integer AS children_entries,
           SUM(individuals_out)::integer AS exits,
           SUM(male_out)::integer AS male_exits,
           COUNT(*)::integer AS readings,
           MAX(recorded_at) AS last_recorded_at,
           ARRAY[
               SUM(COALESCE(age_dist[1], 0)), SUM(COALESCE(age_dist[2], 0)),
               SUM(COALESCE(age_dist[3], 0)), SUM(COALESCE(age_dist[4], 0)),
               SUM(COALESCE(age_dist[5], 0)), SUM(COALESCE(age_dist[6], 0)),
               SUM(COALESCE(age_dist[7], 0)), SUM(COALESCE(age_dist[8], 0))
           ]::integer[] AS age_entries
    FROM source
    GROUP BY sensor_id, line_uuid
),
hour_totals AS (
    SELECT line_uuid, local_hour,
           SUM(individuals_in) AS entries, SUM(individuals_out) AS exits, COUNT(*) AS readings
    FROM source
    GROUP BY line_uuid, local_hour
),
hourly AS (
    -- Full 0..23 grid per line so empty hours are 0 and array position = hour + 1.
    SELECT g.line_uuid,
           array_agg(COALESCE(t.entries, 0) ORDER BY h.hour_num)::integer[] AS entries_by_hour,
           array_agg(COALESCE(t.exits, 0) ORDER BY h.hour_num)::integer[] AS exits_by_hour,
           array_agg(COALESCE(t.readings, 0) ORDER BY h.hour_num)::integer[] AS readings_by_hour
    FROM line_totals AS g
    CROSS JOIN generate_series(0, 23) AS h(hour_num)
    LEFT JOIN hour_totals AS t
      ON t.line_uuid = g.line_uuid AND t.local_hour = h.hour_num
    GROUP BY g.line_uuid
)
INSERT INTO daily_footfall_aggregates (
    sensor_id, line_uuid, local_date, line_id, line_name,
    entries, male_entries, group_entries, children_entries, exits, male_exits, readings,
    age_entries, entries_by_hour, exits_by_hour, readings_by_hour,
    last_recorded_at, aggregated_at
)
SELECT g.sensor_id, g.line_uuid, CAST(:local_date AS date), g.line_id, g.line_name,
       g.entries, g.male_entries, g.group_entries, g.children_entries,
       g.exits, g.male_exits, g.readings,
       g.age_entries, h.entries_by_hour, h.exits_by_hour, h.readings_by_hour,
       g.last_recorded_at, NOW()
FROM line_totals AS g
JOIN hourly AS h ON h.line_uuid = g.line_uuid
ON CONFLICT (sensor_id, line_uuid, local_date) DO UPDATE SET
    line_id = EXCLUDED.line_id,
    line_name = EXCLUDED.line_name,
    entries = EXCLUDED.entries,
    male_entries = EXCLUDED.male_entries,
    group_entries = EXCLUDED.group_entries,
    children_entries = EXCLUDED.children_entries,
    exits = EXCLUDED.exits,
    male_exits = EXCLUDED.male_exits,
    readings = EXCLUDED.readings,
    age_entries = EXCLUDED.age_entries,
    entries_by_hour = EXCLUDED.entries_by_hour,
    exits_by_hour = EXCLUDED.exits_by_hour,
    readings_by_hour = EXCLUDED.readings_by_hour,
    last_recorded_at = EXCLUDED.last_recorded_at,
    aggregated_at = NOW()
"""

# verify(): aggregate column -> raw expression, summed per (sensor, line, day, hour) group.
_SCALAR_FIELDS = {
    "entries": "SUM(r.individuals_in)",
    "exits": "SUM(r.individuals_out)",
    "male_entries": "SUM(r.male_in)",
    "male_exits": "SUM(r.male_out)",
    "group_entries": "SUM(r.group_in)",
    "children_entries": "SUM(r.children_in)",
    "readings": "COUNT(*)",
}
# hourly aggregate array -> the scalar field it buckets by local hour
_HOURLY_FIELDS = {"entries_by_hour": "entries", "exits_by_hour": "exits", "readings_by_hour": "readings"}
# Same NULL/short-array semantics as aggregation: a missing bucket counts as 0.
_AGE_COLUMNS = [f"SUM(COALESCE(r.age_dist[{i}], 0)) AS age_{i}" for i in range(1, AGE_BUCKETS + 1)]


class AggregationError(RuntimeError):
    """Raised when daily aggregation cannot safely proceed."""


def _range_params(start_date: date, end_date: date, sensor_ids: Optional[Sequence[int]]) -> dict:
    if end_date < start_date:
        raise ValueError("end_date must be on or after start_date")
    return {
        "start_date": start_date,
        "end_date": end_date,
        "sensor_ids": list(sensor_ids) if sensor_ids else None,
    }


def _retry_delay(job_name: str, consecutive_failures: int) -> Optional[timedelta]:
    base, cap = RETRY_BACKOFF_SECONDS.get(job_name, (0, 0))
    if not base:
        return None
    return timedelta(seconds=min(cap, base * 2 ** (consecutive_failures - 1)))


async def _record_failure(
    session: AsyncSession, job_name: str, error: str, local_now: Optional[datetime] = None
) -> None:
    """Count a failed run and schedule its next attempt (never touches last_success_at)."""
    failures = await session.scalar(
        text(
            """
            INSERT INTO aggregation_jobs (job_name, last_error, consecutive_failures)
            VALUES (:job, :error, 1)
            ON CONFLICT (job_name) DO UPDATE SET
                last_error = EXCLUDED.last_error,
                consecutive_failures = aggregation_jobs.consecutive_failures + 1
            RETURNING consecutive_failures
            """
        ),
        {"job": job_name, "error": error[:8000]},
    )
    await session.execute(
        text(
            f"""
            UPDATE aggregation_jobs
            SET retry_after = COALESCE(CAST(:at AS timestamp) AT TIME ZONE '{REPORT_TIMEZONE}', NOW())
                              + CAST(:delay AS interval)
            WHERE job_name = :job
            """
        ),
        {"job": job_name, "at": local_now, "delay": _retry_delay(job_name, failures)},
    )


class DailyFootfallAggregator:
    """Aggregate periodic sensor readings into permanent daily summaries."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession] = AsyncSessionLocal,
        overlap_minutes: int = DEFAULT_OVERLAP_MINUTES,
        statement_timeout_ms: int = STATEMENT_TIMEOUT_MS,
        idle_in_transaction_timeout_ms: int = IDLE_IN_TRANSACTION_TIMEOUT_MS,
    ) -> None:
        self.session_factory = session_factory
        self.overlap_minutes = overlap_minutes
        self.statement_timeout_ms = statement_timeout_ms
        self.idle_in_transaction_timeout_ms = idle_in_transaction_timeout_ms

    # ---- building blocks -------------------------------------------------------------

    @asynccontextmanager
    async def _locked(self) -> AsyncIterator[Optional[AsyncSession]]:
        """One transaction holding the aggregation advisory lock; yields None if another
        session (any worker/process) holds it.

        The timeouts are transaction-local (set_config(..., true)). Any error, timeout or
        cancellation ends the transaction: PostgreSQL rolls back every aggregate write and
        the watermark update together and releases the xact-level lock.
        """
        async with self.session_factory() as session, session.begin():
            await session.execute(
                text(
                    "SELECT set_config('statement_timeout', :st, true), "
                    "set_config('idle_in_transaction_session_timeout', :idle, true)"
                ),
                {"st": str(self.statement_timeout_ms), "idle": str(self.idle_in_transaction_timeout_ms)},
            )
            locked = await session.scalar(
                text("SELECT pg_try_advisory_xact_lock(:key)"), {"key": ADVISORY_LOCK_KEY}
            )
            yield session if locked else None

    async def _job_row(self, session: AsyncSession, job_name: str, create: bool = False):
        if create:
            await session.execute(
                text("INSERT INTO aggregation_jobs (job_name) VALUES (:job) ON CONFLICT DO NOTHING"),
                {"job": job_name},
            )
        return (
            await session.execute(
                text(
                    f"""
                    SELECT watermark,
                           last_success_at AT TIME ZONE '{REPORT_TIMEZONE}' AS last_success_local,
                           retry_after AT TIME ZONE '{REPORT_TIMEZONE}' AS retry_after_local
                    FROM aggregation_jobs WHERE job_name = :job FOR UPDATE
                    """
                ),
                {"job": job_name},
            )
        ).first()

    async def _mark_success(self, session: AsyncSession, job_name: str, local_now: datetime) -> None:
        """Stamp the run's own Kuwait time (== NOW() in production), so the due check and
        the stored time always agree. Clears all failure/backoff state."""
        await session.execute(
            text(
                f"UPDATE aggregation_jobs SET last_success_at = CAST(:at AS timestamp) "
                f"AT TIME ZONE '{REPORT_TIMEZONE}', last_error = NULL, consecutive_failures = 0, "
                f"retry_after = NULL WHERE job_name = :job"
            ),
            {"job": job_name, "at": local_now},
        )

    async def _local_now(self, session: AsyncSession) -> datetime:
        """Kuwait wall-clock time from PostgreSQL (the app host may lack tzdata)."""
        return await session.scalar(text(f"SELECT NOW() AT TIME ZONE '{REPORT_TIMEZONE}'"))

    async def _due(self, session: AsyncSession, job_name: str, at: time, now: Optional[datetime]):
        """Return Kuwait 'now' if today's run at `at` is due, not yet done, and not in a
        failure backoff window; else None."""
        local_now = now or await self._local_now(session)
        due_at = datetime.combine(local_now.date(), at)
        if local_now < due_at:
            return None
        job = await self._job_row(session, job_name, create=True)
        if job.last_success_local is not None and job.last_success_local >= due_at:
            return None
        if job.retry_after_local is not None and local_now < job.retry_after_local:
            logger.debug("Daily footfall %s backing off until %s", job_name, job.retry_after_local)
            return None
        return local_now

    async def _sensor_days(self, session: AsyncSession, params: dict) -> list:
        """Sensor-days in a Kuwait date range that have readings (any kind) or aggregate rows,
        so days left with only stale aggregate rows are rebuilt (i.e. emptied) too."""
        return (
            await session.execute(
                text(
                    f"""
                    SELECT r.sensor_id, {_LOCAL_EVENT_AT}::date AS local_date
                    FROM sensor_line_readings AS r
                    WHERE {_event_in_local_days("start_date", "end_date")}
                      AND {_SENSOR_FILTER}
                    UNION
                    SELECT r.sensor_id, r.local_date
                    FROM daily_footfall_aggregates AS r
                    WHERE r.local_date BETWEEN :start_date AND :end_date
                      AND {_SENSOR_FILTER}
                    ORDER BY 1, 2
                    """
                ),
                params,
            )
        ).all()

    async def _recompute_sensor_day(
        self, session: AsyncSession, sensor_id: int, local_date: date
    ) -> int:
        """Replace every aggregate row of one sensor/local day, in the caller's transaction.

        Deleting first means a line with no valid readings left cannot keep a stale row.
        """
        params = {"sensor_id": sensor_id, "local_date": local_date}
        await session.execute(
            text(
                "DELETE FROM daily_footfall_aggregates "
                "WHERE sensor_id = :sensor_id AND local_date = CAST(:local_date AS date)"
            ),
            params,
        )
        result = await session.execute(text(_RECOMPUTE_SQL), params)
        return int(result.rowcount or 0)

    async def _compare(self, session: AsyncSession, params: dict) -> list[tuple[int, date, str]]:
        """(sensor_id, local_date, description) for every aggregate that differs from raw.

        Expected values are rebuilt in Python from raw rows grouped by Kuwait hour,
        independently of the aggregation SQL, for every metric derivable from raw data:
        entries, exits, male_entries, male_exits, group_entries, children_entries, readings,
        female_unclassified_entries, last_recorded_at, age_entries[1..8] and the three
        24-position hourly arrays. Rows missing on either side are reported too.
        (line_id/line_name are labels, not metrics, and are not compared.)
        """
        raw_cols = ", ".join(
            [f"{expr} AS {name}" for name, expr in _SCALAR_FIELDS.items()]
            + ["MAX(r.recorded_at) AS last_recorded_at"]
            + _AGE_COLUMNS
        )
        raw_rows = (
            await session.execute(
                text(
                    f"""
                    SELECT r.sensor_id, r.line_uuid, {_LOCAL_EVENT_AT}::date AS local_date,
                           EXTRACT(HOUR FROM {_LOCAL_EVENT_AT})::integer AS local_hour,
                           {raw_cols}
                    FROM sensor_line_readings AS r
                    WHERE r.is_correction IS NOT TRUE
                      AND {_event_in_local_days("start_date", "end_date")}
                      AND {_SENSOR_FILTER}
                    GROUP BY 1, 2, 3, 4
                    """
                ),
                params,
            )
        ).mappings().all()
        agg_rows = (
            await session.execute(
                text(
                    f"""
                    SELECT r.sensor_id, r.line_uuid, r.local_date,
                           {", ".join(f"r.{name}" for name in _SCALAR_FIELDS)},
                           r.female_unclassified_entries, r.last_recorded_at, r.age_entries,
                           {", ".join(f"r.{name}" for name in _HOURLY_FIELDS)}
                    FROM daily_footfall_aggregates AS r
                    WHERE r.local_date BETWEEN :start_date AND :end_date
                      AND {_SENSOR_FILTER}
                    """
                ),
                params,
            )
        ).mappings().all()

        expected: dict[tuple, dict] = {}
        for row in raw_rows:
            key = (row["sensor_id"], row["line_uuid"], row["local_date"])
            day = expected.setdefault(key, {
                **{name: 0 for name in _SCALAR_FIELDS},
                "last_recorded_at": None,
                "age_entries": [0] * AGE_BUCKETS,
                **{name: [0] * 24 for name in _HOURLY_FIELDS},
            })
            for name in _SCALAR_FIELDS:
                day[name] += int(row[name])
            if day["last_recorded_at"] is None or row["last_recorded_at"] > day["last_recorded_at"]:
                day["last_recorded_at"] = row["last_recorded_at"]
            for i in range(AGE_BUCKETS):
                day["age_entries"][i] += int(row[f"age_{i + 1}"])
            for name, source in _HOURLY_FIELDS.items():
                day[name][row["local_hour"]] += int(row[source])
        for day in expected.values():
            day["female_unclassified_entries"] = day["entries"] - day["male_entries"]

        actual = {(row["sensor_id"], row["line_uuid"], row["local_date"]): row for row in agg_rows}
        problems: list[tuple[int, date, str]] = []
        for key in sorted(expected.keys() | actual.keys(), key=lambda k: (k[0], k[2], k[1])):
            label = f"sensor={key[0]} line_uuid={key[1]} date={key[2]}"

            def report(message: str) -> None:
                problems.append((key[0], key[2], f"{label}: {message}"))

            if key not in actual:
                report("missing aggregate row")
                continue
            if key not in expected:
                report("aggregate row has no raw readings")
                continue
            exp, act = expected[key], actual[key]
            for name in [*_SCALAR_FIELDS, "female_unclassified_entries", "last_recorded_at"]:
                if exp[name] != act[name]:
                    report(f"{name} raw={exp[name]} aggregate={act[name]}")
            for name in ["age_entries", *_HOURLY_FIELDS]:
                exp_values, act_values = exp[name], list(act[name] or [])
                if len(act_values) != len(exp_values):
                    report(f"{name} has {len(act_values)} positions, expected {len(exp_values)}")
                for i, (raw_v, agg_v) in enumerate(zip(exp_values, act_values)):
                    if raw_v != agg_v:
                        where = f"{name}[{i + 1}]" + ("" if name == "age_entries" else f" ({i:02d}:00)")
                        report(f"{where} raw={raw_v} aggregate={agg_v}")
        return problems

    # ---- manual tools ----------------------------------------------------------------

    async def backfill(
        self,
        start_date: date,
        end_date: date,
        sensor_ids: Optional[Sequence[int]] = None,
    ) -> int:
        """Rebuild every sensor-day in an inclusive Kuwait date range. Returns sensor-days done.

        Each sensor-day commits in its own transaction (always complete, never half-written),
        so a long backfill does not hold locks for its whole duration. Never touches the
        watermark. Safe alongside the scheduler: every writer recomputes whole days from raw.
        """
        params = _range_params(start_date, end_date, sensor_ids)
        async with self.session_factory() as session:
            sensor_days = await self._sensor_days(session, params)

        for sensor_id, local_date in sensor_days:
            async with self.session_factory() as session, session.begin():
                await self._recompute_sensor_day(session, int(sensor_id), local_date)

        logger.info(
            "Daily footfall backfill completed: %s sensor-days (%s to %s)",
            len(sensor_days), start_date, end_date,
        )
        return len(sensor_days)

    async def verify(
        self,
        start_date: date,
        end_date: date,
        sensor_ids: Optional[Sequence[int]] = None,
    ) -> list[str]:
        """Compare aggregates against raw readings (read-only). Returns mismatches ([] = match)."""
        params = _range_params(start_date, end_date, sensor_ids)
        async with self.session_factory() as session:
            return [message for _, _, message in await self._compare(session, params)]

    async def initialize_watermark(self) -> Optional[tuple[datetime, int]]:
        """One-off: catch up everything received up to a fixed upper watermark, then seed it.

        Returns (watermark, sensor-days recomputed), or None if there are no readings.
        All-or-nothing in one locked transaction, so a failure leaves the watermark NULL and
        it can simply be retried. Refuses if the watermark is already set (never moves back).

        Affected sensor-days = any reading received <= upper whose line/day has no aggregate
        row, or was received after that row was aggregated (minus the overlap window for
        commit latency). That covers readings that arrived during/after the backfill, and
        days the backfill never covered. Readings received after `upper` are picked up by
        the first run_incremental(), which rescans from upper - overlap.
        """
        async with self._locked() as session:
            if session is None:
                raise AggregationError("Another aggregation run holds the lock; retry shortly.")
            job = await self._job_row(session, JOB_NAME)
            if job is None:
                raise AggregationError(f"Missing aggregation_jobs row for {JOB_NAME!r}.")
            if job.watermark is not None:
                raise AggregationError(
                    f"Watermark already initialized ({job.watermark.isoformat()}); "
                    "run_incremental() maintains it from here."
                )
            upper = await session.scalar(text("SELECT MAX(received_at) FROM sensor_line_readings"))
            if upper is None:
                logger.warning("No raw readings found; aggregation watermark remains NULL")
                return None

            affected = (
                await session.execute(
                    text(
                        f"""
                        SELECT DISTINCT r.sensor_id, {_LOCAL_EVENT_AT}::date AS local_date
                        FROM sensor_line_readings AS r
                        LEFT JOIN daily_footfall_aggregates AS a
                          ON a.sensor_id = r.sensor_id
                         AND a.line_uuid = r.line_uuid
                         AND a.local_date = {_LOCAL_EVENT_AT}::date
                        WHERE r.received_at <= :upper
                          AND (a.aggregated_at IS NULL OR r.received_at > a.aggregated_at - CAST(:overlap AS interval))
                        ORDER BY 1, 2
                        """
                    ),
                    {"upper": upper, "overlap": timedelta(minutes=self.overlap_minutes)},
                )
            ).all()
            for sensor_id, local_date in affected:
                await self._recompute_sensor_day(session, int(sensor_id), local_date)

            await session.execute(
                text(
                    "UPDATE aggregation_jobs SET watermark = :upper, last_success_at = NOW(), "
                    "last_error = NULL, consecutive_failures = 0, retry_after = NULL "
                    "WHERE job_name = :job AND watermark IS NULL"
                ),
                {"upper": upper, "job": JOB_NAME},
            )
            logger.info(
                "Daily footfall watermark initialized at %s after catching up %s sensor-days",
                upper.isoformat(), len(affected),
            )
            return upper, len(affected)

    # ---- scheduled jobs (each returns None when skipped / not due) ---------------------

    async def run_incremental(self) -> Optional[int]:
        """Recompute sensor-days touched by readings received since the watermark.

        1. Capture a fixed upper bound = MAX(received_at) BEFORE scanning.
        2. Scan readings with received_at in [watermark - overlap, upper] (uses the
           received_at index). Corrections are included in discovery, so a day whose only
           new rows are corrections is re-checked; recompute itself excludes them.
        3. Recompute each sensor-day from raw, then advance the watermark to upper.
        All in one transaction: a failure rolls back the work AND the watermark. Rows that
        commit later with an older received_at fall inside the next run's overlap window;
        rows newer than upper are simply next run's work.
        """
        async with self._locked() as session:
            if session is None:
                logger.info("Daily footfall aggregation skipped: another runner holds the lock")
                return None
            job = await self._job_row(session, JOB_NAME)
            if job is None:
                raise AggregationError(f"Missing aggregation_jobs row for {JOB_NAME!r}.")
            if job.watermark is None:
                raise AggregationError(
                    "Aggregation watermark is NULL. Run "
                    "`python manage_daily_aggregates.py init-watermark` first."
                )

            since = job.watermark - timedelta(minutes=self.overlap_minutes)
            upper = await session.scalar(
                text("SELECT MAX(received_at) FROM sensor_line_readings WHERE received_at >= :since"),
                {"since": since},
            )
            dirty_days = []
            if upper is not None:
                dirty_days = (
                    await session.execute(
                        text(
                            f"""
                            SELECT DISTINCT r.sensor_id, {_LOCAL_EVENT_AT}::date AS local_date
                            FROM sensor_line_readings AS r
                            WHERE r.received_at >= :since AND r.received_at <= :upper
                            ORDER BY 1, 2
                            """
                        ),
                        {"since": since, "upper": upper},
                    )
                ).all()
                for sensor_id, local_date in dirty_days:
                    await self._recompute_sensor_day(session, int(sensor_id), local_date)

            await session.execute(
                text(
                    """
                    UPDATE aggregation_jobs
                    SET watermark = GREATEST(watermark, COALESCE(CAST(:upper AS timestamptz), watermark)),
                        last_success_at = NOW(),
                        last_error = NULL,
                        consecutive_failures = 0,
                        retry_after = NULL
                    WHERE job_name = :job
                    """
                ),
                {"upper": upper, "job": JOB_NAME},
            )
            if dirty_days:
                logger.info("Incremental daily footfall aggregation: %s sensor-days", len(dirty_days))
            return len(dirty_days)

    async def run_daily_closing(self, now: Optional[datetime] = None) -> Optional[int]:
        """After 00:15 Kuwait, recompute the previous Kuwait day for all sensors, once per day.

        `now` (naive Kuwait wall-clock) is for tests. Never touches the incremental watermark.
        """
        async with self._locked() as session:
            if session is None:
                return None
            local_now = await self._due(session, CLOSING_JOB, CLOSING_AT, now)
            if local_now is None:
                return None
            day = local_now.date() - timedelta(days=1)
            sensor_days = await self._sensor_days(session, _range_params(day, day, None))
            for sensor_id, local_date in sensor_days:
                await self._recompute_sensor_day(session, int(sensor_id), local_date)
            await self._mark_success(session, CLOSING_JOB, local_now)
            logger.info("Daily footfall closing for %s: %s sensors", day, len(sensor_days))
            return len(sensor_days)

    async def run_reconciliation(
        self, now: Optional[datetime] = None, force: bool = False
    ) -> Optional[list[str]]:
        """After 03:00 Kuwait (or when forced), verify the previous 35 Kuwait days and repair.

        Returns the mismatches still unresolved after repair ([] = all good), or None when
        skipped. Every mismatch found is logged (WARNING). Repairs that worked are committed.
        If anything is still unresolved, the run counts as FAILED: unresolved mismatches are
        logged at ERROR, stored in last_error, last_success_at is NOT updated, and the job is
        retried after a backoff (30 min, doubling, max 6 h). `force` ignores the schedule
        and the backoff (manual CLI use).
        """
        async with self._locked() as session:
            if session is None:
                return None
            if force:
                local_now = now or await self._local_now(session)
                await self._job_row(session, RECONCILE_JOB, create=True)
            else:
                local_now = await self._due(session, RECONCILE_JOB, RECONCILE_AT, now)
                if local_now is None:
                    return None
            end = local_now.date() - timedelta(days=1)
            start = end - timedelta(days=RECONCILE_DAYS - 1)

            found = await self._compare(session, _range_params(start, end, None))
            unresolved: list[str] = []
            if found:
                for _, _, message in found:
                    logger.warning("Daily footfall reconciliation mismatch: %s", message)
                days = sorted({(sensor_id, local_date) for sensor_id, local_date, _ in found})
                for sensor_id, local_date in days:
                    await self._recompute_sensor_day(session, int(sensor_id), local_date)
                sensors = sorted({sensor_id for sensor_id, _ in days})
                unresolved = [
                    message
                    for _, _, message in await self._compare(session, _range_params(start, end, sensors))
                ]
                for message in unresolved:
                    logger.error("Daily footfall reconciliation UNRESOLVED: %s", message)

            if unresolved:
                summary = f"{len(unresolved)} unresolved mismatches ({start}..{end}): " + "; ".join(unresolved)
                await _record_failure(session, RECONCILE_JOB, summary, local_now)
            else:
                await self._mark_success(session, RECONCILE_JOB, local_now)
            logger.info(
                "Daily footfall reconciliation %s..%s: %s mismatches found, %s unresolved",
                start, end, len(found), len(unresolved),
            )
            return unresolved


async def record_aggregation_error(
    error: BaseException,
    job_name: str = JOB_NAME,
    session_factory: async_sessionmaker[AsyncSession] = AsyncSessionLocal,
) -> None:
    """Persist a failed (rolled back) run: last_error, failure count and retry backoff."""
    async with session_factory() as session, session.begin():
        await _record_failure(session, job_name, f"{type(error).__name__}: {error}")


# ---- in-process scheduler ----------------------------------------------------------------

_scheduler_task: Optional[asyncio.Task] = None


def scheduler_enabled() -> bool:
    return os.getenv("DAILY_AGGREGATION_SCHEDULER_ENABLED", "false").strip().lower() in {"1", "true", "yes"}


async def run_scheduled_jobs(aggregator: Optional[DailyFootfallAggregator] = None) -> None:
    """One scheduler tick. A failing or timed-out job is logged and recorded (with backoff
    for the daily jobs); the others still run."""
    aggregator = aggregator or DailyFootfallAggregator()
    jobs = (
        (JOB_NAME, aggregator.run_incremental),
        (CLOSING_JOB, aggregator.run_daily_closing),
        (RECONCILE_JOB, aggregator.run_reconciliation),
    )
    for job_name, job in jobs:
        try:
            # Timeout cancels the job inside its transaction -> rollback + lock release.
            await asyncio.wait_for(job(), timeout=JOB_TIMEOUT_SECONDS)
        except Exception as exc:  # CancelledError is not an Exception, so shutdown still works
            logger.exception("Daily footfall job %s failed", job_name)
            try:
                await record_aggregation_error(exc, job_name, aggregator.session_factory)
            except Exception:
                logger.exception("Could not record failure of daily footfall job %s", job_name)


async def _scheduler_loop(interval_seconds: float) -> None:
    while True:
        await run_scheduled_jobs()
        await asyncio.sleep(interval_seconds)


def start_scheduler(interval_seconds: float = SCHEDULER_INTERVAL_SECONDS) -> asyncio.Task:
    """Start the background loop (idempotent: one loop per worker process)."""
    global _scheduler_task
    if _scheduler_task is None or _scheduler_task.done():
        _scheduler_task = asyncio.create_task(
            _scheduler_loop(interval_seconds), name="daily-footfall-scheduler"
        )
        logger.info("Daily footfall scheduler started (every %ss)", interval_seconds)
    return _scheduler_task


async def stop_scheduler() -> None:
    """Cancel the loop and wait for it; an in-flight job's transaction rolls back."""
    global _scheduler_task
    task, _scheduler_task = _scheduler_task, None
    if task is not None:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
