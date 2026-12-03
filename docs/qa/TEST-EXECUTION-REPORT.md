# Choply — requirement-driven test execution report

**Date:** 3 December 2026
**Requirement baseline:** `docs/01-PRD.md` (F1–F12, §9 entitlements, §10 NFR)
**Verdict:** the core signed-in journey is proven end-to-end; several
requirement-level features remain broken or unverified (listed below), so this is
not a “100% of the PRD works” result.

## 1. What was executed

| Layer | Command | Result |
| --- | --- | --- |
| API unit/contract | `node ../../node_modules/vitest/vitest.mjs run` in `apps/api` | **54 files / 639 tests pass** |
| Mobile unit | `node ../../node_modules/vitest/vitest.mjs run` in `apps/mobile` | **19 files / 86 tests pass** |
| Shared | vitest in `packages/shared` | **13 files / 187 tests pass** |
| AI | vitest in `packages/ai` | **6 files / 76 tests pass** |
| Workers | vitest in `apps/workers` | **19 files / 227 tests pass** |
| Database/RLS | vitest in `packages/db` (embedded Postgres 18.4) | **8 files / 64 tests pass** (includes the production RLS apply script run twice) |
| API E2E — stack/auth | `scripts/local-stack-e2e.test.ts` | **7/7 checks** |
| API E2E — features | `scripts/new-features-e2e.test.ts` | **37/37 checks** |
| API E2E — share viewer | `scripts/share-viewer-e2e.test.ts` | **16/16 checks** |
| Browser E2E | `node .e2e/browser.mjs` | **19/19 steps pass** — signed-in UI journey, real API/DB, Playwright Chromium |
| Typechecks | API, mobile, workers, shared, AI, DB `tsc --noEmit` | pass |
| Dependency scan | OSV-Scanner on `pnpm-lock.yaml` | **0 critical, 0 high**, 13 moderate, 9 low (dev/build) |
| SAST | Semgrep OWASP + secrets | 0 OWASP; 1 expected fixture key |
| DAST | Nuclei local headers baseline | 0 missing headers |

**Total automated assertions:** 1,279 unit/contract tests, all passing + 60 full-stack API
checks + 19 Playwright UI steps. The count dropped by two API tests because the
legacy refresh route and its test were deleted; no application test
coverage was lost.

### Native build (Android)

`apps/mobile/android` was regenerated with `expo prebuild --platform android
--no-install` and built with:

```bash
GRADLE_USER_HOME=$PWD/.gradle-home \
GRADLE_RO_DEP_CACHE=$HOME/.gradle/caches/modules-2 \
./gradlew assembleRelease --no-daemon
```

Result: `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`
(215,084,991 bytes; sha256 `4fdd3b9b5bb53734c7a74b955ac241c02c0251eb33ba97290ed04e807b9b06a3`), package `app.choply`, versionName `0.1.0`, min SDK 24,
target SDK 36, v2 signature. Static checks: no `network_security_config.xml`
(pinning is disabled), and no backend secret names in `assets/index.android.bundle`.
The signer is `CN=Android Debug`, so this APK is **test-only**; CI was changed to
build a debug APK for Maestro instead of labelling a debug-signed artifact
"release". No device/emulator run was possible: `/dev/kvm` is absent,
`adb devices` is empty and the Studio emulator previously failed with a pending
snapshot timeout.

### Browser journey covered

Language chooser → persisted language → signed-in home → 390 px overflow →
manual recipe create → detail → edit → persisted title → pantry add + persist →
calendar render → `/ai`, `/agents`, `/memory`, `/inbox`, `/imports`,
`/workspaces` → `/settings/privacy`, `/notifications`, `/language`, `/billing`,
`/recipe/share`, `/partner/setup` → settings from avatar → 320 px overflow →
library after reload → pantry/community tabs → API confirmation → no uncaught
page errors.

No production credential, paid AI key or real provider was called. The API used a
test RS256 JWKS and a short-lived dev token; the database was a fresh embedded
Postgres with every Drizzle migration and every `packages/db/rls/*.sql` file
applied, so row-level security was genuinely enforced during the run.

## 2. Defects found and fixed during this execution

