# ADR-0014: client-only vault migration remains incomplete

**Status: implementation gap; no security exception accepted.** The prior agent-authored "Accepted / implemented" revision overstated verification and is retracted.

## Required behavior

Security spec §2.8 requires resumable client encryption and transactional finalization. The server must never receive an unwrapped DEK or RCK. Migration must preserve historical versions and structured contents in encrypted form before removing plaintext; it must reject stale uploads rather than overwrite concurrent edits.

## Current implementation

- The raw-key bulk migration worker and duplicate raw-key workspace-rotation task were removed. The remaining job in `apps/workers/trigger/vaultMigration.job.ts` audits plaintext drift.
- `POST /me/vault/migrate` rejects raw key fields, persists a UMK-wrapped DEK on an existing backup (migration 0013), refuses conflicting envelopes, and returns a work list. Authenticated key responses expose the opaque envelope.
- `POST /recipes/:id/finalize-encryption` now fails closed with 409 after ownership/plan validation. The interim implementation erased version bodies without preserving encrypted history, and its still-unsealed predicate did not protect against concurrent plaintext edits. That destructive implementation was removed, not approved.
- The client loop and DEK resolver are partial. The resolver fetches the authenticated account's stored envelope first and reuses its exact bytes; failed fetches propagate. Keys are stored account-scoped (`choply.vault.<accountId>.umk`, resolved via `GET /me`) and the legacy `globalThis`/`choply.vault.umk` handoffs are removed. Recovery-phrase unlock across devices is implemented and verified against real PostgreSQL (see below); its visual device flow is not yet exercised.
- Exact retries of already committed ciphertext, title ciphertext and matching wrapped RCK/DEK return 200 without writes. A changed upload or incomplete new finalization returns 409. This read-only retry behavior is tested against real PostgreSQL; it does not implement new migrations.

- Fresh-device phrase restore is now verified end-to-end against real PostgreSQL and real client crypto: wrong phrase 403, verified proof returns hex-decoded backup blobs, recovered UMK unwraps the persisted DEK envelope unchanged. The recovery-check route previously returned raw bytea Buffer JSON (the client crashed); both route and `restoreFromPhrase` were fixed to the documented hex wire format. `GET /me/keys` returns the hex salt + wrapped blobs so a fresh device can compute its proof; `restoreVault` persists the recovered UMK account-scoped and reuses the stored DEK envelope; a recovery screen (`app/(auth)/vault-recover.tsx`) plus a Settings "Recover with phrase" button are wired and typechecked. The screen's visual flow and cross-device resume are not yet exercised on a device.
- Read-only `GET /recipes/:id/migration-snapshot` now exports the complete recipe row, ingredients, steps and all historical body/diff/summary rows in one SQL statement. It is personal-owner/plan-gated and not cacheable. Real PostgreSQL plus client crypto verifies preservation of structured fields and multiple distinct versions. It does not include media file bytes, implement archive persistence, or issue an atomic concurrency token; the mobile loop still uses the ordinary detail endpoint.
- A round-2 draft finalizer was removed before acceptance: separate historical RCK envelopes were discarded, diffs were erased, and a pre-write timestamp comparison was not atomic. Unsupported draft upload fields are now rejected by the strict schema. This safety regression is not successful-finalization evidence.

## Evidence and limits

Real PostgreSQL + actual API routes + actual mobile crypto reproduce persisted-DEK recovery after simulated device-DEK loss, and (round 3) fresh-device phrase restore end-to-end (wrong phrase 403; verified proof returns hex backup blobs; recovered UMK unwraps the persisted DEK). The safety regression requires incomplete finalization to return 409 and preserve the body, ingredients, steps and distinct historical version. Mock tests alone did not detect the earlier data-loss bug.

## Migration ordering reconciliation (round 4)

`packages/db/drizzle/meta/_journal.json` previously tracked only 6 of the 14 migrations (0000, 0001, then 0010–0013), silently dropping 0002–0009 (`enterprise_m6`, `cook_together_messages`, `user_blocks`, `minutes_budget`, `audit_log_partitions`, `neon_rls_session_var`, `profiles_clerk_id`, `verified_identity_provisioning`) from `drizzle-kit migrate` — a fresh deploy would skip those tables/columns yet still run 0010+ that depend on them. The journal now lists all 14 in file order with contiguous indexes and ascending timestamps; integrity verified and the SQL order matches the integration suite's 14-file runner (which passes 376/376). Extensions (`pgcrypto`, `pg_trgm`, `vector`, `citext`, `uuid-ossp`) and hardening.sql remain out-of-band environment setup exactly as before (Neon/Supabase pre-enable them; local-stack mirrors it), and 0009's `GRANT EXECUTE ... TO <trusted API role>` remains a per-environment deployment step documented in the migration header — not something the journal encodes, since the role name is env-specific.

## Full-archive finalization implemented (rounds 5-24)

The previously guarded finalization is now implemented with a complete, atomic, whole-snapshot archive contract and verified end-to-end on real PostgreSQL:

- `GET /recipes/:id/migration-snapshot` now returns a deterministic `token` = SHA-256 over the canonical content (recipe + ingredients + steps + versions), so a client can prove its archive was sealed against a specific plaintext state; any edit changes it.
- New `POST /recipes/:id/finalize-archive` - a strict schema accepts only the opaque `archiveCiphertextB64`, `wrappedArchiveKeyB64`, `dekWrappedB64`, and `token` (raw key material rejected 400). Inside `db.transaction`: (1) a conditional `UPDATE ... WHERE vault_encrypted = false` flips the flag atomically; (2) the encrypted archive is durably written to `recipe_vault_archives` and the wrapped archive key to `recipe_key_envelopes`; (3) plaintext (body, ingredient names, step text, version bodies/diffs) is wiped only after - all one transaction. A stale token -> 409 with no data loss; a retry of an identical committed archive -> 200 read-only (no writes).
- The standard read path (`materializeRecipe`) serves a finalized recipe as `vaultEncrypted: true`, `bodyCiphertextB64` (the archive) and `wrappedRckB64` (the envelope), which the device decrypts on-device with only its DEK - the server never holds an unwrapped key.
- Migration `0014_vault_archives.sql` adds `recipe_vault_archives` (owner-scoped RLS enforced). The Drizzle journal now tracks 15 migrations; the RLS coverage and penetration suites pass with the new table.
- Mobile `runVaultMigration` now fetches `/migration-snapshot` (token) and commits via `/finalize-archive`, sealing the whole snapshot rather than a bare body.

Verification: real-Postgres integration tests cover full finalization (archive durable + plaintext wiped + read-path decryption round-trip + idempotent retry), stale-snapshot 409 with no data loss, and raw-key 400 rejection. Workspace: API 379/379, mobile 51/51, shared 126/126, db 47/47, workers 151/151, ai 15/15; typecheck clean.

Still required: rollback-of-partial-write tests; ciphertext (authenticated-decryption) validation on the server read path for tamper detection; workspace-recipe archive handling; authenticated device/browser E2E; final on-device recovery visual flow on a real emulator. No overall completion claim is warranted until those and the device/browser tests are run.
