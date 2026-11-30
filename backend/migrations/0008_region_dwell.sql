-- Migration: add dwell-time columns and report_type to sensor_region_readings.
-- report_type is 'periodic' (region_data, per-minute, with dwell stats)
-- or 'trigger' (region_trigger_data, occupancy change event, no dwell stats).
ALTER TABLE sensor_region_readings
    ADD COLUMN IF NOT EXISTS report_type        VARCHAR(20) NOT NULL DEFAULT 'periodic',
    ADD COLUMN IF NOT EXISTS period_start_at    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS dwell_count        INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS dwell_count_male   INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS dwell_count_female INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS avg_dwell_s        INTEGER,
    ADD COLUMN IF NOT EXISTS max_dwell_s        INTEGER,
    ADD COLUMN IF NOT EXISTS min_dwell_s        INTEGER,
    ADD COLUMN IF NOT EXISTS dwell_age_count    INTEGER[],
    ADD COLUMN IF NOT EXISTS dwell_age_avg_s    INTEGER[];

ALTER TABLE sensor_region_readings DROP CONSTRAINT IF EXISTS uq_sensor_region_reading;
ALTER TABLE sensor_region_readings ADD CONSTRAINT uq_sensor_region_reading
    UNIQUE (sensor_id, region_uuid, report_type, recorded_at);