| # | Defect (requirement) | Evidence | Fix / regression guard |
| --- | --- | --- | --- |
| 1 | Recipe detail crashed with “Rendered more hooks than during the previous render” (F1.5) | Browser reached `/recipe/:id`; React hook-order crash | Moved two `useCallback`s above the loading/error early returns in `app/recipe/[id].tsx`; `recipeDetailHooks.test.ts` |
| 2 | Editing a recipe saved the OLD title although PATCH returned 200 (F1.5) | Browser observed old title rendered after save | Hydration gate in `app/recipe/edit.tsx` before inputs; `recipeEditHydration.test.ts` |
| 3 | `/pantry` never called its loader, so it always showed the empty state and never refreshed after add (F8.2) | Browser POST 201 then no item on list; source had no mount/focus load | `useFocusEffect` load in `app/pantry/index.tsx`; `pantryLoad.test.ts` |
| 4 | Pantry list crashed rendering `quantity` as a React child — API sends `{value, unit}` (F8.1/F8.2) | Browser: body became unreadable after add; API 200 | Corrected `PantryItem.quantity` wire type and all render sites; `pantryQuantity.test.ts` |
| 5 | “Add to pantry” save button sat under the fixed tab dock and could not be tapped (F8.1) | Playwright: `svg … intercepts pointer events` | Bottom padding in `app/pantry/add.tsx`; browser now taps and persists the item |
| 6 | Direct deep links fired their first request before the session token existed (401 “Missing or malformed Bearer token”, while `/me` was 200) | Browser `/ai`: `GET /v1/ai/chats 401`, then 200 on retry | Routes mount only after session hydration (`ShellGate` in `app/_layout.tsx`); browser `/ai` now 200 first try |
| 7 | Guarded mobile POSTs used non-UUID `Idempotency-Key`s (`ps-…`, `agent-…`, `consume-…`, `voice-…`, `share-…`) (F1/F3/F4/F8) | API middleware rejects every non-UUID key with 400 | Shared `lib/idempotency.ts`; all endpoint wrappers use it; `idempotency.test.ts`, `idempotencyEndpoints.test.ts` |
| 8 | `POST /imports` charged quota before dedupe, and rejected the LAST allowed import (F1.4) | New E2E: re-share burned a credit; 10th import 402 | Dedupe first, then atomic `consumeQuota`; `new-features-e2e.test.ts` proves 10th 202 and 11th 402 |
| 9 | Push registration posted to `/devices` instead of `/inbox/devices`, with a raw FCM/APNs token instead of an Expo token (F5.2/F7.3) | Source/route comparison | Correct path and `getExpoPushTokenAsync`; not runtime-verified (no EAS project id) |
| 10 | Linked-account route read `LINKED_ACCOUNT_KEK` from shell `process.env`, so setting it at runtime still produced 502 | API unit test | Read `c.env`; 502 fail-closed test remains |
| 11 | E2E harness reused fixed ports; a detached stale Expo/API from a crashed run served an older bundle and produced phantom failures | Browser showed UI that did not match the checked-out source | Random per-run ports + fail-fast port probe in `.e2e/browser.mjs` |

## 3. Defects found and NOT fixed (release blockers)

1. **Native share target is dead (FR-1.1).** `app/+native-intent.tsx` exports a
   React component; Expo Router expects a `redirectSystemPath()` function, and
   no `ShareIntentProvider` is mounted. Web `/share-intent` works; OS shares do
   not reach it.
2. **Production RLS policies are not deployed (NFR security).** Local startup
   applies `packages/db/rls/*.sql`, but `.github/workflows/api-deploy.yml` runs
   only `drizzle-kit migrate`. Those policy files are not in the Drizzle journal,
   so a fresh production database can force RLS on tables without creating their
   policies (deny-all / outage), not the local behaviour verified here.
3. **Voice-note and receipt uploads are not functional (FR-1.6/FR-8.3).** The
   voice wrapper sends a plain object as a raw audio body; receipt upload reads
   `(api as any).opts`, which does not exist, so it attaches no Authorization
   header.
