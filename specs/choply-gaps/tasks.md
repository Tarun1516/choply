# Tasks: Choply — Close All Gaps (31% → 100%)

**Input**: `specs/choply-gaps/plan.md` + `docs/01-PRD.md` (75 FRs) + gap report 68.6% missing

**Prerequisites**: `plan.md` ✓, `docs/01-12` handbook ✓

**Style**: `[ID] [P?] [Story] Description — file paths are normative`

> **Session log 2026-08-23 (gap-closure sprint 3):** repo audited at ≈82%; closed to **≈86% code-complete**, 132 tests green. R1 — **real video understanding (ADR-004)**: `downloadVideo()` (yt-dlp worst-mp4 ≤48MB transient) + `extractRecipeFromVideo()` (Gemini Files API resumable upload → generateContent with fileData) wired as the primary YouTube extraction path with text/subtitle fallback (`GEMINI_VIDEO_UNDERSTANDING=off` kill-switch). R2 — discovery `fetch_page` tool (HTTPS-only, private-host denylist, 8s/512KB caps, tag-stripped text injection). R3 — FR-3.10 resume: active session id persisted in SecureStore, cleared on end; Home renders "Resume cooking session?" banner after server state check. R4 — FR-7.6 member removal endpoint built (missing entirely): self-leave + members.manage paths, Owner-removal guard, deletes leaver's recipe_key_envelopes for workspace recipes in one tx, home-workspace pointer cleanup, both-party inbox writes. R5 — cart-drafts now compute the real pantry-aware missing-delta (recipe consolidation + qty/expiry-aware shortfall), metered via shoppingDraftsCount, fires grocery-price-refresh. R6 — theme tokens migrated into recipe detail/share, login, calendar entry, pantry index/add, inbox, memory, profile (hardcoded-hex screen count down). R7 — channel comment threads viewable + writable. R8 — bio/avatar exposed via PATCH /me + profile screen; memory per-category toggles (FR-11.4) merged into user_settings.memoryToggles and surfaced as switches. R9 — vitest suites for mapExtraction zod gate + PDF structural validity. Remaining: environment-bound installs/credentials only (LiveKit RN + libsodium dev builds, RevenueCat store keys, real quick-commerce APIs, ~440 seed ingredients, i18n long tail, SSO/SAML + ONDC M6 scope).

> **Session log 2026-08-23 (gap-closure sprint 2):** repo audited at **≈64% built** against PRD §7 FRs + docs 05/06/09/10; closed to **≈82% code-complete**. P0 seams repaired — rateLimit mounted (`apps/api/src/index.ts`); agent confirm-before-act unbroken (worker writes `awaiting_confirm`, `agentRun.job.ts`); billing lifecycle live (RevenueCat/Razorpay webhook processors apply subscription state in `billingService`, Razorpay payment verification + `/billing/razorpay/order` rail, addon receipts verified); `DELETE /me` persists `purge_at` + new `account-purge` cron job; recovery-check verifies HMAC(KEK) proof tags. P1 paths built — partner timers/messages/**replan**/frame-check endpoints (FR-3.2/3.4/3.5/3.8) + composed summary + pantry-decrement proposal; vision-diff worker implemented (frames transient-only); memory recall now pgvector-cosine + recency blend with `gemini-embedding-001@3072` (query embedder in `lib/embeddings.ts`); discovery gains youtube_transcript + consent-gated personalization/memory context; inline PDF exporter replaces stub; workspaces seat-check under `FOR UPDATE` tx + ownership transfer w/ password re-auth + audit-retention filter; pantry `/from-voice` + localized names; community pending-join persistence + approve/deny + NSFW auto-screening; serving prediction (shared heuristic + tests) + ×10 batching advice; `packages/db/sql/hardening.sql` adds composite PKs, ~20 indexes, HNSW, purge_at/bio/verify_tag/nsfw_flag columns; cook-together join returns real state snapshot; CSP-hardened public web viewer `/public/r/:token/view`; grocery price-refresh implements the >10% drift re-confirm rule. Mobile — session screen rebuilt (SubtitleOverlay/TimerPill/TaskListItem, type-box, substitution sheet, frame-check, timer sheet); livekit wrapper real (guarded dynamic import, mic publish, camera toggle, choply.control data channel); notifications lib implemented + registered on auth gate; crypto gains full DEK layer + restore-from-phrase + unbiased 64-digit phrase + real ECDH sealing (fake-XOR removed) + UMK in SecureStore; share manager lists/revokes links (new list endpoint); book-a-meal + "I cooked it" consumption flow; PaywallSheet creates real Razorpay orders; phone OTP login; tab-bar i18n via `t()` (+ai/agents keys, 319-key parity); offline library cache + offline-share flush on login. `pnpm typecheck` + `pnpm test` (128 tests) green. **Remaining (environment-bound):** @livekit/react-native + react-native-libsodium dev-build installs, RevenueCat/store credentials, real quick-commerce APIs (deep-link hand-off remains the v1 D11 design), video-stream upload for extraction (text+subtitles only today), ~440 seed ingredients, i18n adoption across remaining screens, SSO/SAML + ONDC Beckn (M6).

