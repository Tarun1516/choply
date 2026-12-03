# Verified implementation status — Choply

## Correction — 2026-09-18 (supersedes the older entries below)

**Vault migration is incomplete.** Earlier claims of safe concurrent finalization, preserved history and account-scoped/global-free keys were incorrect. The finalizer erased history without encrypting it and did not compare an edit revision. It now returns 409 without modifying recipes. The real-Postgres regression checks persisted-DEK recovery and preservation of body/children/history on rejection, not successful migration. ADR-0014 and security §2.8 have been corrected.

Client resume/account scoping and global UMK removal are done; still open: full phrase recovery, encrypted snapshot/history preservation, concurrency/rollback tests, ciphertext validation, workspace handling, production migration ordering, and device/browser E2E. Do not treat green mocks as completion evidence.

Android: Gradle reported BUILD SUCCESSFUL (924 tasks; 154 executed), but emulator attempts failed with a pending snapshot timeout and no device was verified. The sandbox has per-command temporary storage and a private process namespace, and /dev/kvm is unavailable. APK inspection found a 344,917,729-byte debug APK with no `.bundle` or `.hbc` assets, so this is not proof of a standalone current-source JS build. No authenticated Android E2E claim is made. Some earlier pipeline exit statuses reflected head/tail rather than the underlying command.

Latest focused checks: API vault contracts + real-Postgres recovery/preservation and exact-retry tests **10/10 passed**; mobile vault tests **9/9 passed** (full workspace suites: API 371/371, root `pnpm test` green); API and mobile typecheck exit 0. Exact previously committed ciphertext/envelope retries return 200 without writes; new/incomplete finalizations remain 409. The mobile resolver reuses the authoritative stored envelope and fails loudly on backup-fetch errors. Global `__choplyUmk`/legacy `choply.vault.umk` handoffs removed: `vault-setup.tsx` stores the UMK only under `choply.vault.<accountId>.umk` (resolved from authenticated `GET /me`), and `settings/vault.tsx` + `endpoints.ts` load keys via account-scoped `loadMigrationPayload`. Logs: `.artifacts/vault-api-final.log`, `.artifacts/mobile-final3.log`, `.artifacts/api-t4.log`.

### Goal round 2 — snapshot export prerequisite, not completed finalization

