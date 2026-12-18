# Choply audit: missing and partially implemented features (2026-12-18)

**Question this answers:** going A-Z over the product, what is missing or only partly built, with accurate percentages?
**Compared:** `requirements/plain_requirements.md` (12 features) ⇄ the `docs/` handbook (PRD `01-PRD.md` with 75 numbered requirements FR-x.y, plus 03–16, ADRs, CONTEXT) ⇄ the whole codebase (`apps/{api,mobile,workers}`, `packages/{ai,config,db,shared}`, `scripts/`).
**How:** every figure below was re-derived in this session. No percentage is inherited from an earlier report (`IMPLEMENTATION_STATUS_REPORT.md`, `IMPLEMENTATION_COMPLETENESS_REPORT_2026-12-08.md`, `VERIFICATION_REPORT.md`, `specs/choply-gaps/`), and several of their claims were checked and found wrong in both directions (see §6).

---

## 1. Headline

| Metric | Value | How measured |
|---|---|---|
| Product features entirely absent | **0 of 12** | All 12 have real code, screens and endpoints |
| **Spec endpoints registered** | **99 / 99** (API spec §2) | Live probe of each spec path against a running stack: 401/403 = exists behind auth; the one 404 was the public share handler's own "token not found" |
| Requirements with a real remaining gap | **~4 of 75 FRs** (≈ 5%) | Per-area review, §3 |
| Requirements proven only by code/tests, not on a device or live vendor | **~10 of 75 FRs** (≈ 13%) | `docs/14-VALIDATION-TODOS.md` V-1…V-8 plus the Live session runtime |
| **Code completeness (weighted)** | **≈ 94 %** | §3 table |
| **Runtime-proven completeness** | **≈ 80 %** | Same code, minus the unverified live-AI/vendor/device paths |
| **Merge-ready today** | **No** | Typecheck, lint, tests, and 3 of 4 repo gates fail (§4) |

The area-completeness percentage I give is the code measure. The second number is the honest caveat: the flagship live-AI experience has never been exercised against real Gemini/LiveKit on a device in this environment.

---

## 2. What was actually run (not just read)

| Check | Command | Result |
|---|---|---|
| Typecheck | `turbo run typecheck` | **FAIL** — `@choply/db`: `pg` has no type declarations (`@types/pg` missing), 10 errors in test files |
| Unit/contract tests | per package `vitest run` | API **828/828**, mobile **222/222**, workers **247/247**, db **67/67**, shared **214/214** pass; **AI 74/76** (2 fail) |
| Lint | `turbo run lint` | **FAIL** — api 53 errors, mobile 8, workers 8 |
| RLS coverage gate | `pnpm check:rls` | **FAIL** — `e2e_keys`, `e2e_conversation_keys` have no RLS |
| Zod coverage gate | `pnpm check:zod` | **FAIL** — 5 unvalidated request bodies |
| Migration journal gate | `verify-journal-integrity.ts` | **FAIL** — `0048_creator_subscriptions_hardening.sql`, `0049_community_learning.sql` on disk but not in `_journal.json` |
| Handbook sync gate | `check-handbook-sync.ts` | PASS |
| Local API stack | `scripts/local-stack.ts` | boots: embedded Postgres + migrations + RLS + seeded ingredients |
| Cross-user isolation | probe: user B reads user A's recipe | **PASS** — B gets 404 |
| Web UI sweep (Expo web, real browser) | `.e2e/full-sweep.mjs` | static routes **41/41 PASS**; dynamic **27 checks, 0 FAIL, 7 WARN**; interactions **9 checks, 5 FAIL**; personas **38/38 PASS** |
| Maestro device flows | `maestro test` | **cannot run as written** — `signIn`/`signOut` are not valid Maestro commands (verified with Maestro 2.10) |

---

## 3. Feature by feature

Scores per requirement: 1.0 done · 0.75 mostly done · 0.5 partial · 0.25 impaired · 0 missing. Denominators are the PRD's own counts.

