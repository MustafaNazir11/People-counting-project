-- Migration 0017: user profile page + org admin activity logs.
--
-- * organizations.license_start_date / license_end_date: license term shown on the profile.
-- * users.designation: job title shown on the profile.
-- * activity_logs: logins, comparisons, report generation/exports/emails per organization.
-- * The app also applies these on startup; this file is for running them explicitly.
--   Idempotent: safe to run twice.
--
-- Rollback: DROP TABLE IF EXISTS activity_logs;
--           ALTER TABLE organizations DROP COLUMN license_start_date, DROP COLUMN license_end_date;
--           ALTER TABLE users DROP COLUMN designation;

BEGIN;

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS license_start_date DATE,
    ADD COLUMN IF NOT EXISTS license_end_date DATE;

ALTER TABLE users ADD COLUMN IF NOT EXISTS designation VARCHAR(120);

CREATE TABLE IF NOT EXISTS activity_logs (
    id              BIGSERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    user_id         INTEGER REFERENCES users (id) ON DELETE SET NULL,
    action          VARCHAR(50) NOT NULL,
    details         JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_activity_logs_org_created ON activity_logs (organization_id, created_at);

COMMIT;
