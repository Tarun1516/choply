-- 0012_schema_drift_columns.sql — reconciles the physical schema with the Drizzle
-- definitions; every column below is declared in packages/db/src/schema but was
-- never created by any migration, so reads/writes through the API failed with
-- SQLSTATE 42703. All statements are idempotent; existing rows take defaults.
ALTER TABLE recipe_versions ADD COLUMN IF NOT EXISTS diff jsonb;
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS vault_key_epoch integer NOT NULL DEFAULT 1;
ALTER TABLE recipe_key_envelopes ADD COLUMN IF NOT EXISTS key_epoch integer NOT NULL DEFAULT 1;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS preview_blob text;
ALTER TABLE share_links ADD COLUMN IF NOT EXISTS preview_key_salt bytea;
