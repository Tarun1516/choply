# Choply — Close-the-Gaps Implementation Plan

**Branch**: `choply-gaps` | **Date**: 2026-08-22 | **Spec**: `requirements/plain_requirements.md` + `docs/01-PRD.md` (75 FRs, 12 pillars)

**Input**: Gap report 2026-08-22 — **31.4% built / 68.6% missing** (23.5/75 FR-equivalents). 6 `typecheck` green, `7500 LOC` total, median mobile screen `10 LOC` placeholder.

**Goal**: Take the repo from `31% → 100%` so every PRD FR, entitlement cell in §9, and NFR in §10 is live, tested, and paywall-enforced. End state: `pnpm typecheck && pnpm test` green, all 75 FRs have both API and mobile paths, RLS on every table, vault ciphertext-only.

## Summary

The fastest path is not “rewrite” but “fill the skeleton in roadmap order M0→M6” (`docs/12-Development-Roadmap.md:20`). The skeleton already respects `docs/07-File-Structure.md:3` (Turborepo + pnpm, `apps/mobile` Expo 57, `apps/api` Hono, `packages/shared` Zod, `packages/db` Drizzle). We add the missing vertical slices — RLS + offline first, then F1 capture, then F3 Partner (the flagship), then AI surface, then agents/calendar/pantry, then vault/B2B/community — each behind its existing route/screen so no re-architecture.

On top of the 75 FRs the cross-cutting invariants are gating: **entitlement metering must write `usage_counters` atomically** (`docs/05-Data-Model.md:487`), **RLS is the second enforcement layer** (`docs/10-Security-RBAC-E2E.md:294`), **ingestion SSRF guards** (`docs/10:459`), **vault KEK→UMK→DEK→RCK** (`docs/10:107`).

## Technical Context

**Language/Version**: TypeScript 5.6 strict, Node ≥20, pnpm 9

**Primary Dependencies**: Expo 57 + Expo Router + NativeWind, Hono 4.6 on Cloudflare Workers, Supabase (Postgres16+Auth+Realtime+Storage+pgvector), Drizzle 0.36, PowerSync, Trigger.dev v3, BullMQ+Upstash Redis, Gemini 2.5/3 Flash + Live, LiveKit Cloud, `react-native-libsodium`, RevenueCat + Razorpay, `i18next`, Sentry+PostHog

**Storage**: Supabase Postgres (Mumbai), `vector(3072)` pgvector HNSW, Cloudflare R2, PowerSync SQLite on device

**Testing**: Vitest 2.1 (`packages/shared` 23 tests, `apps/api` 15 contract tests today), Maestro E2E (from M1), pgTAP RLS suite (from M5), AI eval golden sets `packages/ai/evals` (from M1)

**Target Platform**: iOS 15+ / Android 10+ (single RN codebase), Hono edge API `api.choply.app`, Trigger/BullMQ workers

**Project Type**: Mobile + API + workers (monorepo)

**Performance Goals**: cold start ≤2.5s p50, library search ≤300ms local, Partner voice round-trip p50 ≤1.2s p95 ≤2.5s, share→ready 60s p95, extraction ≥90% field accuracy

**Constraints**: offline-first (PRD §10: LWW per field, vault search client-side), media never hairpins through API (DTLS-SRTP LiveKit↔Gemini), per-plan hard caps fail-closed (`402 ENTITLEMENT_LIMIT` → paywall, never silent cutoff), DPDP/GDPR 30-day purge

**Scale/Scope**: 75 FRs, 13 docs, ~50 screens, 18 API domains, 7 agent types, 16 locales, 100K MAU headroom on $100-150/mo infra (`docs/03-Tech-Stack.md:116`)

## Constitution Check

No constitution at `*.specify/memory/constitution.md` is populated — template only. Derived gates (handbook is the constitution per `docs/00-README.md:37`):

- Locked stack D1-D12 (`docs/03-Tech-Stack.md:184`) — PASS, no ADR changes in this plan.
- Single source of truth: `packages/shared/constants/plans.ts:50` must mirror PRD §9 — PASS, `check-handbook-sync` will be added.
- Vault: server never sees plaintext — PASS, libsodium envelope only.
- FR traceability: every PR title references `FR-x.y` — PASS, enforced in tasks.

## Project Structure

### Documentation (this feature)

```text
specs/choply-gaps/
├── plan.md              # this file
├── tasks.md             # 72 tasks grouped by phase/story
└── spec.md              # 12 pillars as user stories (P1-P3) — to be generated
```

