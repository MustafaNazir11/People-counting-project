-- Migration: VS125 region (zone) readings.
-- Regions report current occupancy snapshots, not line in/out crossings,
-- so they live in their own table instead of sensor_line_readings.
CREATE TABLE IF NOT EXISTS sensor_region_readings (
    id                BIGSERIAL PRIMARY KEY,
    sensor_id         INTEGER NOT NULL REFERENCES sensors(id),
    region_id         INTEGER NOT NULL,
    region_name       VARCHAR(255) NOT NULL,
    region_uuid       VARCHAR(100) NOT NULL,
    current_total     INTEGER NOT NULL,
    current_male      INTEGER NOT NULL,
    current_female    INTEGER NOT NULL,
    age_dist          INTEGER[] NOT NULL DEFAULT '{0,0,0,0,0,0,0,0}',
    is_retransmission BOOLEAN NOT NULL DEFAULT false,
    recorded_at       TIMESTAMPTZ NOT NULL,
    received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_sensor_region_reading UNIQUE (sensor_id, region_uuid, recorded_at)
);
CREATE INDEX IF NOT EXISTS ix_region_sensor_recorded
    ON sensor_region_readings (sensor_id, recorded_at);
