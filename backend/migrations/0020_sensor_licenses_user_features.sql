-- Migration 0020: licenses per sensor, renewal requests, and page access per user.
--
-- * sensors.license_start_date / license_end_date: the sensor's license term. NULL = not set.
--   Outside its term a sensor's data is refused. A sensor that was already enabled without a term keeps
--   counting, so this migration does not stop any existing sensor; enabling one needs a valid license.
-- * license_requests: an org admin asks for a sensor's license to be renewed; the platform admin approves it by
--   setting the new term, or declines it. At most one pending request per sensor.
-- * users.disabled_features: pages the org admin switched off for a store user. Empty = every page, as before.
-- * The app also applies this on startup; this file is for running it explicitly.
--   Idempotent: safe to run twice.
--
-- Rollback: DROP TABLE IF EXISTS license_requests;
--           ALTER TABLE sensors DROP COLUMN license_start_date, DROP COLUMN license_end_date;
--           ALTER TABLE users DROP COLUMN disabled_features;

BEGIN;

ALTER TABLE sensors
    ADD COLUMN IF NOT EXISTS license_start_date DATE,
    ADD COLUMN IF NOT EXISTS license_end_date DATE;

ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_features VARCHAR(30)[] NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS license_requests (
    id           SERIAL PRIMARY KEY,
    sensor_id    INTEGER NOT NULL REFERENCES sensors (id) ON DELETE CASCADE,
    requested_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at  TIMESTAMPTZ,
    CONSTRAINT ck_license_request_status CHECK (status IN ('pending', 'approved', 'declined'))
);

CREATE INDEX IF NOT EXISTS ix_license_requests_sensor ON license_requests (sensor_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_license_request_pending ON license_requests (sensor_id) WHERE status = 'pending';

COMMIT;
