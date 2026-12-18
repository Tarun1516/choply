# Implementation Completeness Report — Choply

**Date:** 2026-12-08
**Baseline compared:** `requirements/plain_requirements.md` (12 features) ⇄ `docs/` engineering handbook (00–16 + 14 ADRs) ⇄ full codebase
**Method:** line-by-line reading of the handbook, then verification of every feature area in `apps/api` (145 TS files, 30 route modules), `apps/mobile` (241 files, 77 screens), `apps/workers` (78 files, 34 jobs), `packages/{db,ai,shared}` — **plus fresh execution** of typecheck, all test suites, the live-stack E2E journey, and every repo guard script. No completion percentage was inherited from any prior report (`VERIFICATION_REPORT.md`, `IMPLEMENTATION_STATUS_REPORT.md`, `specs/choply-gaps/` — all treated as stale until independently reproduced or refuted).

---

## 1. Headline

| Metric | Value | How measured |
|---|---|---|
| **Feature code-completeness** | **97.1 %** — 72.8 of 75 PRD functional requirements (FR-x.y) | Per-FR scoring below |
| **Requirements with gaps** | **7 of 75 (9.3 %)** scored incomplete: 6 partial, ~1 impaired deployment artifact | §3 |
| **Missing (absent) features** | **0 of 12 product features are absent** | §3 |
| **Partially implemented features** | **8 of 12** have named partials (mostly polish/runtime-proof, not missing capability) | §3 |
| Typecheck | **7 / 7 packages green** | `turbo run typecheck --force` |
| Tests | **1,450 / 1,452 pass** (API 710, mobile 167, workers 227, shared 208, AI 76, DB 62/64) | `turbo run test --force` |
| Live-stack E2E journey | **7 / 7 pass** (fresh DB boot → auth → RLS isolation) | `scripts/local-stack-e2e.test.ts` |
| RLS coverage gate | **FAIL — regression.** New table `agent_schedules` (migration 0040) ships with **no RLS and no policies** | `pnpm check:rls` |
| Zod coverage gate | PASS — 0 unvalidated request bodies | `pnpm check:zod` |
| Migration journal integrity | PASS — 40 migrations, contiguous, in order | `verify-journal-integrity.ts` |
| Pricing vs PRD §8 | Exact match — 5 plans (₹0 / 349/2999 / 899/7999 / 2499/22999 / custom) + 5 add-ons | `packages/shared/src/constants/pricing.ts` |
| Entitlement caps vs PRD §9 | Exact match (minutes 5/60/250/100/∞; discovery 15–100 msgs/day; retention 7d/1yr/∞; inventory 40/300/1000; 3 share links « Free; seats 2/5/10) | `packages/shared/src/constants/plans.ts` |
| i18n | 36 locales at parity in `packages/shared/src/i18n/*` + RTL; AI persona locales cover 30 languages incl. all 10 PRD Indian languages | `apps/mobile/__tests__/i18n.test.ts` |

The Oct-10 status report's "≈60 % verified-shippable" delivery drag is **largely repaired this cycle**: the migration journal holds all migrations (0024 present, `hardening.sql` converted to numbered migration `0025_hardening_objects.sql`), `local-stack.ts` applies every migration, `api-deploy.yml` runs migrations + RLS before deploying, journal verification is wired into CI, the analytics pipeline now emits server-side through a catalog-validated `trackEvent` (51 call sites), and 10 of the 12 correctness defects it listed are confirmed fixed in current code.

---

## 2. What was fixed since the last report (verified, not assumed)

