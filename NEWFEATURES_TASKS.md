# new_features.md Implementation Tasks

Build order per §5 (NF3 → NF7 → NF1 → NF2 → NF4 → NF5 → NF8 → NF6 → B1 →
B2 → B3). Every feature is implemented in the working tree; checkboxes mark
done + verified.

## Tier 2

- [x] **NF3 Savings receipt** — `savings_snapshots` + monthly Trigger.dev job; GET /me/savings (history + PDF Pro-gated); Home card; analytics `savings_card_viewed`/`savings_pdf_exported`
- [x] **NF7 Health guardian** — `dietary_profiles` + cap; discovery warn chip, session context injection, replan double-confirm (fatal/moderate), cart warnings; mobile profile manager + per-member chips; `guardian_check` analytics
- [x] **NF1 Cook-with-the-video** — `SyncedRecipeVideo` bound to active task, seeks `referenceTimestampS`, replay-step loop, `visionMode`-gated toggle; `POST /partner/sessions/:id/video-events`; analytics events
- [x] **NF2 Heirloom capture** — `heirloom_recordings` (status machine), chunks STT → structured proposal in speaker's language, confirm → recipe (+ optional vault envelope), signed audio playback; caps via `heirloomCount`; analytics events
- [x] **NF4 Cooking IQ** — `technique_stats` recompute at finalize; insight memory rows (`technique_insight` + embedding) on ≥3rd cook; Pro stats vs AI Pro+ insights; mobile cooking-iq screen; weekly-digest template
- [x] **NF5 Community substitution graph** — substitutions + votes tables; replan graph-first with `session_events` source log; contribute → pending + moderation; free daily cap; browse UI
- [x] **NF8 Budget meal-plan optimizer** — `meal_plan_optimizer` agent + caps; calendar plan mode proposal card; confirm-before-act; runs logged with tool calls; NF7 profile constraints respected
- [x] **NF6 Creator monetization + cook-alongs** — creator ledger (profiles/products/purchases/earnings), admin approve, Razorpay purchase idempotency; Phase B cook-alongs via fork; mobile storefront/purchases

## Tier 3

- [x] **B1 Cloud-kitchen consistency** — `organizations`/members/outlets; `session_compliance` numeric aggregates at finalize; workspace-gated dashboard reads (RBAC); E2E invariant test (no plaintext steps at rest)
- [x] **B2 Dish costing + ops dashboard** — `dish_cost_snapshots` (priced decrements, flagged unpriced items); rollups + exports; mobile ops dashboard; analytics events
- [x] **B3 Enterprise plumbing completion** — `/v1/health`; SAML/SCIM integration gates; invoice PDF tax split verified; audit retention/cert pinning/Sentry docs

## Cross-cutting DoD

- [x] DB migrations + RLS + typecheck + tests green (api 589 / mobile 555 / shared 187)
- [x] Entitlement additions synced plans.ts ↔ PRD §9 (`check-handbook-sync` passes)
- [x] Analytics events wired (`ANALYTICS_EVENTS`)
- [x] Privacy invariants hold: no frame bytes stored; vault content server-side envelopes only; media served via short-lived signed tokens
- [ ] `requirements/plain_requirements.md` pricing-table entries per user-visible feature (recommended follow-up)
