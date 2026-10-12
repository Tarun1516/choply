-- Encrypted vault archive for client-only finalization (docs/10 §2.8, ADR-0014).
-- A single opaque blob holds the sealed full snapshot: current body, structured
-- ingredients + steps, and every historical version (each already re-wrapped
-- under the archive key inside the JSON before sealing). The server never sees
-- an unwrapped key — only the ciphertext and a per-recipe wrapped key envelope.
-- Inserted during finalization; present for every vault-encrypted personal recipe.
CREATE TABLE IF NOT EXISTS recipe_vault_archives (
  recipe_id uuid PRIMARY KEY REFERENCES recipes(id),
  archive_ciphertext text NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