| # | Feature | FRs | % | What is missing or partial |
|---|---|---|---|---|
| F1 | Social import, manual recipes, voice notes | 8 | **≈ 95 %** | URL/text/image/voice ingestion all exist (image OCR is implemented in the worker, though V-7 still says it isn't). Offline sync is only fully real in dev builds: without the PowerSync native module it degrades to a local stub. Multi-device LWW merge is unvalidated (V-8). |
| F2 | AI discovery chat | 6 | **≈ 100 %** code | Threads, proposals (incl. accept/decline routes and variants), history retention and the food-scoping prompt all exist. Runtime needs a Gemini key; degraded mode was exercised. |
| F3 | **Cooking Partner (flagship)** | 13 | **≈ 88 %** | Server: 21 endpoints, task compiler, substitution replan, timers, metering, end/auto-end, summary→memory, fork. **Remaining gaps:** (1) native in-band 1 FPS video to Gemini is unproven on a device (V-1); the mobile path sends HTTP stills. (2) Reference-video timeline diff is unvalidated (V-2). (3) Android foreground-service survival is unvalidated (V-6). (4) Locked-screen background audio is unproven. Everything above is a *runtime-proof* gap, not absent code. |
| F4 | Agent hub (7 agents + kitchen suite) | 9 | **≈ 90 %** code | All agent types are routable and runs/confirm/cancel/history exist. **Real gaps:** grocery prices are not real (no Blinkit/Zepto API exists; the price-refresh job has no provider unless `GROCERY_DATA_API_KEY` is set, and cart line prices are model-estimated) (V-3); ONDC buyer flow needs a live Beckn registry (V-4). |
| F5 | Meal calendar & reminders | 5 | **≈ 85 %** | Entries, move, recurring exceptions, reminders and inventory-check endpoints exist. Reminder delivery while the app is killed is only partly proven. |
| F6 | Sharing, cook together, E2E vault | 5 | **≈ 85 %** | Share links (with a public viewer route), revoke/expiry, vault key machinery, cook-together sessions exist. E2E key tables have **no RLS** (gate failure); vault migration has an open design conflict (`adr/0014`); no authenticated device E2E run yet. |
| F7 | Workspaces & RBAC | 7 | **≈ 90 %** | Create/list/search/invite/join-request/roles/audit-log exist; plan gating works (a free user gets a typed 402). Full multi-user RBAC has no browser/device proof yet. |
| F8 | Pantry inventory | 6 | **≈ 95 %** | Items with qty/quality/mfg/expiry, status views, consume, from-voice/from-receipt/from-recipe all exist. UI add-item flow passed the sweep. |
| F9 | Multilingual | 4 | **≈ 70 %** | UI strings are localized across many locales, but AI voice is gated to EN+HI on Free, and Indic STT quality is unmeasured (V-5). The PRD's AI-language promise at full quality is the weakest part. |
| F10 | Serving prediction & scaling | 3 | **≈ 90 %** | Scaling engine and endpoints exist; AI Pro+ bulk scale mode exists (`/agents/scale`). The `/recipe/scale` screen is reachable only indirectly (see §5). |
| F11 | Long-term AI memory | 4 | **≈ 90 %** | Memory store, recall endpoint, per-category toggles and wipe exist; embeddings need a provider key at runtime. |
| F12 | Community & channels | 5 | **≈ 95 %** | Feed, channels, posts, add-to-library, reports, moderation routes exist. Channel-cover polish and one untracked notifications screen are the gaps (§5). |
| | **Weighted total** | **75** | **≈ 94 %** | |

Monetization layer (PRD §8/§9): pricing constants **exactly match** the PRD (₹0 / 349·2999 / 899·7999 / 2499·22999 plus 5 add-ons; the plain-language doc's ₹699 AI Pro+ is the superseded draft). Entitlement gating is real and returns typed 402s. The one runtime defect: the RevenueCat webhook returned **500** locally because the SECURITY DEFINER function's owner lacks INSERT on `billing_events`, so a purchase could not be recorded in that environment (§4).

---

## 4. Defects found, ranked by severity

### Blocking a clean merge / deploy
1. **Migration journal drift** — `0048`/`0049` SQL files are not in `_journal.json`; `drizzle-kit migrate` silently skips them on a fresh database, and CI's journal gate fails. *(packages/db/drizzle/meta/_journal.json)*
2. **RLS gate fails** on `e2e_keys` and `e2e_conversation_keys` (no RLS enabled, no policies). These hold per-device public keys and sealed per-channel keys. *(packages/db/rls/, drizzle/0042_community_e2e.sql)*
3. **Typecheck fails** in `@choply/db` — `@types/pg` missing. *(packages/db/__tests__/…)*
4. **2 failing AI tests** — `modelRouting.suite.test.ts` still expects `gemini-2.5-pro`/`gemini-2.5-flash` while `modelRouting.ts` was repointed to `gemini-3.5-flash-lite` (with a code comment explaining the deployment probe). Code or test must be reconciled. *(packages/ai/src/modelRouting.ts:131-146)*
5. **Lint fails** in api/mobile/workers (mostly unused vars, but one real finding: `apps/mobile/lib/mediaCache.ts:89` uses a bare `hit && (hit.at = Date.now())` expression).
6. **Zod gate fails** on 5 raw bodies (`admin.ts:153`, `community.ts:1675/1756`, `e2e.ts:152`, `subscriptions.ts:137`).

### High
7. **Web app cannot start without an undeclared dependency** — `apps/mobile/plugins/withCertPinning.js` requires `@expo/config-plugins`, which is not in `apps/mobile/package.json`; Expo fails to load the config until it is resolvable. This is why the first web sweep crashed.
8. **RevenueCat billing webhook 500** in the local stack: `ledger_record_billing_event` is owned by `choply_rls_definer`, which has SELECT but no INSERT on `billing_events`; `subscriptions` is in the same position. *(packages/db/rls/service.sql:255-258; observed HTTP 500)*
9. **Dark mode is absent** though the design system requires it and makes it the default for Live Partner sessions: `ThemeProvider.tsx:110` pins `mode = 'light'`, and `darkStage` tokens are never used by any screen. The appearance screen deliberately offers only Light.
10. **AI model routing fallbacks never execute** in the main fetch path (the routing chain has only the test as a caller), so a retired primary model degrades rather than failing over.
11. **Shopping prices are estimated, not real** (no quick-commerce API exists) and **ONDC** needs a live registry. Correctly labelled in-product, but the "agent buys groceries" promise is not delivered end-to-end.
12. **Live Cooking Partner media path is unproven** on device (native video-in, reference-video diff, Android background service, locked-screen audio).

### Medium
13. **Untracked screens referenced by the UI**: `app/moderation/index.tsx` and `app/notifications/index.tsx` are not in git, yet community screens push to `/moderation` and `/notifications`; if lost, those links 404.
14. **Duplicate route paths**: `/pantry` and `/community` are each defined twice (tab + index).
15. **Unreachable screens**: `/dietary`, `/creator`, `/ops`, `/settings/appearance`, `/community/creators`, `/recipe` (index), `/shopping` (index, only from notifications), `/community/channels/create`.
16. **Dead components**: ~36 components in `apps/mobile/components` (e.g. RecipeCard, AgentCard, PantryItemRow, StepRenderer, IngredientLine) have zero importers; screens hand-roll equivalent JSX.
17. **Web interaction failures** in the sweep: recipe-create form fill, library search, library bulk-select, calendar plan-slot, settings theme toggle. (The theme toggle is a symptom of #9; the others are selector/behavior mismatches that need a human look before being called product bugs.)
18. **Maestro flows can't run**: `.maestro/workspace.yaml` uses `signIn`/`signOut`, which Maestro 2.10 rejects; several flows are comment-only stubs.
19. **Cert pinning is not implemented** (the config plugin writes an Android network-security-config, but the deploy checklist says the app trusts the OS store and pinning must not be claimed).
20. **Placeholder KV namespaces** remain in `apps/api/wrangler.toml` (`placeholder-rate-limit`, `placeholder-idempotency`).

### Low
21. Rate limiting shares one global bucket; per-domain buckets are unused.
22. The RLS gate script only scans `rls/*.sql` + `sql/hardening.sql`, so migrations that create their own policies are invisible to it (it caught `e2e_keys` only because nothing anywhere enables RLS on them).
23. `.maestro/config.yaml` `onFlowStart` is a stub.

---

## 5. Wiring gaps (code exists but the path doesn't reach)

- 8 mobile screens are unreachable from the UI (§4.15).
- 2 screens exist only as untracked files while other screens link to them (§4.13).
- 2 route paths are ambiguous because they are defined twice (§4.14).
- ~36 components are built but never imported (§4.16).
- `Calendar` and `AI` are declared tabs but have no slot in the floating dock; they are reachable only from the top bar.
- Dark theme: the token set exists (`tokens.ts` `dark`, `darkStage`) but the provider never selects it, so the Live session's specified dark stage never renders (§4.9).

---

## 6. Where earlier reports were wrong (both directions)

- `14-VALIDATION-TODOS.md` V-7 says image/screenshot import isn't accepted; it **is** (`createImportSchema` accepts `kind: 'media'` with `mediaDataUrl`, and the worker runs vision OCR).
- `IMPLEMENTATION_COMPLETENESS_REPORT_2026-12-08.md` says the 70 %-context compaction trigger is absent; `sessionSupervisor.ts:255` **implements** an adaptive character-pressure trigger.
- `IMPLEMENTATION_STATUS_REPORT.md` says collections `GET` was permanently 404; the handler now exists (verified by live probe).
- All earlier reports' "all gates pass" claims are **not reproducible today** (§2).

---

## 7. Not verifiable in this environment

- Live Gemini/LiveKit audio+video session, barge-in latency, subtitles over the data channel (no vendor credentials, no device).
- Real grocery prices, ONDC, Razorpay live, Clerk production, Sarvam/Deepgram/ElevenLabs STT/TTS.
- Android/iOS device behaviour: background service, locked-screen audio, share-intent from a real Instagram post.
- Indic STT quality (needs audio corpus + provider).

---

## 8. Recommended order of work

**Blocking (fix first):** journal drift (1) → RLS on the E2E key tables (2) → `@types/pg` (3) → reconcile the 2 AI tests (4) → lint + zod bodies (5,6) → declare `@expo/config-plugins` (7).
**High:** billing definer grants (8) → decide dark mode: implement or amend the design doc (9) → wire model fallbacks (10).
**Medium/hygiene:** track the moderation/notifications screens (13) → resolve duplicate routes (14) → link or delete unreachable screens (15) → delete or use dead components (16) → fix Maestro flows (18).
**Then:** the eight runtime validations (V-1…V-8) on real devices and vendor keys, which is what moves the app from ≈ 94 % written to ≈ 94 % proven.
