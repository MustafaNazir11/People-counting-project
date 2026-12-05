# Daily footfall aggregation

`daily_footfall_aggregates` holds one row per `(sensor_id, line_uuid, local_date)`, built from
`sensor_line_readings`. Code: `app/services/daily_aggregation_service.py`. CLI: `manage_daily_aggregates.py`.

Rules shared by every job and by verification:
- Days and hours are Asia/Kuwait, computed from `COALESCE(period_start_at, recorded_at)`.
  Day filters are timestamp ranges, `[local midnight, next local midnight)`, so the index
  `(sensor_id, COALESCE(period_start_at, recorded_at))` from migration `0014` can serve them.
- Rows with `is_correction` set never count.
- A line is `(sensor_id, line_uuid)`. A renamed line keeps one row, labelled with its latest name.
- Every write recomputes a whole sensor-day from raw readings. Re-runs never double-count, and raw
  readings are never modified.
- Hourly arrays are 1-based: `entries_by_hour[1]` is 00:00–00:59.

## Jobs

| Job (`aggregation_jobs.job_name`) | When | What |
|---|---|---|
| `daily_footfall_5min` | every 5 minutes | Recomputes the sensor-days touched by readings received since the watermark. |
| `daily_footfall_closing` | once a day, at the first tick after 00:15 Kuwait | Recomputes the previous Kuwait day for all sensors. Leaves the watermark alone. |
| `daily_footfall_reconcile` | once a day, at the first tick after 03:00 Kuwait | Checks the previous 35 Kuwait days against raw readings and repairs the mismatched sensor-days. If any mismatch remains after the repair, the run counts as **failed** and backs off before retrying. |

`verify` and reconciliation compare every metric that can be derived from raw readings:
`entries`, `exits`, `male_entries`, `male_exits`, `group_entries`, `children_entries`,
`readings`, `female_unclassified_entries`, `last_recorded_at`, all 8 `age_entries` positions, and
all 24 positions of `entries_by_hour`, `exits_by_hour` and `readings_by_hour`. They also report
missing aggregate rows, and aggregate rows that have no valid raw readings. `line_id` and
`line_name` are labels, not metrics, so they aren't compared.

### How the scheduler works
- **Start:** `app/main.py`'s lifespan calls `start_scheduler()`, but only when
  `DAILY_AGGREGATION_SCHEDULER_ENABLED=true`. It's one `asyncio` background task per worker
  process, so it doesn't delay startup. Calling it twice in the same worker still gives one loop.
- **Each tick:** it runs the three jobs in order. The first tick happens at startup, then one every
  300 s. Closing and reconciliation only do work when due. Due means today's 00:15 (or 03:00) has
  passed and that job's `last_success_at` is earlier than that. The due check reads the database,
  so a restart, a skipped tick or downtime never loses a run. The job simply runs at the next tick.
- **Failures:** a failing job is logged with its traceback and recorded in `last_error`. Its
  transaction rolls back, and the other jobs still run. The loop keeps going.
- **Timeouts:** every locked job sets two transaction-local limits:
  `statement_timeout` = 15 min, and `idle_in_transaction_session_timeout` = 5 min, which ends a
  lock holder whose client vanished. On top of that, each scheduled job has a 30-minute wall-clock
  limit (`asyncio.wait_for`). Hitting any of these rolls the job back: no aggregate rows are
  written, the watermark doesn't move, and the lock is released. The failure is recorded like any
  other error.
- **Retry backoff** (`consecutive_failures`, `retry_after`, migration `0015`): a failed run adds
  one to `consecutive_failures` and sets `retry_after`. Closing waits 5 min, doubling each time, up
  to 1 h. Reconciliation waits 30 min, doubling, up to 6 h. Incremental has no backoff and keeps
  its 5-minute cadence. Closing and reconciliation aren't attempted before `retry_after`. A failed
  run never updates `last_success_at`. A successful run resets `consecutive_failures`,
  `retry_after` and `last_error`. This state lives in PostgreSQL and is checked inside the lock,
  so it's consistent across workers.
- **Shutdown:** the lifespan cancels the task and waits for it. A job that's mid-run is
  interrupted, and its transaction rolls back.

### How the advisory lock prevents duplicate execution
Every scheduled job, and `init-watermark`, runs inside a transaction that first calls
`pg_try_advisory_xact_lock(731904215)`. One key covers all of these jobs, so at most one of them
runs at a time across every worker, process and server sharing the database.
- **Lock taken:** the job runs. PostgreSQL releases the lock at commit or rollback, even if the
  worker crashes.
- **Lock held by another session:** the job returns immediately ("skipped") without waiting. The
  next tick catches up, because the work is driven by the watermark and by `last_success_at`.
- **Not covered:** `backfill` and `verify` don't take the lock. They're still safe alongside the
  scheduler, because every writer recomputes whole days from raw readings.

### Incremental run and watermark safety
`run_incremental()` runs as one transaction holding the lock:
1. If the watermark is NULL, it fails with a clear error.
2. It captures a fixed upper bound before scanning anything:
   `upper = MAX(received_at) WHERE received_at >= watermark - 15 min`.
3. It finds changed sensor-days among readings with `received_at` between `watermark - 15 min`
   and `upper`, using the `received_at` index. Correction rows also mark their day as changed, so a
   stale aggregate row gets removed.
4. It recomputes each of those sensor-days. That's a delete followed by an insert, so lines with no
   valid readings left disappear.
5. It sets `watermark = GREATEST(watermark, upper)`. The watermark never moves backwards.