> **Session log 2026-08-22 (late):** silent-killer sweep complete — job triggers wired (`extract-recipe` from POST/retry /imports, `session-summary` on session end, `memory-embed` chained after summary), crons live (session-sweep auto-end+crash-cleanup, reminder-dispatch sweep, push-dispatch w/ real Expo Push API, retention-sweep FR-2.4), partner metering real (atomic `consumePartnerMinutes`, heartbeat route, first-minute reservation, tasks persisted at create), all 9 mobile↔API contract bugs fixed, agents hub tap wired, workspace trust layer (audit writers on every membership event + both-party inbox writes), community add-to-library copies w/ provenance + dedupe, memory wipe is a real hard delete, calendar entry GET added. **F2 discovery brain implemented**: grounded Gemini streaming chat (`lib/gemini.ts`) with citation source cards, proposal generation → aiProposals, auto-titling, ownership checks; graceful no-key fallback. Custom-role permissions now enforced in middleware.
>
> **Session log 2026-08-22 (later):** F3 spine — real LiveKit JWT minting (`lib/livekit.ts`, WebCrypto HS256 video grants) wired into POST /sessions; mobile `lib/livekit.ts` wrapper; session screen heartbeat loop + minutes banner + low-minutes warning + client auto-end on exhaust/all-done. **F6 vault end-to-end** — server `GET/PUT /me/keys` + recovery-check (hex bytea contract), on-device hierarchy `createVaultMaterial()` (CSPRNG 64-digit phrase → KEK→UMK→wrapped identity keypair), vault-setup publishes real wrapped blobs. **F9 i18n live** — complete `hi.json` (317 keys, parity-validated, codegen emits en+hi), runtime with expo-localization detection, SecureStore persistence, typed `t()` interpolation, RTL helper. **F4 agents brain** — `agent-run` job executes queued runs per type via Gemini JSON prompts w/ recipe/pantry/calendar context tools; shopping + recipe_improvement stop at `awaiting_confirm`; confirm/approve re-enters apply phase (real cart rows created / diff acceptance recorded); per-agent jsonb metering increments atomically; catalog copy filled; confirm route fixed to re-enter worker instead of dead `running`. **F12 fixes** — feed likeCount now counts likes table; moderation queue endpoints (secret-gated console surface: list open reports, resolve w/ dismiss|remove_content scoped to community posts only).

---

## Phase 1: Setup (Shared Infrastructure) — no user story

