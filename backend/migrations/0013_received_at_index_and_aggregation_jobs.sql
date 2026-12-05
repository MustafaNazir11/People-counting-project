-- Records the received_at index already created by hand in production (same name, so
-- this is a no-op there). run_incremental() discovers changed sensor-days by received_at.
-- CONCURRENTLY avoids blocking webhook inserts, so run this file outside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_sensor_line_readings_received_at
    ON sensor_line_readings (received_at);

-- Job-state rows for the daily closing and reconciliation jobs (the code also creates
-- them on first run). No schema change: same aggregation_jobs columns.
INSERT INTO aggregation_jobs (job_name) VALUES
    ('daily_footfall_closing'),
    ('daily_footfall_reconcile')
ON CONFLICT DO NOTHING;
