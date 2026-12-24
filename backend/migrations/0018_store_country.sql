-- Migration 0018: Country -> Store -> User hierarchy.
--
-- * stores.country_code: ISO 3166-1 alpha-2 code (KW, IN, ...). Users get their countries
--   through user_store_access, so no country is stored on users and there is no countries table.
-- * Existing stores are backfilled with 'KW' (all stores at the time of this migration are in
--   Kuwait) BEFORE NOT NULL is enforced; correct them in Platform Admin > Stores > Edit store.
-- * ix_user_store_access_store_id: the primary key (user_id, store_id) cannot serve
--   "users of a store" lookups.
-- * The app applies the same statements on startup (STORE_COUNTRY_MIGRATION in app/main.py,
--   kept identical by tests/test_store_hierarchy.py); this file is for running them explicitly.
--   Idempotent: safe to run twice. No existing user or store access row is modified.
--
-- Rollback: DROP INDEX IF EXISTS ix_user_store_access_store_id;
--           DROP INDEX IF EXISTS ix_stores_org_country;
--           ALTER TABLE stores DROP COLUMN IF EXISTS country_code;  -- also drops ck_stores_country_code

BEGIN;

ALTER TABLE stores ADD COLUMN IF NOT EXISTS country_code CHAR(2);

UPDATE stores SET country_code = 'KW' WHERE country_code IS NULL;

ALTER TABLE stores ALTER COLUMN country_code SET NOT NULL;

DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'stores'::regclass AND conname = 'ck_stores_country_code') THEN ALTER TABLE stores ADD CONSTRAINT ck_stores_country_code CHECK (country_code ~ '^[A-Z]{2}$'); END IF; END $$;

CREATE INDEX IF NOT EXISTS ix_stores_org_country ON stores (organization_id, country_code);

CREATE INDEX IF NOT EXISTS ix_user_store_access_store_id ON user_store_access (store_id);

COMMIT;
