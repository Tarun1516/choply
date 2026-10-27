// PARTNER COST MODEL — the ONLY place these numbers may be defined.
// Source: changes.md §6 (founder decision 2026-10-23) and docs/03-Tech-Stack.md
// §2.3. If a measured 10-minute session differs by more than ~15%, update this
// file and docs/03 §2.3 together, then re-check the tier caps in plans.ts.
//
// Why a burn rate at all: real cost varies 2.15× between capture modes
// (₹2.46 vs ₹1.14 per real minute). A flat per-minute quota either caps
// attentive users unfairly or loses money on them. Consuming quota at a rate
// proportional to cost holds the margin ceiling constant across modes:
//
//   mode        ₹/real-min   burn   real minutes from 250 quota
//   continuous     2.46      1.6×   156
//   phase_auto     1.58      1.0×   250
//   ondemand       1.14      0.7×   357
//
// Cost at full burn is ~₹400 in every column — that is the property that makes
// the tier safe regardless of how the cook behaves.
import type { FrameMode } from '../types/enums';

export const PARTNER_COST = {
  continuous: { inrPerMin: 2.46, quotaBurn: 1.6 },
  phase_auto: { inrPerMin: 1.58, quotaBurn: 1.0 },
  ondemand: { inrPerMin: 1.14, quotaBurn: 0.7 },
} as const satisfies Record<FrameMode, { inrPerMin: number; quotaBurn: number }>;

/**
 * Gemini Developer API Live rates, USD. Audio is the dominant driver —
 * video is $1.00/1M tokens (258 tokens/frame ≈ $0.000258/frame, ~₹0.023/s at
 * 1 FPS), roughly 3× cheaper than the earlier $3.00/1M assumption.
 */
export const GEMINI_LIVE_USD_PER_MIN = { audioIn: 0.005, audioOut: 0.018 } as const;

/** ₹89 per USD — the planning rate used for every INR figure above. */
export const USD_TO_INR_PLANNING_RATE = 89;

/**
 * Free-tier vision trial. Free has 5 partner minutes total; the trial is the
 * first 2 of them, NOT a separate allowance — one cap, not two (changes.md §2).
 */
export const FREE_VISION_TRIAL_MINUTES = 2;

/** Default capture mode when the client does not send one. */
export const DEFAULT_FRAME_MODE: FrameMode = 'phase_auto';

/** Quota multiplier for a capture mode. Never zero, never negative. */
export function quotaBurnFor(mode: FrameMode): number {
  return PARTNER_COST[mode].quotaBurn;
}

/**
 * Real (wall-clock) minutes a quota balance buys in a given mode. Floored:
 * the user-facing claim ("~156 min") must never promise a fraction of a
 * minute the quota cannot actually fund (changes.md §6 table).
 */
export function realMinutesFromQuota(quotaMinutes: number, mode: FrameMode): number {
  const burn = quotaBurnFor(mode);
  return Math.floor(Math.max(0, quotaMinutes) / burn);
}

/**
 * Quota units charged for `realMinutes` of cooking in `mode`.
 * Billing decrements quota by this — never by raw wall-clock minutes — so
 * `partnerSessions.minutesConsumed` records quota units while `costUsd`
 * records actual provider spend. Keeping them separate makes margin auditable.
 */
export function quotaUnitsFor(realMinutes: number, mode: FrameMode): number {
  return Math.max(0, realMinutes) * quotaBurnFor(mode);
}

/** Provider spend in USD for one real minute in a mode's blended profile. */
export function inrPerRealMinute(mode: FrameMode): number {
  return PARTNER_COST[mode].inrPerMin;
}

/**
 * Frame cadence (ms between frames) a mode asks the client to publish.
 * `ondemand` has no cadence at all — frames are captured only when the AI asks
 * for a look — so it is represented as `null` rather than a sentinel number.
 */
export const FRAME_INTERVAL_MS: Record<FrameMode, number | null> = {
  continuous: 1_000,
  // phase_auto starts at the active cadence; the phase router slows it to the
  // waiting cadence (PHASE_CAPTURE.waitingMs) when a timer is running.
  phase_auto: 1_000,
  ondemand: null,
};

/** Cadence used while `phase_auto` is in the `waiting` phase. */
export const WAITING_FRAME_INTERVAL_MS = 10_000;

/**
 * Phase hysteresis: a phase change must hold this long before it is applied,
 * so a flapping task list cannot ping-pong waiting ↔ active (changes.md §10).
 */
export const PHASE_HYSTERESIS_MS = 5_000;

/** A timer must have been running this long before `phase_auto` calls it waiting. */
export const WAITING_PHASE_MIN_TIMER_MS = 60_000;

