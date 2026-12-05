-- Lets the daily aggregation read one sensor-day by range instead of scanning the sensor's
-- whole history: recompute/verify filter on
--   sensor_id = X AND COALESCE(period_start_at, recorded_at) >= day_start AND < day_end
-- The expression must stay byte-for-byte the same as _EVENT_AT in
-- app/services/daily_aggregation_service.py, or the planner will not match it.
-- CONCURRENTLY avoids blocking webhook inserts, so run this file outside a transaction.
-- Existing indexes are kept (other queries use them).
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_sensor_line_readings_sensor_event_at
    ON sensor_line_readings (sensor_id, (COALESCE(period_start_at, recorded_at)));
