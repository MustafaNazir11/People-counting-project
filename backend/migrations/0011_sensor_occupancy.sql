-- Live occupancy per sensor, persisted across days. Updated atomically on
-- ingestion by (in - out) of newly inserted line readings only, so duplicate
-- reports never change it. Starts at 0: history is not replayed into it.
CREATE TABLE IF NOT EXISTS sensor_occupancy (
    sensor_id  INTEGER PRIMARY KEY REFERENCES sensors(id) ON DELETE CASCADE,
    occupancy  INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_sensor_occupancy_non_negative CHECK (occupancy >= 0)
);
