-- Migration 0019: service provider contact per organization.
--
-- * organizations.service_provider_name / service_provider_email: the company that supplies and supports the
--   organization's sensors. Held once per organization, like the license term, not copied to every sensor.
-- * Existing organizations stay NULL ("not recorded"); set them in Platform Admin > organization > Overview.
-- * The app also applies this on startup; this file is for running it explicitly.
--   Idempotent: safe to run twice.
--
-- Rollback: ALTER TABLE organizations DROP COLUMN service_provider_name, DROP COLUMN service_provider_email;

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS service_provider_name VARCHAR(255),
    ADD COLUMN IF NOT EXISTS service_provider_email VARCHAR(255);