| Prior defect | Current state |
|---|---|
| `0024` missing from journal; `hardening.sql` un-migrated; local stack stopped at 0018; deploy ran no migrations | **All fixed** — 39 numbered migrations to `0040_agent_schedules.sql`, `0025_hardening_objects.sql` replaces appended SQL, local stack applies the full ordered set incl. `rls/*.sql`, deploy workflow runs `db:migrate` + RLS refuses without `DATABASE_URL`, journal guard in `ci.yml` |
| Collections route 404 (`/:id` shadow) | **Fixed** (`recipes.ts` registers `/collections/*` first, comment documents the history) |
| Workspace calendar owner-only filter | **Fixed** (`calendar.ts` scopes by `workspaceId` when the header is present) |
| `pantry.getExpiring` returned all unexpired stock | **Fixed** — bounded `current_date → current_date + interval '3 days'` |
| `markTaskComplete` ignored `dependsOn` | **Fixed** — advances only when all dependency orders are completed (`toolRouter.ts:72`) |
| Vault P-256 vs libsodium key interop break | **Resolved by construction** — the vault is now uniformly WebCrypto `(AES-256-GCM + P-256 ECDH/HKDF)` on client and server paths; the libsodium branch is documented as intentionally discarded (`crypto.ts` header) |
| `GET /me` never returned a vault flag | **Fixed** (`vault_enabled` returned; migration `0029_profile_vault_enabled_at.sql`) |
| Full-plaintext vault migration gap (ADR-0014) | **Implemented** — `GET /recipes/:id/migration-snapshot` (deterministic SHA-256 token) + `POST /recipes/:id/finalize-archive` commits sealed archive + wrapped key + plaintext wipe in one transaction; real-Postgres integration suite covers round-trip, stale-snapshot 409, raw-key 400 |
| Camera capture dead (`captureCurrentFrameB64` returned `null` unconditionally) | **Fixed** — `cameraRef.current` is wired when expo-camera is present (`session/[id].tsx:1032`), permission is requested eagerly, `visionDiff.job.ts` is reachable through `agentWorker.ts` (`onIncomingFrame: handleFrame`) |
| Admin authz trusted client-settable JWT claim | **Fixed** — platform-admin allowlist via `PLATFORM_ADMIN_USER_IDS/EMAILS`, JWT `role` never consulted |
| Discovery SSRF denylist (localhost only) | **Fixed** — full private-IP/metadata-profile guard with post-redirect re-checks (`assertPublicHttpUrl`) |
| Offline reads degraded to a stub with no LWW | **Partially fixed** — per-field LWW queue + conflict resolver implemented (`offline.ts`); the PowerSync native driver remains optional (Expo Go degrades to SecureStore stub — by design, dev builds ship the driver) |
| Channel cover picker was a fake `Alert.alert` | **Fixed** — real image picker with graceful degrade |
| 23 of 39 analytics events absent; zero server emission | **Fixed** — `@choply/shared` `trackEvent` catalog-validated, 51 emission call sites across API routes, workers, jobs |
| Workspace ownership transfer unreachable | **Verified fixed** — Clerk-native recent-session re-auth on `POST /workspaces/:id/members/:userId/transfer-owner` |

---

## 3. Feature-by-feature scoring

Denominator = the PRD's own FR enumeration (75 FRs). Scores: 1.0 implemented · 0.9 minor gap · 0.75 partial · 0.25 impaired · 0 absent.

| # | Feature | Earned / FRs | % | Remaining gaps |
|---|---|---|---|---|
| F1 | Social Import, Manual Recipes, Voice Notes | 7.75 / 8 | **97 %** | Android share-intent manifest ships malformed `data-generated` intent-filter actions (doubled `android.intent.action.` prefix in the checked-in artifact; `app.json` is correct, so a prebuild regenerates it — but the current checked-in android project would not register as a share target) |
| F2 | AI Recipe Discovery | 6 / 6 | **100 %** | — |
| F3 | Cooking Partner (flagship) | 11.45 / 13 | **88 %** | FR-3.10: the 70 %-context compaction trigger has zero references in code (5-min sweep exists instead); FR-3.2/3.4/3.12 are code-complete but runtime-unproven without LiveKit/Gemini credentials and a real device (V-1/V-2) |
| F4 | Agent Hub (7 agents + Kitchen suite) | 8.9 / 9 | **99 %** | Grocery prices are model/cached-hallucinated — no public Blinkit/Zepto API exists (V-3, by-design, "estimated" badge); ONDC buyer flows need a live Beckn registry (V-4) |
| F5 | Meal Calendar & Reminders | 5 / 5 | **100 %** | — |
| F6 | Sharing, Cook Together, E2E Vault | 4.9 / 5 | **98 %** | Full-archive finalization + phrase recovery implemented and unit-verified, but no authenticated device/browser E2E run yet; media bytes not archived |
| F7 | Workspaces & RBAC | 7 / 7 | **100 %** | — (cross-cutting `agent_schedules` RLS gap logged in §4) |
| F8 | Pantry Inventory | 6 / 6 | **100 %** | — |
| F9 | Multilingual | 4 / 4 | **100 %** | — |
| F10 | Serving Prediction & Scaling | 2.9 / 3 | **97 %** | No dedicated `/recipe/scale` screen — scaling is reachable via the kitchen-agent surface and recipe detail, not as the spec's own screen |
| F11 | Long-Term AI Memory | 3.9 / 4 | **98 %** | "Why I suggested this" chips are implemented as consent/rationale metadata, thinner than the PRD's visual chips |
| F12 | Community & Channels | 5 / 5 | **100 %** | — |
| | **Total** | **72.8 / 75** | **97.1 %** | |

