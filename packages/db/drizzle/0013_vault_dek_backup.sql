-- Opaque UMK-wrapped collection DEK. Never an unwrapped key.
-- Existing recovery backups remain valid; migration may initialize this once.
ALTER TABLE user_key_backups ADD COLUMN IF NOT EXISTS dek_wrapped_b64 text;
