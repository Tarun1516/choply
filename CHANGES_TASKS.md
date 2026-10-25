# changes.md Implementation Tasks

All ten approved changes, in the §12 order. Every item is implemented and
verified in the working tree.

## Pricing ladder (items 1+2 — one commit, CI-guarded)

- [x] AI Pro+ monthly ₹699 → ₹899; yearly ₹5,999 → ₹7,999 (`pricing.ts`)
- [x] AI Pro+ partner minutes 1,000 → 250 (`plans.ts`)
- [x] Free 30 → 5 · Pro 180 → 60 · Team 300 → 100 per seat (`plans.ts`)
- [x] Free vision trial reframed as first 2 of the 5 minutes (one cap; `FREE_VISION_TRIAL_MINUTES`)
- [x] PRD §8/§9 + FOUNDER_CONTEXT.md updated; `check-handbook-sync` passes
- [x] Tests: billing contracts (899/7999), usage caps 5/60/250/100

## Mode enum → switching → modal (items 3+4+5)

- [x] `frameMode` column + shared enum (continuous/ondemand/phase_auto), default phase_auto
- [x] `POST /partner/sessions` accepts `frameMode`; no pixels persisted
- [x] `PATCH /partner/sessions/:id/frame-mode` mid-session (validates enum, active state, ownership), no LiveKit reconnect
- [x] Client toggle sends PATCH, debounced ≥5s, in-stream (room id unchanged)
- [x] Every switch logged to `session_events` (`frame_mode_change` with from/to/atMinutes) and return projected minutes
- [x] One-time `PartnerModeSheet` before first session (account-keyed), three fixed names, real-minutes projections, "You can change this any time while cooking", dismissal → phase_auto
- [x] Persist `lastFrameMode` + `hasSeenModeSheet` per account

## Cost visibility (item 6)

- [x] `PARTNER_COST` constant in exactly one place (`partnerCost.ts`), imported not duplicated
- [x] Quota burn 1.6×/1.0×/0.7×; `quotaBurnFor` never 0/negative
- [x] `minutesConsumed` records quota units; `costUsd` records real spend (auditable margin)
- [x] Session response includes `minutesRemaining`, `quotaBurnRate`, `estimatedRealMinutesRemaining`
- [x] `SessionCostHud` shows used/remaining + live burn rate, updated on switch and ≥30s; amber at 20%

## Phase routing (item 10)

- [x] `phase_auto` routes by session-task/timer state (waiting 10s cadence, active 1 FPS, qa text/audio)
- [x] 5s hysteresis, `phase_change` events with `{from,to,taskId}`
- [x] User-selected continuous/ondemand disables auto-routing (override wins)
- [x] HUD copy explains quieter phases ("I'll check back in 10 minutes")

## Import (items 7+8)

- [x] Video-first pipeline: fetch → Gemini video understanding → schema-constrained Recipe; screenshot/text fallbacks
- [x] Null quantities preserved (`quantity: null`) — review UI shows chips, never zeros
- [x] Import confidence surfaced per field
- [x] Title = source video title after noise-stripping; `titleSource` video/generated/user; user edit flips to user and is never overwritten on re-import
- [x] Encrypted titles stay encrypted (vault invariant)
- [x] Tests: `recipeTitleSource.test.ts`; video fallback paths

## Recovery-phrase policy (item 9)

- [x] Setup requires re-entering 3 randomly chosen groups before proceeding (no skip)
- [x] Nag on days 1/3/7 after enablement (account-keyed, dismissible permanently after confirmation)
- [x] Recovery flow surfaces the honest copy ("We can't recover these recipes — not even Choply can read them…") with no recovery-implying support ticket
- [x] No key escrow added; no new endpoint accepts key material; existing no-key-material CI guard stays green

## Guard

- [x] `scripts/check-handbook-sync.ts` passes
- [x] No code path writes camera frame bytes (privacy invariant) — asserted by P0-4/partner tests