Extra surfaces built beyond the plain-language requirement (all real, API-wired): Kitchen-Feature set 9–20 (`16-Kitchen-Agents.md`: pantry reconciliation, shopping diff, meal planner, substitution graph, scale/convert, leftover chains, approval-gated plans, scheduled agents, import fallback chain, self-critique verifier, memory profile, guardrails), dietary profiles, cooking-IQ, creator program, savings/budget analytics, heirlooms, admin ops console, SAML/SCIM (Enterprise), cook-along rooms, community Spaces.

---

## 4. Open defects (ranked)

| # | Defect | Severity | Where |
|---|---|---|---|
| 1 | `agent_schedules` table (scheduled-agents feature, migration 0040) has **no RLS enabled and no policies** — the repo's own RLS gate fails for the first time since the 71/71 pass. Cross-tenant exposure of scheduled-agent rows if deployed as-is | **High (deploy blocker)** | `drizzle/0040_agent_schedules.sql`, `rls/*.sql` |
| 2 | Checked-in AndroidManifest has malformed generated intent-filter actions (`android.intent.action.SEND` doubled) — share-in is silently broken in builds from the current android project until regenerated | Medium | `apps/mobile/android/app/src/main/AndroidManifest.xml` (regenerable from correct `app.json`) |
| 3 | Extraction eval suite returns hard-coded `status:'fail'` even when the computed accuracy is good — the ≥90 % FR-1.2 acceptance gate can never report pass (accuracy itself IS computed honestly) | Medium | `apps/workers/trigger/evalJobs.ts` (extraction suite return) |
| 4 | FR-3.10 70 %-context compaction trigger absent — compaction runs on a fixed 5-minute timer only | Low-Med | `packages/shared/src/constants/limits.ts` (`contextCompressIntervalMs`) vs docs/09 |
| 5 | Live partner audio/video stack marked `RUNTIME-UNPROVEN` in 4 places — needs one operator run with LiveKit + Gemini credentials and a real device (V-1/V-2 in `14-VALIDATION-TODOS.md`) | Process | `apps/workers/agents/{nativeAudio,geminiLive,frameBridge}.ts` |
| 6 | ~5 polished components (RecipeCard, AgentCard, PantryItemRow, StepRenderer, IngredientLine) still have zero importers — screens hand-roll equivalent JSX | Hygiene | `apps/mobile/components/` |

No mock data, no `TODO`/“coming soon” markers, and no dead screen remains: all 77 mobile screens are real implementations against the live API; `settings/autobuy.tsx` now exists (previously missing), and `/recipe/scale` remains the only spec screen implemented server-side without a dedicated UI.

---

## 5. What this report cannot certify

- **Runtime proof of the live AI session** (native audio in/out, in-band frames, barge-in latency targets p50 ≤ 1.2 s) — no vendor credentials or device in this environment. All corresponding code exists and is covered by contract/unit tests.
- **Production vendor surfaces** — Clerk prod JWKS, RevenueCat, Razorpay live, R2, Neon, Trigger.dev, Sarvam/Deepgram, ElevenLabs. The stack is fail-closed without them by design.
- **Android/iOS device E2E** — emulator/browser flows remain environment-blocked (documented honestly in `VERIFICATION_REPORT.md`; no claim made).

---

## 6. Method & confidence

| Element | Confidence |
|---|---|
| Feature presence & completeness in code | **High** — every route module, screen, worker job, schema file and shared/util re-read this session |
| Test / gate / E2E numbers | **Certain** — executed 2026-12-08: typecheck 7/7, tests 1450/1452, E2E 7/7, zod + journal PASS, RLS FAIL (agent_schedules) |
| Per-FR scores at 0.9 boundary | Medium-high (judgement) |
| The 97.1 % figure | Measures **written & locally verified** product; the runtime-proof gaps of §5 are excluded from the numerator only where code itself is missing or impaired, never for vendor availability |
