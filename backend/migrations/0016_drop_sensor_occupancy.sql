-- Live occupancy is now computed per line from today's sensor_line_readings
-- (GET /sensors/vs125/occupancy), so the per-sensor counter table is unused.
-- Apply only after the backend that no longer writes to it is deployed.
DROP TABLE IF EXISTS sensor_occupancy;
