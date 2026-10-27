-- 0029_profile_vault_enabled_at.sql — schema-drift reconciliation (0012 pattern):
-- profiles.vault_enabled_at is declared in packages/db/src/schema/users.ts
-- (changes.md §9.2 — timestamps the first vault enablement so the day 1/3/7
-- recovery-phrase nag can trigger) but was never created by any migration, so
-- every write through /me/vault/enable failed with SQLSTATE 42703.
-- Idempotent; existing rows stay NULL (= never enabled or pre-migration).
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS vault_enabled_at timestamptz;