4. **Async AI/agent jobs no-op without `TRIGGER_SECRET_KEY`.** Routes return 202
   and leave rows queued; no worker executes them. No provider-backed F2/F3/F4
   acceptance path can pass in this environment.
5. **Workspace plan and shared recipe library (FR-7.5).** Member entitlements do
   not consult the workspace plan, and the shared recipe library is absent.
6. **Push delivery unproven.** The client fix is in place, but no EAS
   `projectId` exists in app config, so `registerForPush()` returns null. No
   device token was registered or delivered in this run.
7. **Vault/fair-use/retention gaps** from the code audit: lossy vault seal and a
   finalize 409 path, declared fair-use caps not enforced, agent-cap races, and
   missing retention purge jobs. Vault contract tests pass; these behaviours were
   not reproduced on a device.
8. **Secrets exposure.** Expo logs print backend secret names, and
   `apps/mobile/.env` mirrors backend secrets; only `EXPO_PUBLIC_*` may ship.
   This is the first item for the security-audit task.
9. **Duplicate `/pantry` route.** `app/(tabs)/pantry.tsx` and
   `app/pantry/index.tsx` both match `/pantry`; the directory route wins, so the
   tab implementation is dead code and the two screens have already diverged.
10. **No native execution.** There is no `/dev/kvm`; the Android AVD aborts
    boot (snapshot timeout / acceleration unavailable). Native share, push,
    background audio, camera and StoreKit/Play billing are therefore unverified.

## 4. Test cases added

- `apps/mobile/__tests__/idempotency.test.ts` — UUID-v4 key shape, uniqueness,
  no timestamp keys left in interactive sources.
- `apps/mobile/__tests__/idempotencyEndpoints.test.ts` — calls the real wrappers
  for consume, partner session, agent run and import retry with `api` mocked.
- `apps/mobile/__tests__/pantryLoad.test.ts` — `/pantry` must load on focus.
- `apps/mobile/__tests__/pantryQuantity.test.ts` — wire shape plus no direct
  object render.
- `apps/mobile/__tests__/recipeDetailHooks.test.ts` — no hook after early return.
- `apps/mobile/__tests__/recipeEditHydration.test.ts` — hydration gate before
  editable inputs.
- `scripts/new-features-e2e.test.ts` — import dedupe/quota lifecycle (10th/11th).
- `.e2e/browser.mjs` — isolated ports, session-gate/deep-link coverage, pantry
  add/list, route smoke, 320 px layout.

## 5. How to reproduce

```bash
# Unit/contract suites
(cd apps/api && node ../../node_modules/vitest/vitest.mjs run)
(cd apps/mobile && node ../../node_modules/vitest/vitest.mjs run)
(cd packages/shared && node ../../node_modules/vitest/vitest.mjs run)
(cd packages/ai && node ../../node_modules/vitest/vitest.mjs run)
(cd apps/workers && node ../../node_modules/vitest/vitest.mjs run)
(cd packages/db && node ../../node_modules/vitest/vitest.mjs run)

# Real-stack API E2E (isolated ports; do not reuse a running stack)
LOCAL_STACK_PORT=8899 LOCAL_STACK_PG_PORT=55599 \
  node node_modules/tsx/dist/cli.mjs scripts/new-features-e2e.test.ts

# Browser E2E (boots its own API, DB and Expo web on random ports)
node .e2e/browser.mjs
```

Artifacts: `.e2e/logs/` (screenshots, per-step output) and `.local-stack/`
(embedded Postgres clusters). `.e2e/node_modules` contains Playwright 1.63.0.

## 6. Limitations of this result

- Browser testing is Chromium at 390×844 and 320×568, not Safari/Firefox.
- No native APK execution, no real Clerk account, no push notification, no
  camera/microphone, no LiveKit/Gemini/OpenAI/Sarvam/Grocery provider, no
  Razorpay/RevenueCat production rail (a local webhook grants Pro).
- The browser journey proves the signed-in core; it does not prove every PRD
  branch. See `REQUIREMENT-TRACEABILITY.md` for the per-FR status.
- The security audit (dependencies, secrets, auth/RLS, mobile hardening) is a
  separate follow-up task and has not been performed here.