### Source Code (repository root — matches docs/07-File-Structure.md:10)

```text
apps/mobile/
  app/(auth)/, (tabs)/, recipe/, partner/, ai/, agents/, calendar/, pantry/, workspaces/, channels/, inbox/, memory/, settings/
  components/ui/ + RecipeCard, TaskListItem, SubtitleOverlay, AgentCard, etc.
  features/{auth,import,recipes,discovery,partner,agents,shopping,pantry,calendar,sharing,workspaces,inbox,memory,community,billing}/
  lib/{supabase,api,powersync,livekit,crypto,notifications,shareIntent,analytics,sentry,i18n,theme}/
apps/api/src/
  routes/{auth,me,recipes,imports,discovery,partner,agents,shopping,pantry,calendar,sharing,workspaces,inbox,memory,community,billing}.ts
  middleware/{requestId,rateLimit,auth,workspaceRole,entitlement,idempotency,validate,errors}.ts
  services/{importPipeline,partnerSession,agentRunner,pantryService,calendarService,sharingService,workspaceService,memoryService,billingService,notificationService}.ts
  mcp/{server,recipeTools,pantryTools,cartTools,calendarTools,memoryTools}.ts
  realtime/{livekit,sse,supabaseRealtime}.ts
  webhooks/{revenuecat,razorpay,trigger}.ts
packages/db/
  schema/{users,recipes,imports,discovery,partner,agents,shopping,pantry,calendar,sharing,workspaces,inbox,memory,community,billing,ingredients}.ts
  rls/{personal.sql,workspaces.sql,public.sql}
  seed/{ingredients.ts,plans.ts}
packages/shared/
  constants/{plans,pricing,limits,errorCodes}.ts
  schemas/{recipe,requests,pantry,agents,workspace}.ts
  i18n/{en,hi,ta,te,bn,mr,kn,ml,gu,pa,es,fr,de,pt,ar,ja}.json
  utils/{units,cursor,time,result}.ts
packages/ai/
  prompts/{discoverySystem,partnerSystem,extractionSchema,shoppingAgent,...}.ts
  agents/{shopping,nutrition,budget,learning,recipeImprovement,eventPlanning,kitchenManagement}.ts
  tools/, memory/, evals/
packages/config/
  src/theme/{tokens.ts,preset.ts}
apps/workers/
  trigger/{extractRecipe,visionDiff,sessionSummary,memoryEmbed,reminderDispatch,expirySweep,groceryPriceRefresh}.job.ts
  bullmq/{notifications,fanout}.worker.ts
```

**Structure Decision**: Keep `07-File-Structure.md` exactly — no new top-level dirs, only fill stubs.

## Phases (dependency-ordered, each ends with a checkpoint)

| Phase | Maps to | FRs closed | Checkpoint |
|---|---|---|---|
| **A Foundations** | M0 | Entitlement metering, RLS, PowerSync, tokens, vault skeleton | `pnpm test` + RLS suite green, offline write queues |
| **B Capture** | M1 | FR-1.1-1.8, F10 scaling | Share Instagram Reel → recipe ≤60s p95, 90s Hindi voice note, airplane-mode read |
| **C Partner** | M2 | FR-3.1-3.13 | 5-recipe guided cook suite, barge-in ≤1.5s, kill→resume, dark session |
| **D Discovery/Memory/i18n** | M3 | FR-2.1-2.6, FR-11.1-11.4, FR-9.1-9.4 | Cited proposal ≤15s, off-topic refusal 1 turn, 2-yr recall top-3, Tamil switch no break |
| **E Agents/Pantry/Calendar** | M4 | FR-4.1-4.9, FR-8.1-8.6, FR-5.1-5.5, FR-10 | Cart draft ≤45s with 60% pantry overlap, reminders with app killed, scaling QA 50 recipes |
| **F Vault/B2B/Community** | M5 | FR-6.1-6.5, FR-7.1-7.7, FR-12.1-12.5 | DB dump ciphertext-only, share link 410 on revoke, invite dual push+inbox both outcomes, Member cannot write (RLS proves) |

## Complexity Tracking

No new ADR required. The only deliberate complexity is **libsodium envelope + RCK indirection** (`docs/10:122`) — accepted because sharing a single recipe must not leak the collection DEK and rotation must re-wrap envelopes not bodies. All other choices are buy-before-build (Supabase, PowerSync, LiveKit, Trigger.dev).
