-- Migration 0010: saved report events (named date ranges such as festivals),
-- one list per organization, managed from the Reports page.
--
-- * New table only; touches no existing table or data.
-- * The app also creates it on startup (Base.metadata.create_all); this file is
--   for running the change explicitly. Idempotent: safe to run twice.
--
-- Rollback: DROP TABLE IF EXISTS report_events;

BEGIN;

CREATE TABLE IF NOT EXISTS report_events (
    id              SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    name            VARCHAR(120) NOT NULL,
    start_date      DATE NOT NULL,
    end_date        DATE NOT NULL,
    created_by      INTEGER REFERENCES users (id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_report_event_org_name UNIQUE (organization_id, name),
    CONSTRAINT ck_report_event_dates CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS ix_report_events_organization_id ON report_events (organization_id);

COMMIT;