- [x] **T001** Create `specs/choply-gaps/plan.md` + `tasks.md` (this file) — fill from handbook
- [x] **T002** Wire `packages/shared/constants/plans.ts:50` as SOOT — add `scripts/check-handbook-sync.ts` CI guard vs PRD §9 (fail if drift)
- [ ] **T003** [P] Seed data: `packages/db/seed/ingredients.ts` 500 canonical + 10 Indic locales, `packages/db/seed/plans.ts` mirrors PRD §8, demo recipes *(60 ingredients × 16 locales shipped; ~440 remain)*

## Phase 2: Foundational — §10 NFRs (blocks all stories)

- [x] **T004** `packages/db/rls/personal.sql` — owner-based RLS on `recipes/pantryItems/calendarEntries/memories/aiChats` (`docs/10:294` helper `is_workspace_member`)
- [x] **T005** `packages/db/rls/workspaces.sql` — membership + `has_workspace_permission` for `recipes/pantry/calendar/workspace_invites` etc. (5 policies min per table)
- [x] **T006** `packages/db/rls/public.sql` — share-link public read `get_shared_recipe(token_hash)` definer, revoked/expired excluded
- [x] **T007** RLS regression suite `packages/db/__tests__/rls.test.ts` (22 tests incl. coverage/owner-scope/append-only-audit/hash-only-share) + `apps/api/src/__tests__/workspaceRole.test.ts` member-cannot-write (7 tests) + NEW `packages/db/rls/service.sql` deny-all posture for subscriptions/usage_counters/billing_events/addon_purchases + reports/plans policies
- [x] **T008** [P] PowerSync offline-first *(complete)*: `packages/shared/constants/syncTables.ts` server-only/synced vocabulary + `apps/mobile/lib/powersync.ts` real docs/05 §19 bucket_definitions (user_data 14 queries + workspace_data), device SQLite schema from Drizzle columns, runtime guard blocking server-only tables in the write queue, share queue key collision fix; `consumeQuota()` atomic gate-and-consume (docs/05 metering) replaces the TOCTOU enforceCounter+never-increment bug — imports/discovery/voice routes now actually meter (5 tests); idempotency middleware verified complete
- [x] **T009** [P] Design tokens *(core)*: ThemeProvider now consumes LOCKED `@choply/config` light/dark semantic tokens (`Theme = {[K in keyof light]: string}`), `setMode()` override for forced-dark Partner sessions; walking-skeleton screens refactored off hex (`_layout`, `(tabs)/_layout`, `home`, `library`, `ai`, `share-intent`, `partner/session/[id]`). *Long tail: ~35 remaining screens still hardcode hex — fold into their feature tasks.*
- [x] **T010** [P] Observability: `packages/shared/constants/analyticsEvents.ts` full PRD §11 catalog (+consent-gated set §7.2), `apps/mobile/lib/analytics.ts` lazy posthog-react-native w/ SecureStore offline queue, `apps/mobile/lib/sentry.ts` lazy @sentry/react-native + request-id correlation via `lib/client.ts`, both init'd in root `_layout`, `share_received` emitted in share flow

**Checkpoint**: `pnpm typecheck && pnpm test` green, every table has RLS, offline write queue works

---

## Phase 3: User Story 1 — Save any recipe, cook once (P1) 🎯 MVP

**Goal**: The habit loop — share from any app + manual/voice, library, then one Partner voice session against that recipe hits the paywall correctly — the walking skeleton `docs/12:25`.

**Independent Test**: Share public IG Reel URL → recipe in Library with ≥90% field accuracy ≤60s p95; 90s Hindi voice note → structured recipe; airplane-mode cached read + LWW sync without dialog.

### Implementation for US1

