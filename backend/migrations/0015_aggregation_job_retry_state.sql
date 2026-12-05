-- Persistent retry backoff for the daily aggregation jobs (job state only, the aggregate
-- table is unchanged). A failed run increments consecutive_failures and sets retry_after;
-- closing/reconciliation are not attempted again before retry_after. A successful run
-- resets both. Additive and instant (constant default), safe on a live database.
ALTER TABLE aggregation_jobs
    ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS retry_after TIMESTAMPTZ;