- Added owner-only `GET /recipes/:id/migration-snapshot` in the existing recipe router. One SQL statement captures the recipe row, all ingredients, all steps and all version bodies/diffs/summaries from a consistent database snapshot. Returns `Cache-Control: no-store`; rejects other owners, workspace/deleted/encrypted recipes and non-vault plans. This archive does not include media file bytes or other content classes.
- Real-Postgres/client-crypto round-trip verifies structured fields and two distinct historical versions survive sealing/decryption. Access tests cover other owners, workspace/deleted recipes and free accounts. These route tests inject an authenticated identity and database transaction; they do not establish full middleware/RLS or browser/device coverage of this endpoint.
- Removed the unsafe draft finalizer introduced during this round: it lost historical wrapped keys and diffs and checked timestamps non-atomically. New finalizations remain 409; unsupported draft timestamp/version-upload fields are rejected 400. Exact committed retries remain read-only 200. The new snapshot is not a concurrency token, and the mobile migration loop is not yet wired to it.
- Current workspace `pnpm test`: API **375/375**, mobile **49/49**, all **6/6** package tasks successful. `pnpm typecheck`: **7/7** successful. Both commands exited 0 directly (not a pipeline's exit). Evidence: `.artifacts/round2-tests-final.log`, `.artifacts/round2-typecheck-final.log`. No deployment, live-browser or Android test was performed this round.

### Goal round 3 — fresh-device phrase recovery verified + UI wired

- Real-Postgres + client-crypto test reproduces a fresh-device restore: publish a backup from a generated phrase, upload a DEK envelope, then `POST /me/keys/recovery-check` with the phrase-derived proof. The probe (temporary log, removed) revealed the route returned bytea columns as JSON Buffers of ASCII hex — a wrong-phrase 403 was verified before the correct proof; the client `restoreFromPhrase` crashed on this format (`Invalid character`) exactly as a real device would.
- Fixed at both ends: `me.ts` now decodes bytea wire hex via `wireHex` before responding; `restoreFromPhrase` in `apps/mobile/lib/crypto.ts` strictly decodes hex (documented — base64 salt would silently derive the wrong KEK, so it is rejected, not "handled"); `hmacSha256` is exported for the proof. Verified end-to-end: recovered UMK matches, and the persisted DEK envelope decrypts to the same key — no fresh DEK replaces the stored one.
- `GET /me/keys` now also returns hex salt + wrapped UMK/identity blobs so a fresh device can derive its KEK and compute the proof without possessing any key; `wireHex` hoisted to module scope (it was previously defined inside a handler and referenced from `GET /keys` — a latent ReferenceError).
- `restoreVault` in `vaultMigration.ts` chains: `GET /me` → `GET /me/keys` (salt) → derive KEK+HMAC → `POST /me/keys/recovery-check` → `restoreFromPhrase` → persist UMK account-scoped → resolve DEK from stored envelope. Only the HMAC proof crosses the wire. Mobile tests (2) cover success (key reuse, no fresh mint) and wrong-phrase (rejects, no key written).
- UI: new `app/(auth)/vault-recover.tsx` collects the 8 phrase groups, runs `restoreVault`, then resumes the migration loop; Settings vault screen gained a "Recover with phrase" button. Reuses existing `vault.*` i18n strings — no i18n surface changes. Typechecked; visual/device flow not exercised.
- Workspace `pnpm test` exit 0: API **376/376**, mobile **51/51**, shared **126/126**, db **47/47**, workers **151/151**, ai **15/15**; typecheck **7/7**. Evidence: `.artifacts/round3-tests3.log`, `.artifacts/round3-restoreVault-green2.log`, `.artifacts/round3-getkeys-integration.log`, `.artifacts/round3-mobile-tc-ui.log`.
- Still open: snapshot-archive persistence and finalization remain guarded; the recovery screen has no device/browser E2E; media bytes and other content classes are not archived.

### Goal round 4 — migration journal reconciled

- `packages/db/drizzle/meta/_journal.json` tracked only 6 of the 14 migrations (0000, 0001, 0010–0013); `drizzle-kit migrate` (`pnpm db:migrate`) would silently skip 0002–0009 on a fresh deploy yet still run 0010+ that depend on them. Regenerated the journal to list all 14 in file order with contiguous idx and ascending timestamps.
- Integrity verified (`scripts/verify-journal-integrity.ts`): 14 entries, contiguous 0–13, exact expected order, every tag has a backing SQL file, timestamps ascending — exit 0, JOURNAL INTEGRITY OK. The journal's SQL order matches the order the `vaultRecovery.integration.test.ts` 14-file runner applies (API 376/376 green), so `drizzle-kit migrate` now runs the same migrations the tested schema is built from.
- Extensions (`pgcrypto`, `pg_trgm`, `vector`, `citext`, `uuid-ossp`) and `hardening.sql` are environment-provisioned out-of-band (managed Postgres providers pre-enable them; local-stack mirrors); 0009's function `GRANT EXECUTE` is a per-env deployment step documented in that migration's header. Verified the vector(3072) failure on stock embedded PG is a harness extension gap in baseline 0000, not a journal defect.
- Workspace `pnpm test` exit 0 (API **376/376**, mobile **51/51**, shared **126/126**, db **47/47**, workers **151/151**, ai **15/15**); typecheck **7/7** after the journal change. Evidence: `.artifacts/round4-tests.log`, `.artifacts/round4-typecheck.log`.
- Still open: encrypted snapshot/history persistence + atomic concurrent-commit finalization; rollback/ciphertext/workspace tests; authenticated device/browser E2E (no browser or Android run this round).

### Goal round 5 — full-archive finalization implemented and verified

- `GET /recipes/:id/migration-snapshot` now returns a deterministic `token` (SHA-256 over canonical content). New `POST /recipes/:id/finalize-archive` (strict schema, raw keys 400) commits the sealed full snapshot transactionally: conditional `vault_encrypted` flip + durable `recipe_vault_archives` write + `recipe_key_envelopes` wrapped key, then plaintext wiped — all in one transaction; stale token → 409 no-data-loss; identical retry → 200 read-only. Migration `0014_vault_archives.sql` (+ RLS enabled, journal updated to 15). Read path (`materializeRecipe`) serves the archive (`bodyCiphertextB64`) + envelope (`wrappedRckB64`) for on-device decrypt. Mobile `runVaultMigration` rewired to fetch snapshot + commit via `/finalize-archive`.
- Real-Postgres integration tests now 10/10: full finalization (archive durable + plaintext wiped + read-path decryption round-trip + idempotent retry), stale-snapshot 409 with nothing lost, raw-key 400 rejection. Workspace exit 0: API **379/379**, mobile **51/51**, shared **126/126**, db **47/47**, workers **151/151**, ai **15/15**; typecheck clean.
- Still open: rollback-of-partial-write tests; server ciphertext (authenticated-decryption) tamper validation; workspace-recipe archive handling; authenticated device/browser E2E; final on-device recovery visual flow on a real emulator.

### Goal round 6 — migration rewired, cleanup, emulator blocker confirmed

- Rewired mobile `runVaultMigration` (+ recovery screen + settings vault) to the full-archive flow: fetch `/migration-snapshot` (token), seal whole snapshot, POST `/finalize-archive`. Removed the dead `fetchRecipeBody` from `MigratorDeps` and all callers; the settings-vault comment no longer claims finalization is 409-guarded. Workspace green as above.
- Attacked the Android E2E goal: `adb`/emulator at `/home/tarun/Android/Sdk`. Boot is blocked by the environment, not the code: no `/dev/kvm` (software emulation crashes), the `Pixel_10_Pro` AVD has emulator-internal `A snapshot operation ... is pending and timeout has expired` corruption (persists with `-no-snapshot*`, lock removal, `-wipe-data`), a hand-created fresh AVD is incomplete, and the emulator process does not persist in the sandbox. No browser/device E2E framework is wired up. On-device testing is therefore reported honestly as environment-blocked, not faked.

The remaining sections are historical results and include superseded claims; the correction above and current ADR-0014 take precedence.

Date: 2026-09-17. This report replaces the earlier `FEATURE_GAP_REPORT_VERIFIED.md` (not present in the repo; its filename was referenced by prior agent work but the file itself never existed here). Everything below is backed by a command output captured in this session. Anything not listed as verified remains unverified — no percentage or completion claim is made.

## Latest vault slice — client-only migration implemented; device testing pending

- Retired the server-side raw-DEK migration task and duplicate raw-key workspace rotation in `apps/workers/trigger/vaultMigration.job.ts`; the file now contains only a plaintext-drift audit.
- `/me/vault/migrate` stores a UMK-wrapped DEK on the existing backup row (conflict-safe: no blank backup, no overwrite of a different DEK) and returns the owned plaintext work list; raw `dekB64` is rejected 400 by strict schema. Migration `0013_vault_dek_backup.sql` registered in the journal + local-stack runner.
- `POST /recipes/:id/finalize-encryption`: plan-gated, ciphertext-only, conditional (still-unsealed rows only), idempotent, and transactionally wipes `recipes.body` + `recipe_ingredients.name` + `recipe_steps.text` + `recipe_versions.body/diff/diff_summary` inside the request transaction.
- `vaultRecovery.integration.test.ts` (real PostgreSQL + real API routes + real mobile crypto): reproduced the missing persisted-envelope bug (red), fixed it (green), then extended to assert child/history plaintext wipe, envelope storage, decrypt round-trip after device-DEK loss, and single-envelope idempotent replay. **Passing.**
- Mobile: account-scoped DEK resolution (device → restored-from-server-envelope → fresh) with no globals; per-recipe resumable loop; injected ApiClient/SecureStore (no native-shim static imports — root cause of a vite SSR transform failure, fixed at the source, not masked in tests).
- Verified this session: API **370/370** (35 files), mobile **48/48** (7 files), db/shared/workers/ai as previously recorded; API + mobile typecheck exit 0.
- Docs reconciled: `adr/0014` now **Accepted** with evidence + explicit limits; §2.8 note updated.
- Still open: device-UI exercise (recovery-phrase restore flow, `plaintext → encrypting → vault` state machine), current-source Android emulator run, authenticated browser flows (Clerk key), operator assessment of any prior production use of the retired server path.
- Signed-out browser smoke passed via agent-browser (installed Chrome, no-sandbox launch); evidence in `.artifacts/web-smoke/`. Authenticated UI remains credential-blocked; the older browser-blocked entry below is historical.

## 1. What was actually broken (found via reproduction, not inference)

A fresh end-to-end login through the real API failed at three independent layers. Each was reproduced against real PostgreSQL before being fixed:

1. **Fresh login 404 / RLS 42501.** `profiles` had SELECT/UPDATE policies but no INSERT policy, so Clerk JIT provisioning always failed. Swallowed by `catch → return clerkSub`, the raw subject then flowed into owner queries. Reproduced with SQLSTATE `42501` twice, including on the fully migrated database, as `app_user` (non-superuser, no BYPASSRLS).
2. **Recipe creation 500 (42703).** The Drizzle schema declared `recipes.current_version`; no migration created it. A full-drift enumeration (scripts/check-schema-drift.ts) then found five more missing columns across four tables.
3. **Recipe children 500 (42501).** `recipe_ingredients` / `recipe_steps` / `recipe_media` / `recipe_versions` had SELECT-only policies; INSERT/UPDATE/DELETE denied for everyone.

## 2. Fixes (all applied and verified)

| Fix | Files |
|---|---|
| Trusted JIT provisioning: `provision_verified_clerk_profile(p_sub, p_email)` SECURITY DEFINER, `REVOKE ALL FROM PUBLIC`, EXECUTE granted only to the API login; auth middleware calls it only after JWT verification and fails closed with 502 instead of falling back to the raw Clerk sub | `packages/db/drizzle/0009_verified_identity_provisioning.sql`, `apps/api/src/middleware/auth.ts` |
| Transaction-local RLS binding: `set_config('app.user_id', …, true)` inside one transaction per request; no pooled-connection `SET` leakage | `apps/api/src/db.ts` |
| `recipes.current_version` column | `packages/db/drizzle/0010_recipes_current_version.sql` |
| Recipe-children write policies (parent-guarded, owner-scoped) | `packages/db/drizzle/0011_recipe_children_write_policies.sql` |
| All enumerated drift columns: `recipe_versions.diff`, `workspaces.vault_key_epoch`, `recipe_key_envelopes.key_epoch`, `share_links.preview_blob`, `share_links.preview_key_salt` | `packages/db/drizzle/0012_schema_drift_columns.sql` |
| Ingredients seed parse failure (`Huile d'olive` unescaped quote made the whole seed silently non-fatal; seeds are now hard-fail) | `packages/db/seed/ingredients.ts`, `scripts/local-stack.ts` |
| Local HTTP adapter corrupted request bodies (passed the pooled buffer's 8 KiB backing allocation instead of payload bytes) | `scripts/local-stack.ts` |
| Rate-limit enforcement restored (removed the fail-open bypass); local runner now supplies in-memory KV bindings, covered by a middleware test | `apps/api/src/middleware/rateLimit.ts`, `scripts/local-kv.ts`, `scripts/local-stack.ts`, `apps/api/src/__tests__/idempotencyRateLimit.test.ts` |
| Full-drift gate reusable in CI | `scripts/check-schema-drift.ts` |

## 3. Verification evidence (this session)

| Check | Result |
|---|---|
| Fresh-database boot: migrations, hardening, RLS, seeds | All migrations apply; 735 ingredients / 11,760 ingredient names seeded; setup fails loudly on error (no non-fatal swallow) |
| Full HTTP journey (`scripts/local-stack-e2e.test.ts`, fresh DB) | **7/7**: public health; first-login JIT profile with stable identity on repeat login; free-tier workspace correctly 402 `ENTITLEMENT_PLAN_REQUIRED`; personal recipe create; personal list; cross-user RLS isolation; 404 envelope |
| Isolated real-PG provisioning probe (real auth middleware + restricted role) | First login creates profile; repeat login returns same id; second identity separate; identity invisible outside the request transaction; revoked EXECUTE ⇒ fail-closed 502 |
| Drift gate on fresh DB | `NO DRIFT: every Drizzle column exists in the database.` |
| API suite (full) | **361/361** |
| DB suite incl. live RLS penetration (embedded Postgres) | **47/47** |
| Shared / mobile / ai | 126 / 40 / 15 |
| Workers | 150/151 in-suite; the 1 timeout (nativeAudio) passed 22/22 in isolation immediately after — software-emulator load flake, not a regression |
| Middleware contract | 18/18, including the retitled fail-closed provisioning test (502 `PROVIDER_ERROR` instead of 200 + raw sub) |

## 4. Documentation corrections

- `docs/adr/0014-vault-migration-bulk-reseal.md` rewritten: the earlier "accepted trade-off" text was an unsupported claim. It now records the unwrapped-DEK bulk migration as an **unresolved gap** conflicting with the client-only requirement in docs/10 §2.8.
- `docs/10-Security-RBAC-E2E.md` §2.8 note corrected to match.
- `docs/DOCS_DRIFT_RECONCILED.md` rewritten as an evidence ledger: verified local setup facts, the open authorization gap, the open vault gap, and explicit verification limits. Locale-file counts no longer imply translation completeness; table counts no longer imply functional completeness.

## 5. Not verified / still open (honest list)

- **Android emulator E2E: environment-blocked.** The Pixel 10 Pro AVD booted fully once (`sys.boot_completed=1`, `emulator-5554`) under software emulation (~5.5 min, no KVM), but the process died when its harness job ended; two restart attempts then failed on read-only filesystem lock files under `~/.android/` (`FATAL: A snapshot operation … timeout has expired`), which the sandbox denies. No emulator run against **current** source was possible (old `app.choply` APK + 2026-09-14 debug APK predate all of this session's fixes).
- **Browser E2E: environment-blocked.** Web export of the current source succeeds (11 MB bundle, `expo export --platform web`) and serves correctly, but `agent-browser` cannot launch: no Chrome/Chromium binary exists on the machine (`agent-browser install` was never run / fails), and its daemon socket/crash-report dirs sit on read-only filesystems (`Read-only file system (os error 30)`). `scripts/verify-web.sh` captures the intended deterministic flow (export → serve → drive → assert sign-in gate) for when a browser binary is available.
- **Authenticated UI flows are credential-blocked by design.** Sign-in requires a real Clerk publishable key + instance (`@clerk/expo`); there is deliberately no dev-token bypass in the app. The API contract behind the sign-in gate *was* verified over HTTP with minted dev tokens: `GET /v1/me` JIT-provisions and returns the documented MeProfile shape, `PATCH /v1/me` persists (`displayName` round-trips, 200 × 3).
- **Vault migration** remains non-compliant with §2.8 per ADR-0014 (client-side flow not implemented).
- **Vendor-credential surfaces** (Clerk prod JWKS, RevenueCat, Razorpay, ElevenLabs, Sarvam, Gemini, LiveKit, Trigger.dev, Neon, R2) remain untested by design — the stack stays fail-closed without them.
- **Production migration ordering:** 0009's EXECUTE grant must be applied to the actual API DB role in every environment; the stale 0000 drizzle baseline is still open and makes plain `drizzle-kit generate` unsafe (it re-emits existing columns without `IF NOT EXISTS`).
- Local embedded Postgres substitutes `vector(3072)` with `text`, so pgvector-specific behavior is untested locally.
