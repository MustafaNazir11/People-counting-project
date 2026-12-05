-- Migration 0009: store the sensor serial number (the device's Basic-auth
-- username) on each credential row.
--
-- * Adds sensor_ingest_credentials.serial_number, backfilled from sensors.
-- * A composite FK (sensor_id, serial_number) -> sensors(id, serial_number)
--   guarantees it always equals its sensor's serial; ON UPDATE CASCADE keeps it
--   in sync if a serial is ever corrected.
-- * Adds no column to sensors (only a unique key on (id, serial_number), which
--   the FK needs). Does not touch readings or any other table.
-- Idempotent: safe to run twice.
--
-- Rollback (only if returning to code that inserts credentials without a serial):
--   ALTER TABLE sensor_ingest_credentials DROP CONSTRAINT IF EXISTS fk_sensor_ingest_credential_sensor_serial;
--   ALTER TABLE sensor_ingest_credentials DROP COLUMN IF EXISTS serial_number;
--   ALTER TABLE sensors DROP CONSTRAINT IF EXISTS uq_sensors_id_serial_number;

BEGIN;

ALTER TABLE sensor_ingest_credentials
    ADD COLUMN IF NOT EXISTS serial_number VARCHAR(100);

UPDATE sensor_ingest_credentials AS c
SET serial_number = s.serial_number
FROM sensors AS s
WHERE s.id = c.sensor_id
  AND c.serial_number IS DISTINCT FROM s.serial_number;

ALTER TABLE sensor_ingest_credentials
    ALTER COLUMN serial_number SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'uq_sensors_id_serial_number'
    ) THEN
        ALTER TABLE sensors
            ADD CONSTRAINT uq_sensors_id_serial_number UNIQUE (id, serial_number);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'fk_sensor_ingest_credential_sensor_serial'
    ) THEN
        ALTER TABLE sensor_ingest_credentials
            ADD CONSTRAINT fk_sensor_ingest_credential_sensor_serial
            FOREIGN KEY (sensor_id, serial_number)
            REFERENCES sensors (id, serial_number)
            ON UPDATE CASCADE ON DELETE CASCADE;
    END IF;
END
$$;

COMMIT;
