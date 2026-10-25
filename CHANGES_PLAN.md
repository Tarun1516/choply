# changes.md Implementation Plan — 10 approved product decisions

> Status: **implemented and verified** 2026-10-25 (working tree).
> All ten decisions are already built; this document maps each to its
> implementation and the verification that closes it.

## Verification summary

| Check | Result |
|---|---|
| `tsc --noEmit` apps/api + apps/mobile + apps/workers | ✅ 0 errors |
| `vitest` apps/api (589) + apps/mobile (555) + shared (187) | ✅ all pass |
| `scripts/check-handbook-sync.ts` (PRD ↔ plans.ts) | ✅ passes |
| `scripts/check-spacing.ts` / `check-zod-coverage.ts` | ✅ pass |

## Item-by-item status

| Item | Decision | Status | Where |
|---|---|---|---|
| 1 | AI Pro+ → ₹899 / ₹7,999, 250 partner minutes | ✅ done | `pricing.ts` (899/7999), `plans.ts` (250), PRD §8/§9 + FOUNDER_CONTEXT updated; `check-handbook-sync` green |
| 2 | Full ladder: Free 5 · Pro 60 · AI Pro+ 250 · Team 100; Free vision trial = first 2 of the 5 minutes (one cap) | ✅ done | `plans.ts` caps; `partnerCost.ts` `FREE_VISION_TRIAL_MINUTES = 2`; enforced in `routes/partner.ts` (camera-rate trial, spent-trial blocks); PRD/FOUNDER_CONTEXT updated |
| 3 | Dual capture modes (continuous 1 FPS + on-demand), `phase_auto` default | ✅ done | `frameMode` column (`db/schema/partner.ts`, migration 0027); enum in shared; `POST /partner/sessions` accepts `frameMode`; `FRAME_INTERVAL_MS` in `partnerCost.ts` |
| 4 | Mid-session switching (PATCH), ≥5s debounce, `frame_mode_change` event, projected-minutes recompute | ✅ done | `PATCH /partner/sessions/:id/frame-mode` (partner.ts:389); client `MODE_SWITCH_MIN_INTERVAL_MS = 5000`; events logged to `session_events`; PATCH returns `quotaProjection` |
| 5 | One-time mode sheet (first session only, account-keyed, "Watch closely/Balanced/Save minutes", real-minutes shown, dismissal → phase_auto) | ✅ done | `components/PartnerModeSheet.tsx` (uses `fetchMinutesBalance` projections); `lib/partnerMode.ts` persists `hasSeenModeSheet` + `lastFrameMode` account-keyed |
| 6 | Cost HUD + quota burn 1.6×/1.0×/0.7×; minutes_consumed = quota units, cost_usd = real spend | ✅ done | `constants/partnerCost.ts` (single definition, imported everywhere); `components/SessionCostHud.tsx` (minutes used/remaining, burn rate, amber at 20%); session response exposes `minutesRemaining`/`quotaBurnRate`/`estimatedRealMinutesRemaining`; `consumePartnerQuota` charges `realMinutes × burn` |
| 7 | Video-first import (fallback to screenshot/text), null quantities valid, import-confidence surfaced | ✅ done | `workers/trigger/extractRecipe.job.ts` (download → Gemini video understanding → fallback path); `quantity: i.qty != null ? String(i.qty) : null`; per-field confidence on review list (`routes/imports.ts`) |
| 8 | Recipe title = source video title, `titleSource` ('video'/'generated'/'user'), vault-encrypted titles honored | ✅ done | `title_source` column (migration 0027); `chooseTitle(sourceTitle, extracted.title)` in extractRecipe job; user edits flip to 'user'; tested in `recipeTitleSource.test.ts` |
| 9 | Recovery-phrase policy: re-enter 3 groups at setup; days 1/3/7 nag; honest last-resort copy; no key escrow; no key material on wire | ✅ done | `vault-setup.tsx` re-enter confirm; `lib/vaultNag.ts` day 1/3/7 account-keyed nag (surfaces in settings/vault); `vault-recover.tsx` uses `unrecoverableCopy` string; `POST /me/keys/recovery-check` proof-only; CI guards no key material |
| 10 | Phase-based routing (`phase_auto`): waiting/active/qa cadences, 5s hysteresis, `phase_change` events, user override wins | ✅ done | `partnerCost.ts` (`PHASE_HYSTERESIS_MS`, `WAITING_PHASE_MIN_TIMER_MS`, waiting cadence 10s); partner route emits `phase_change` with `{from,to,taskId}` and computes blended cadence; session HUD carries `phase_auto` copy; `partnerFrameMode.test.ts` |
| 11 | Test plan | ✅ done | `partnerFrameMode.test.ts`, `recipeTitleSource.test.ts`, `usage.test.ts`, billing contracts/usage suites, mobile `partnerMode.test.ts`; handbook-sync guard |

## Privacy invariant

No code path writes camera frame bytes to storage — only mode/phase telemetry in
`session_events` (kind + jsonb payload) and quota/cost columns. This is asserted
by the existing P0-4 guards and the partner tests.

## Open question from §12 (not blocking)

The ₹/min figures are derived from 2026-10-23 Gemini Developer API rates, not a
measured session. If a real 10-minute vision session differs >15%, update
`partnerCost.ts`, `docs/03 §2.3`, and tier caps together (documented in the
file itself). Follow-up (also from §12): gate the mic during long timers —
audio is now the dominant cost driver, not video.
