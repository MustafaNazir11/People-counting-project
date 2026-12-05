-- Daily footfall aggregates (Asia/Kuwait days) built from sensor_line_readings by
-- app/services/daily_aggregation_service.py. These tables were created by hand first;
-- this file records that schema so test/new databases match. IF NOT EXISTS makes it a
-- no-op where they already exist.
CREATE TABLE IF NOT EXISTS daily_footfall_aggregates (
    sensor_id        INTEGER      NOT NULL REFERENCES sensors(id) ON DELETE RESTRICT,
    line_uuid        VARCHAR(100) NOT NULL,
    local_date       DATE         NOT NULL,
    line_id          INTEGER      NOT NULL,
    line_name        VARCHAR(255) NOT NULL,
    entries          INTEGER      NOT NULL DEFAULT 0,
    male_entries     INTEGER      NOT NULL DEFAULT 0,
    female_unclassified_entries INTEGER GENERATED ALWAYS AS (entries - male_entries) STORED,
    group_entries    INTEGER      NOT NULL DEFAULT 0,
    children_entries INTEGER      NOT NULL DEFAULT 0,
    exits            INTEGER      NOT NULL DEFAULT 0,
    male_exits       INTEGER      NOT NULL DEFAULT 0,
    readings         INTEGER      NOT NULL DEFAULT 0,
    age_entries      INTEGER[]    NOT NULL DEFAULT ARRAY[0, 0, 0, 0, 0, 0, 0, 0],
    entries_by_hour  INTEGER[]    NOT NULL DEFAULT array_fill(0, ARRAY[24]),
    exits_by_hour    INTEGER[]    NOT NULL DEFAULT array_fill(0, ARRAY[24]),
    readings_by_hour INTEGER[]    NOT NULL DEFAULT array_fill(0, ARRAY[24]),
    last_recorded_at TIMESTAMPTZ,
    aggregated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT pk_daily_footfall_aggregates PRIMARY KEY (sensor_id, line_uuid, local_date),
    CHECK (entries >= 0 AND male_entries >= 0 AND group_entries >= 0 AND children_entries >= 0
           AND exits >= 0 AND male_exits >= 0 AND readings >= 0),
    CHECK (cardinality(age_entries) = 8 AND 0 <= ALL (age_entries)),
    CHECK (cardinality(entries_by_hour) = 24 AND 0 <= ALL (entries_by_hour)),
    CHECK (cardinality(exits_by_hour) = 24 AND 0 <= ALL (exits_by_hour)),
    CHECK (cardinality(readings_by_hour) = 24 AND 0 <= ALL (readings_by_hour))
);

CREATE TABLE IF NOT EXISTS aggregation_jobs (
    job_name        VARCHAR(100) PRIMARY KEY,
    watermark       TIMESTAMPTZ,
    last_success_at TIMESTAMPTZ,
    last_error      TEXT
);

INSERT INTO aggregation_jobs (job_name) VALUES ('daily_footfall_5min') ON CONFLICT DO NOTHING;
