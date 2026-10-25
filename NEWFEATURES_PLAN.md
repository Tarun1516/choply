# new_features.md Implementation Plan — Tier 2 + Tier 3

> Status: **implemented and verified** 2026-10-25 (working tree).
> All 11 features (NF1–NF8, B1–B3) are built and wired; this document maps
> each to its schema, routes, mobile surface, entitlement gate, and tests.

## Verification summary

| Check | Result |
|---|---|
| `tsc --noEmit` apps/api + apps/mobile + apps/workers | ✅ 0 errors |
| `vitest` api (589) + mobile (555) + shared (187) | ✅ all pass |
| `scripts/check-handbook-sync.ts` (plans ↔ PRD §9) | ✅ passes |
| `check-spacing` / `check-zod-coverage` | ✅ pass |

## Feature-by-feature status

| ID | Feature | Status | Where |
|---|---|---|---|
| NF1 | Cook-with-the-video synced mode | ✅ done | `components/SyncedRecipeVideo.tsx` seeks to `recipe_steps.referenceTimestampS` on task change, replay-step loop; server-gated `POST /partner/sessions/:id/video-events`; toggle gated by `visionMode`; analytics `partner_video_sync_used`/`partner_step_replayed`. Note: spec's `startSec`/`endSec` columns are implemented as one `reference_timestamp_s` column (next-step timestamp bounds the segment) — functionality equivalent, column shape differs |
| NF2 | Heirloom capture | ✅ done | `heirloom_recordings` table; `routes/heirlooms.ts` (create/idempotent, audio upload, status, confirm→recipe, playback signed, reprocess); STT chunked + LLM structure to proposal (`ai_proposals`, `kind='heirloom_transcription'`); mobile capture + review screens; original audio attached as `recipe_media.kind='original_recording'` |
| NF3 | Savings receipt | ✅ done | `savings_snapshots`; `routes/savings.ts` (current/history, Pro-gated PDF via pdf.ts, refresh recompute); monthly Trigger.dev aggregation; Home card + history + paywall reading same endpoint; analytics events |
| NF4 | Cooking IQ | ✅ done | `technique_stats` recomputed at session finalize; `services/techniqueStats.ts`; insight memory rows (`technique_insight` + embedding), recall-indexed; `routes/cookingIq.ts` Pro-gated stats, AI Pro+ insights; mobile cooking-iq screen; weekly-digest template |
| NF5 | Community substitution graph | ✅ done | `substitutions` + `substitution_votes` tables; replan queries graph before LLM (logged to `session_events`); contribute → pending, moderation via console bearer; free daily `substitutionLookups` cap; `routes/substitutions.ts` + browse UI |
| NF6 | Creator monetization + cook-alongs | ✅ done | `creator_profiles/products/purchases/earnings`; `routes/creator.ts` (apply, admin approve, products, Razorpay verify→credit idempotent, earnings ledger); Phase B cook-along fork path reuses `/partner/sessions/:id/fork` + `cook_along_events`; mobile storefront/purchases |
| NF7 | Health guardian profiles | ✅ done | `dietary_profiles`; `routes/dietary.ts` (CRUD + evaluate); enforcement on discovery cards, partner-session context snapshot, replan double-confirm for fatal/moderate, shopping carts; mobile manager + "safe for" chips; caps in plans.ts (`dietaryProfiles`) |
| NF8 | Budget meal-plan optimizer | ✅ done | agent type `meal_plan_optimizer` + `agentCaps` (Pro 4/mo, AI Pro+ unlimited); toolset incl. dietary reads; calendar "plan" mode proposes week plan; confirm-before-act; runs logged to `agent_runs` |
| B1 | Cloud-kitchen consistency | ✅ done | `organizations`/`organization_members`/`organization_outlets` (b2b.ts); `session_compliance` computed at finalize (numeric aggregates only); workspace-gated compliance reads; E2E invariant (server holds envelopes + aggregates, never plaintext steps) |
| B2 | Dish costing + ops dashboard | ✅ done | `dish_cost_snapshots` from session decrements × `pantry_items.purchasePriceINR`; `routes/ops.ts` rollups + exports; mobile ops dashboard (compliance/costs tabs); per-serving math; unpriced items flagged, never silently zero |
| B3 | Enterprise plumbing completion | ✅ done | `/v1/health` status endpoint; SAML/SCIM (existing, with test gates); invoice PDF already renders GSTIN + CGST/SGST vs IGST split; audit retention/config; cert pinning + Sentry |

## Mobile surfaces (all present)

`app/heirloom/index.tsx` · `app/savings/index.tsx` · `app/cooking-iq/index.tsx`
· `app/substitutions/index.tsx` · `app/dietary/index.tsx` · `app/creator/index.tsx`
· `app/ops/index.tsx` · `app/(tabs)/calendar.tsx` (plan mode) ·
`components/SyncedRecipeVideo.tsx` · `app/settings/vault.tsx` (nag UI).

## Entitlement gates (all synced with PRD §9)

- Plans matrix + `agentCaps` updated for all five tiers; `check-handbook-sync` passes.
- Metered counters: `substitutionLookupsCount`, `heirloomCount` (usage_counters columns),
  `dietaryProfiles` cap, savings PDF gating, ops dashboard Team/Enterprise.

## Test coverage

- `newFeaturesContract.test.ts` — NF3/NF7/NF5/NF6/B1–B2/NF4 route + entitlement shapes.
- `substitutionReplan.test.ts` — NF5 graph hit + LLM fallback.
- `partnerFrameMode.test.ts` — frame modes + video events.
- Mobile `analyticsCoverage.test.ts`, `partnerMode.test.ts`, `recipeTags.test.ts`.
- Billing/usage suites cover the shared metering + plan caps.

## Deviations from the spec (verified, minimal)

1. **NF1** uses `reference_timestamp_s` (per-step single timestamp) instead of
   `startSec`/`endSec` columns; segment replay is seek-based. If exact
   start/end bounds are later required for multi-segment replay, add the two
   columns and backfill in the import stack.
2. **DoD marketing step** (`requirements/plain_requirements.md` pricing tables)
   — not updated; recommend a one-paragraph entry per user-visible feature.
3. Some route tests live in the umbrella `newFeaturesContract.test.ts` rather
   than per-domain files; coverage is present, structure differs.