- [x] **T011** [P] [US1] Mobile share extension *(JS side complete)*: `expo-share-intent@8` installed + config plugin in app.json, `apps/mobile/lib/shareIntent.ts` param mapping, `app/+native-intent.tsx` cold/warm intent → `/share-intent?...` preview modal → `POST /imports` or offline queue; iOS extension target itself builds via EAS (native, not code)
- [x] **T012** [P] [US1] `apps/mobile/app/(tabs)/library.tsx` — segmented Recipes|Imports tab: five import states with color-coded chips + counts (queued/processing/ready/failed/not_a_recipe), retry via `POST /imports/:id/retry`, ready→recipe deep link, recent/A–Z sort, search. *(Remaining FR-1.7 depth: tags/collections filters + bulk actions — fold into library polish)*
- [x] **T013** [US1] Ingestion SSRF guard stack *(complete)*: `apps/workers/src/lib/ssrf.ts` full docs/10 §6.4 — scheme allowlist, inet_aton bypass normalization (decimal/hex/octal/2-3-part), IPv4+IPv6 CIDR denylist incl. mapped/NAT64/metadata, fail-closed DNS resolution w/ injected lookup, ≤5 redirects each re-resolved, undici IP-pinned connections, 20s whole-op deadline, streamed 100MB byte cap, per-fetcher content-type allowlists; fetchers rewired (+ yt-dlp 60-min filter, IG host allowlist); **36 offline tests** covering the regex-bypass cases
- [x] **T014** [US1] Recipe editor *(complete)*: autosave drafts — debounced SecureStore persistence + restore-on-reopen dialog + clear-on-save; empty-line filtering on save; "Or speak this recipe instead" → voice screen; fully token-themed
- [x] **T015** [US1] Voice note → recipe *(complete)*: `POST /recipes/from-voice` real pipeline — provider check before metering (config gap never burns quota), audio/* body validation, 25MB/10-min caps, R2 retention under per-user prefix, Sarvam STT (`services/stt.ts`), `voiceNotes` row with transcript/locale/provider/duration, imports row `{transcript, voiceNoteId}` envelope → existing Gemini extraction; worker job voice branch links recipe↔note (+ fixed `completed`→`ready` status-vocab bug); mobile `app/recipe/voice.tsx` recorder (expo-audio, permission flow, live timer, auto-stop at cap) → Imports tab; 402 → paywall
- [x] **T016** [US1] Billing shell: `components/PaywallSheet.tsx` — PRD §8 plans verbatim from public `/billing/plans`, monthly/yearly term toggle, `paywall_shown{trigger}` analytics; wired on 402 in share-intent (`trigger=import`) + voice (`trigger=voice_note`); **webhook hardening** — RevenueCat bearer auth + Razorpay HMAC-SHA256-over-raw-body via WebCrypto, fail-closed when secrets unset, both proven by 8 new tests. *Remaining: RevenueCat/Razorpay purchase rails inside PaywallSheet CTA (needs store credentials)*

**Checkpoint**: US1 acceptance `docs/01:109` passes on device farm

---

## Phase 4: User Story 2 — Live Cooking Partner (P1) 🎯 Flagship

**Goal**: From any recipe, `Start Cooking Partner` → mic always, camera optional, task list is the AI state, timers, end/auto-end — “exactly like Gemini Live” `docs/01:203`.

**Independent Test**: 5-recipe guided cook suite advances with one substitution replan; barge-in ≤1.5s p50; voice-only with camera denied; kill mid-session → `Resume session?` restores exact task; auto-end ≤30s after last task.

- [ ] **T017** [US2] Session lifecycle: `apps/api/src/routes/partner.ts:25` livekit room + Gemini ephemeral token mint `apps/api/src/services/partnerSession.ts`, `apps/mobile/lib/livekit.ts` RN SDK wiring, `apps/mobile/app/partner/setup.tsx:72` servings/camera/language gate `PLANS[visionMode]` (FR-3.1, 3.2 setup)
- [ ] **T018** [US2] Live loop: `packages/ai/prompts/partnerSystem.ts` `docs/09:426` one-instruction-at-a-time, barge-in, `SubtitleOverlay.tsx` white 70% scrim `docs/11:489`, `TimerPill.tsx` + `expo-notifications` persistent + `expo-keep-awake` locked-screen (FR-3.2, 3.3, 3.8, 3.12) — dark forced `docs/11:720`
- [ ] **T019** [US2] Task engine: recipe→tasks compiler `docs/09:171` (prep/ingredient_addition/process/timer DAG), completion confidence `user 1.0/timer 0.9/vision 0.7`, `apps/mobile/components/TaskListItem.tsx` herb tick 180ms `docs/11:488` + `POST /sessions/:id/tasks/:taskId` Realtime `partner:{sessionId}` `docs/06:337` (FR-3.7)
- [ ] **T020** [US2] Resilience D3: `apps/workers` LiveKit Agents supervisor `docs/09:106` sliding-window 5min/70% compression, resumption token 2h, `GoAway` rotate 9-min WebSocket, local PowerSync task+timer+handle persistence, minutes warning at 2min (FR-3.10)
- [ ] **T021** [US2] Vision + replan: `apps/workers/trigger/visionDiff.job.ts:29` 1 FPS → Gemini Flash expectedState vs ref video timeline `docs/09:76`, `replanTasks` `packages/ai/prompts/replan.ts` quantity ratio + technique delta + allergen `docs/09:491`, `POST /sessions/:id/events` `replan` log (FR-3.4, 3.5)
- [ ] **T022** [US2] Own-recipe inference + safety: `docs/09:426` guessed tasks `inferred:true`, kitchen-safety guardrails `docs/09:716`, summary `sessionSummary.job.ts:48` → `memories` + pantry-decrement prompt (FR-3.6, 3.11, 3.13)

**Checkpoint**: Partner acceptance `docs/01:164` + `docs/09:698` live-session harness nightly

---

## Phase 5: User Story 3 — Ask Choply + Memory + Languages (P2)

**Goal**: Food-only chat that fetches the web and your past cooks, in your language — the “ask Choply” habit + 2-yr recall `docs/01:291`.

**Independent Test**: Known dish → cited proposal `≥1` source `≤15s p95`; off-topic `write poem about taxes` → 1-turn refusal no tools; seeded 2-yr cook recalled top-3 with name+timestamp; switch to Tamil → no layout break.

- [ ] **T023** [P] [US3] Discovery: `apps/api/src/routes/discovery.ts:76` real `web_search/fetch_page/social_fetch/youtube_transcript` via SSRF-guarded fetcher, `packages/ai/prompts/discoverySystem.ts` food-scope +  refusal `docs/09:380`, `SourceCard.tsx` + `ProposalCard.tsx` `docs/11:510`, `Add to library` cap, SSE `token/sources/proposal/done` `docs/06:337` + `apps/mobile/app/ai/chat/[id].tsx:10` stream (FR-2.1-2.6)
- [ ] **T024** [P] [US3] Memory: `packages/db/src/schema/memory.ts:19` HNSW already, `apps/workers/trigger/memoryEmbed.job.ts:24` `text-embedding-3-large` embed, `POST /memories/recall` `apps/api/src/routes/memory.ts:60` replace lexical fallback with `embedding <=> $1` + re-rank `0.55*sim+0.25*recency`, `apps/mobile/app/memory/index.tsx:89` browse/edit/toggles/wipe, plan retention tombstones (FR-11.1-11.4)
- [ ] **T025** [US3] i18n: `packages/shared/src/i18n/*.json` 16 locales `docs/11:283` Fraunces/Inter/Mukta, `apps/mobile/lib/i18n/index.ts:24` locale detector + RTL, `ingredients` `ingredient_names` canonical seed 500, `units.ts:34` `katori/tsp/tbsp` already done → wire pantry/shopping/AI speech localized (FR-9.1-9.4)

**Checkpoint**: Discovery + memory eval `packages/ai/evals/discovery.eval.ts` + `memory_recall` CI

---

## Phase 6: User Story 4 — Operate: Pantry + Calendar + Agents + Commerce (P2)

**Goal**: Meal-planned pantry that shops for you — the Operate pillar, minus regulated auto-buy `docs/12:113`.

**Independent Test**: 3-recipe cart draft 60% pantry overlap `≤45s`; reminder fires with app killed; expired-on-planned-date flags; 50-recipe scaling QA sane.

- [ ] **T026** [P] [US4] Pantry deep: `apps/api/src/routes/pantry.ts:189` views already fixed — add `POST /pantry/from-voice` (share STT), receipt photo `visionDiff` parse, `expirySweep.job.ts:43` nightly `exp < today → expired` + `warningDays` `docs/03` (FR-8.1-8.6) + `apps/mobile/app/pantry/add.tsx:53` modes + `item/[id].tsx`
- [ ] **T027** [P] [US4] Calendar: `apps/api/src/routes/calendar.ts:32` drag `POST /move` already — add local scheduled notifications `expo-notifications` morning+1h fallback `reminderDispatch.job.ts:35` fallback, `inventory-check` already fixed (FR-5.1-5.5), `apps/mobile/app/calendar/index.tsx:59` month dots `docs/11:532`
- [ ] **T028** [P] [US4] Serving: `POST /scale` already — add `servingPrediction` `docs/09:171` heuristics `2 omelets→2 people`, bulk `×20` batching advice (FR-10.1-10.3) `packages/shared/src/utils/units.ts:34` rounding
- [ ] **T029** [US4] Agents: wire `packages/ai/agents/` `docs/03:121` Mastra + `apps/api/src/mcp/` tool servers shared Live+agents `docs/04:22`, `apps/mobile/app/(tabs)/agents.tsx:59` + `agents/[type].tsx:10` + `run/[id].tsx` confirm-before-act suspend/resume `workspaceRole`, `Run History` `FR-4.9`, caps per plan (FR-4.1-4.9) — Nutrition first, then Budget/Learning/Improvement/Event/Kitchen; shopping draft phase D11-1 deep links

**Checkpoint**: `agent_run{shopping} ≤45s` + calendar `08-User-Flows.md:294` walkthrough recorded

---

## Phase 7: User Story 5 — Share + Workspaces + Community (P3) 🎯 Team revenue

**Goal**: Virality + B2B — encrypted sharing, RBAC workspaces, channels — enables `₹2,499/mo Team` `docs/01:332`.

**Independent Test**: DB dump contains zero plaintext vault bodies; share link revoked → `410 LINK_REVOKED`; invite + join-request both deliver push+inbox on both accept *and* decline; Member cannot write (proven by RLS test); removed member loses workspace data after key rotation.

- [ ] **T030** [P] [US5] Vault: `apps/mobile/lib/crypto.ts` `react-native-libsodium` KEK Argon2id `OPSLIMIT_MODERATE` + UMK/identity + per-collection DEK + per-recipe RCK `XChaCha20-Poly1305` `docs/10:107`, `userPublicKeys/userKeyBackups/recipeKeyEnvelopes` `sharing.ts:66` already — add `wrapped_umk` flow, 64-digit phrase `vault-setup.tsx:10`, restore, `plaintext→vault` migration `docs/10:199` (FR-6.3/6.5, `docs/10:189` copy verbatim)
- [ ] **T031** [P] [US5] Sharing + Cook Together: `sharing.ts:105` public `GET /r/:token` fragment-RCK `docs/10:165` CSP `docs/10:476`, per-link permission/expiry/revoke `docs/06:479`, `apps/mobile/app/recipe/share.tsx:70` + `cook-togetherSessions` `packages/db/src/schema/sharing.ts:55` Realtime `cook:{id}` tasks/timers only (FR-6.1/6.2/6.4)
- [ ] **T032** [P] [US5] Workspaces: finish `workspaces.ts:18` (seat `for update` TX, audit writes `docs/10:294`), `apps/mobile/app/workspaces/**` CRUD+members+roles+audit, `apps/mobile/app/inbox/index.tsx:89` dual push+inbox for every resolve (both parties) `docs/08:408`, key rotation on removal `docs/10:178` re-wrap envelopes (FR-7.1-7.7)
- [ ] **T033** [P] [US5] Community + Kitchen Mgmt Team: `community.ts:15` channels already — add moderation `reports` queue `FR-12.4`, `channels/[id].tsx:129` `Add to my recipes` cap check, `FR-12.1-12.5` `channelMembers` approval for private channel, `Kitchen Management` Team tier prep lists/par levels (FR-4.8 Team), Enterprise audit 1-7yr partition

**Checkpoint**: `docs/05:487` entitlement + `docs/10:294` RLS pen tests pass, M5 exit `docs/12:155` checklist signed, enable PITR `docs/10:554` before Team flag on

---

## Phase N: Polish & Cross-Cutting Concerns

- [ ] **T034** `apps/mobile/app/settings/billing.tsx:70` + `packages/shared/constants/pricing.ts` year saves badge `docs/11:554`, minute add-ons `₹99/+60` `docs/01:48`, `MinuteMeter.tsx` `docs/11:557`
- [ ] **T035** `packages/config/tailwind-preset.ts:214` NativeWind 4.2 migration + dark-hero `docs/11:58` Live session forced-dark `docs/11:720`, `expo-font` Fraunces/Inter/Mukta loading `docs/11:296`
- [ ] **T036** Web viewer `choply.app/r/{token}` Cloudflare Pages + CSP `docs/10:476` fragment never in `fetch/sendBeacon` (Sentry `beforeSend` strips hash) + watermark `FR-6.4`
- [ ] **T037** Payment hardening: `RevenueCat` webhook `Authorization` header + `Razorpay` HMAC `docs/10:421`, `billingEvents` dedupe already `billing.ts:46`, mandate `₹15k` cap `apps/api/src/routes/me.ts:137` already + pre-debit push
- [ ] **T038** Push: `apps/workers/bullmq/notifications.worker.ts:34` Expo Push FCM/APNs + local scheduled fallbacks `docs/08:520` routing table, quiet hours 22-07 except timers/sessions
- [ ] **T039** [P] CI: `gitleaks`/`semgrep`/`pnpm audit` + `zod-coverage` + RLS-coverage check `docs/10:542` + plan-sync guard `T002`
- [ ] **T040** Docs: `docs/` → `apps/mobile/docs` copy already per `docs/00-README.md:32` — add `AGENTS.md:490` reminder, keep `07-File-Structure.md:484` import boundaries in `eslint` `no-restricted-imports`

**Final gate**: 0 missing FRs, `docs/12:294` KPI tiles (north-star weekly Partner cooks, crash-free ≥99.7%, p50 voice ≤1.2s) wired to PostHog + Postgres materialized views

---

## Dependencies & Execution Order

- **T002-T010** before any story (Foundational blocks).
- Stories can then parallelize: B(Capture) and C(Partner) are orthogonal to D/E/F — run B then C sequentially, D/E/F in parallel after C if staffed.
- Within a story: worker → API → mobile `features/` hook → screen → E2E `Maestro`.
- Single engineer (this repo): deliver `T004→T010` → `T011→T016` → `T017→T022` → `T023→T028` → `T029→T033` → polish. Each checkpoint is a shippable milestone (`docs/12:28` M0-M5).

## Parallel Example

```bash
# Phase 2 in parallel:
Task T004 RLS personal.sql + T008 PowerSync + T009 tokens
# Phase 3 US1 in parallel:
Task T011 shareIntent + T012 library + T013 fetchers/gemini
```

## Implementation Strategy — MVP first

1. **This session**: close T004-T010 + T011-T016 (foundations + capture) — already `typecheck` green, `7500 LOC` built.
2. Next sessions: C(Partner) then F(Vault/B2B) — the two hard gates for B2C and B2B revenue.
3. Each increment is independently demoable (`docs/12:294` demo: capture → cook → paywall).