If anything fails, the whole transaction rolls back, so the watermark stays where it was. A reading
received after `upper` is the next run's work. A reading whose transaction committed late, with an
older `received_at`, falls inside the next run's 15-minute overlap window.

### Watermark initialization (one-off)
`initialize_watermark()` (CLI: `init-watermark`) runs as one transaction holding the lock:
1. It refuses if the watermark is already set, so it can never move it backwards.
2. It captures `upper = MAX(received_at)`.
3. It catches up every affected sensor-day received up to `upper`. Affected means the line/day
   has no aggregate row, or a reading arrived after that row was aggregated (minus 15 minutes, to
   allow for commit delay). This covers readings that arrived during or after the backfill, and days
   the backfill never covered.
4. It sets `watermark = upper`, but only while it is still NULL.

It's all-or-nothing: if it fails, the watermark stays NULL and you just re-run it. Readings that
arrive during the catch-up are picked up by the first incremental run, which rescans from
`upper - 15 min`.

## Commands
Every command runs against `DATABASE_URL` from `backend/.env`, or from the environment, which takes
priority. Commands that write refuse to run unless `--confirm-db` names that database.

```bash
# read-only
python manage_daily_aggregates.py status                                  # watermark, last success, failures, retry_after, last error per job
python manage_daily_aggregates.py verify --start 2026-11-01 --end 2026-11-30 [--sensor-id 3]

# writes aggregates / job state
python manage_daily_aggregates.py backfill --start 2026-11-01 --end 2026-11-30 [--sensor-id 3] --confirm-db NAME
python manage_daily_aggregates.py init-watermark  --confirm-db NAME       # one-off
python manage_daily_aggregates.py run-incremental --confirm-db NAME       # one 5-minute run, now
python manage_daily_aggregates.py reconcile       --confirm-db NAME       # verify + repair the last 35 days, now
```

To run a day's closing by hand, use `backfill` with the same date for `--start` and `--end`.
`verify` exits with 1 when it finds mismatches. `reconcile` exits with 1 when some remain unresolved.

To inspect job state in SQL:
```sql
SELECT job_name, watermark, last_success_at, consecutive_failures, retry_after, last_error
FROM aggregation_jobs ORDER BY job_name;
```
Searching the app logs for `daily_footfall` finds every run, failure and mismatch.

## Enabling in production (in order)
1. Apply migrations `0012` to `0015` in order.
   - `0013` and `0014` use `CREATE INDEX CONCURRENTLY`, so run each outside a transaction, for
     example with `psql -f`, not `psql -1`.
   - If a concurrent build fails, it leaves an INVALID index. Find it with
     `SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;`, drop it, and re-run the file.
   - Apply `0015` **before** deploying this code, because the jobs read its columns.
2. Make sure the backfill and `verify` both report 0 mismatches.
3. Run `init-watermark --confirm-db <name>`, then `status`. The watermark should now be set.
4. Run `run-incremental --confirm-db <name>` once by hand, then `status`. `last_error` should be empty.
5. Set `DAILY_AGGREGATION_SCHEDULER_ENABLED=true` and restart the API. Any number of workers is fine.
6. Check that the log line `Daily footfall scheduler started` appears, and that
   `daily_footfall_5min.last_success_at` advances every ~5 minutes.

If the scheduler is enabled before step 3, the incremental job fails on every tick with
"watermark is NULL". The error is logged and recorded, and nothing is written. Closing and
reconciliation still run.

## Disabling safely
Set `DAILY_AGGREGATION_SCHEDULER_ENABLED=false`, or remove it, and restart the API. Nothing else
is needed. A job interrupted mid-run rolls back. Leave the watermark as it is: when you re-enable,
the next run catches up on everything received while the scheduler was off.

## Troubleshooting
| Symptom | Check / fix |
|---|---|
| `last_error` set on `daily_footfall_5min` | Read the error and the logged traceback. The run rolled back, so the watermark didn't move. Fix the cause, then `run-incremental` (or wait for the next tick). A successful run clears the error. |
| "watermark is NULL" | Initialization hasn't been done. Follow the enable steps from step 2. |
| "already initialized" from `init-watermark` | Expected. The incremental job maintains the watermark from here. |
| `last_success_at` not advancing, no errors | Check the scheduler is enabled and the log shows it started. Repeated "skipped: another runner holds the lock" means a long job, such as reconciliation, is holding the lock. To see who holds it: `SELECT pid, granted FROM pg_locks WHERE locktype = 'advisory' AND objid = 731904215;` |
| `last_error` on `daily_footfall_reconcile` says "unresolved mismatches" | The repaired sensor-days still differ from raw. Run `verify` for those dates; if it reports the same rows, investigate before re-running. Note that a reading arriving during reconciliation can cause a one-off mismatch, which the next incremental run fixes. |
| `retry_after` is in the future and closing/reconciliation don't run | The job is backing off after failures. Read `last_error`. To retry reconciliation now, run `reconcile --confirm-db <name>` (it ignores the backoff). For closing, `backfill` that day. Or clear the backoff: `UPDATE aggregation_jobs SET retry_after = NULL WHERE job_name = '…';` |
| `last_error` mentions `statement timeout` or `TimeoutError` | A statement ran over 15 min, or a whole job ran over 30 min. Nothing was written. Check the query plans and whether index `0014` exists and is valid. |
| Aggregates look stale for one day | Run `verify` for that day, then `backfill` for it. Both are safe while the scheduler runs. |
