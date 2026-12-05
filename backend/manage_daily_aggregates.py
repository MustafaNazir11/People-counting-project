"""Manually run, verify or inspect the daily footfall aggregation (Asia/Kuwait days).

Read-only:
    python manage_daily_aggregates.py status
    python manage_daily_aggregates.py verify    --start 2026-11-01 --end 2026-11-30 [--sensor-id 3 --sensor-id 5]

Writes aggregates / job state (each needs --confirm-db <database name>):
    python manage_daily_aggregates.py backfill       --start 2026-11-01 --end 2026-11-30 [--sensor-id 3] --confirm-db NAME
    python manage_daily_aggregates.py init-watermark --confirm-db NAME     # one-off, after a verified backfill
    python manage_daily_aggregates.py run-incremental --confirm-db NAME    # one 5-minute tick, now
    python manage_daily_aggregates.py reconcile      --confirm-db NAME     # verify + repair the last 35 days, now

verify exits 1 if any aggregate differs from the raw readings; reconcile exits 1 if any
mismatch is still unresolved after repair. Raw readings are never changed. backfill never
touches the watermark. Commands run against DATABASE_URL from backend/.env, which is why
the writing ones refuse to start unless --confirm-db names that database.
"""
import argparse
import asyncio
import logging
import sys
from datetime import date

from sqlalchemy import text

from app.database import AsyncSessionLocal, engine
from app.services.daily_aggregation_service import AggregationError, DailyFootfallAggregator

WRITE_COMMANDS = {"backfill", "init-watermark", "run-incremental", "reconcile"}
RANGE_COMMANDS = {"backfill", "verify"}


async def status() -> int:
    async with AsyncSessionLocal() as session:
        rows = (await session.execute(text(
            "SELECT job_name, watermark, last_success_at, consecutive_failures, retry_after, last_error "
            "FROM aggregation_jobs ORDER BY job_name"
        ))).all()
    for job_name, watermark, last_success_at, failures, retry_after, last_error in rows:
        print(f"{job_name}\n  watermark:       {watermark}\n  last_success_at: {last_success_at}"
              f"\n  failures:        {failures} (next retry not before {retry_after})"
              f"\n  last_error:      {last_error}")
    return 0


async def main(args: argparse.Namespace) -> int:
    aggregator = DailyFootfallAggregator()
    try:
        if args.command in WRITE_COMMANDS and args.confirm_db != engine.url.database:
            print(f"Refusing: DATABASE_URL points at {engine.url.host}:{engine.url.port}/{engine.url.database}. "
                  f"Re-run with --confirm-db {engine.url.database} if that is intended.")
            return 2

        if args.command == "status":
            return await status()
        if args.command == "backfill":
            done = await aggregator.backfill(args.start, args.end, args.sensor_id)
            print(f"Rebuilt {done} sensor-days ({args.start} to {args.end}). Watermark unchanged.")
            return 0
        if args.command == "init-watermark":
            result = await aggregator.initialize_watermark()
            print("No readings; watermark left NULL." if result is None
                  else f"Watermark initialized at {result[0].isoformat()} ({result[1]} sensor-days caught up).")
            return 0
        if args.command == "run-incremental":
            done = await aggregator.run_incremental()
            print("Skipped: another run holds the lock." if done is None else f"Recomputed {done} sensor-days.")
            return 0
        if args.command == "reconcile":
            unresolved = await aggregator.run_reconciliation(force=True)
            if unresolved is None:
                print("Skipped: another run holds the lock.")
                return 0
            for problem in unresolved:
                print(problem)
            print(f"{len(unresolved)} unresolved mismatches (see logs for the ones repaired).")
            return 1 if unresolved else 0

        problems = await aggregator.verify(args.start, args.end, args.sensor_id)
        for problem in problems:
            print(problem)
        print(f"{len(problems)} mismatches ({args.start} to {args.end}).")
        return 1 if problems else 0
    except AggregationError as exc:
        print(f"Not run: {exc}")
        return 1
    finally:
        await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=sorted(WRITE_COMMANDS | RANGE_COMMANDS | {"status"}))
    parser.add_argument("--start", type=date.fromisoformat, help="backfill/verify: first Kuwait date, YYYY-MM-DD")
    parser.add_argument("--end", type=date.fromisoformat, help="backfill/verify: last Kuwait date (inclusive)")
    parser.add_argument("--sensor-id", type=int, action="append", help="backfill/verify: repeat for several sensors")
    parser.add_argument("--confirm-db", help="writing commands: the database name DATABASE_URL points at")
    parsed = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    if parsed.command in RANGE_COMMANDS:
        if not (parsed.start and parsed.end):
            parser.error(f"{parsed.command} needs --start and --end")
        if parsed.end < parsed.start:
            parser.error("--end must be on or after --start")
    sys.exit(asyncio.run(main(parsed)))
