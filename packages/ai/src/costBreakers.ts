// Cost circuit breakers (docs/09 §9.3, normative).
//
// "Circuit breakers (normative)" listed three mechanisms. None existed:
// `grep -i "circuit|breaker"` across apps/ and packages/ returned zero hits, so
// a runaway session or a misconfigured Free tier could spend without bound.
// The only ceiling anywhere was partner *minutes*, which is a plan entitlement,
// not a cost guard — minutes can be cheap (audio-only) or expensive (vision),
// and nothing watched the dollar axis.
//
// This module is that guard. It is deliberately pure and injectable so the
// thresholds can be unit-tested without a wallet.

export type BreakerTrip = 'none' | 'vision_downgrade' | 'warn_user' | 'session_end';

export interface CostThresholds {
  /** Cumulative session cost at which vision drops to a lower frame rate. */
  degradeVisionUsd: number;
  /** Cumulative session cost at which the user is warned. */
  warnUsd: number;
  /** Cumulative session cost at which camera vision is dropped entirely and
   *  the session goes audio-only. Distinct from `warnUsd`: the downgrade
   *  ladder is full → reduced vision → audio-only, so audio-only needs its own
   *  rung rather than doubling as "tell the user". */
  audioOnlyUsd: number;
  /** Cumulative session cost at which the session ends gracefully. */
  stopUsd: number;
}

/** docs/09 §9.3: $1.50 → downgrade vision, $2.50 → warn, plan minutes → end.
 *  `audioOnlyUsd` extends the same ladder to its third rung. */
export const DEFAULT_THRESHOLDS: Readonly<CostThresholds> = Object.freeze({
  degradeVisionUsd: 1.5,
  warnUsd: 2.5,
  audioOnlyUsd: 3.0,
  stopUsd: 3.5,
});

export interface BreakerState {
  /** Cumulative USD spent this session so far. */
  spentUsd: number;
  warned: boolean;
  visionDegraded: boolean;
  ended: boolean;
}

export function initialBreakerState(): BreakerState {
  return { spentUsd: 0, warned: false, visionDegraded: false, ended: false };
}

export interface BreakerDecision {
  /** What the caller should do right now. */
  trip: BreakerTrip;
  /** The state to persist for this session. */
  state: BreakerState;
  /** Target camera FPS when the vision downgrade is active. */
  visionFps: number;
  /** Human-readable reason, for the transcript / session_events row. */
  reason?: string;
}

/** Full-quality vision frame rate (FR-3.4 1 FPS). */
export const FULL_VISION_FPS = 1;
/** Degraded frame rate once the cost ceiling is crossed. */
export const DEGRADED_VISION_FPS = 0.5;

/**
 * Decide what the supervisor should do given accumulated session cost.
 *
 * Ordering matters and is intentional: `stop` outranks `warn` outranks
 * `degrade`, so a single jump past every threshold still reports the most
 * severe outcome rather than three overlapping actions. Each flag is latched
 * so a caller that polls every second does not re-emit the same warning.
 */
export function evaluateCostBreaker(
  state: BreakerState,
  addedUsd: number,
  thresholds: CostThresholds = DEFAULT_THRESHOLDS,
): BreakerDecision {
  const spentUsd = state.spentUsd + Math.max(0, addedUsd);
  const next: BreakerState = { ...state, spentUsd };

  // Crossing a higher threshold necessarily crossed every lower one, so latch
  // the lower-severity flags here. Without this a single jump past `warnUsd`
  // reported the warning but left `visionDegraded` false, so the very next poll
  // re-tripped the vision downgrade out of order.
  if (spentUsd >= thresholds.degradeVisionUsd) next.visionDegraded = true;
  if (spentUsd >= thresholds.warnUsd) next.warned = true;

  if (spentUsd >= thresholds.stopUsd) {
    next.ended = true;
    return {
      trip: 'session_end',
      state: next,
      visionFps: FULL_VISION_FPS,
      reason: `session cost ceiling reached ($${spentUsd.toFixed(2)} ≥ $${thresholds.stopUsd})`,
    };
  }

  if (!state.warned && spentUsd >= thresholds.warnUsd && spentUsd < thresholds.stopUsd) {
    next.warned = true;
    return {
      trip: 'warn_user',
      state: next,
      visionFps: next.visionDegraded ? DEGRADED_VISION_FPS : FULL_VISION_FPS,
      reason: `session cost is high ($${spentUsd.toFixed(2)})`,
    };
  }

  if (!state.visionDegraded && spentUsd >= thresholds.degradeVisionUsd && spentUsd < thresholds.warnUsd) {
    next.visionDegraded = true;
    return {
      trip: 'vision_downgrade',
      state: next,
      visionFps: DEGRADED_VISION_FPS,
      reason: `vision downgraded to ${DEGRADED_VISION_FPS} FPS to protect cost ($${spentUsd.toFixed(2)})`,
    };
  }

  return {
    trip: 'none',
    state: next,
    visionFps: next.visionDegraded ? DEGRADED_VISION_FPS : FULL_VISION_FPS,
  };
}

/** Per-user daily ceiling = 3× the plan-proportional budget (docs/09 §9.3.2). */
export function dailyCeilingUsd(planMonthlyUsd: number, multiplier = 3): number {
  return Math.max(0, planMonthlyUsd) * multiplier;
}

/**
 * Per-user daily budget check. Returns 'allow' | 'soft_warn' | 'hard_stop'.
 * Hard stop is the paywall-lite path — the PRD forbids a *silent* cutoff, so
 * the caller must surface `soft_warn` to the user before ever stopping.
 */
export function evaluateDailyBudget(
  spentTodayUsd: number,
  ceilingUsd: number,
  warnRatio = 0.8,
): 'allow' | 'soft_warn' | 'hard_stop' {
  if (ceilingUsd <= 0) return 'allow';
  if (spentTodayUsd >= ceilingUsd) return 'hard_stop';
  if (spentTodayUsd >= ceilingUsd * warnRatio) return 'soft_warn';
  return 'allow';
}

/**
 * Model downgrade ladder (docs/09 §9.3.4): vision FPS → audio-only →
 * OpenAI fallback, and the last rung is for Gemini *outage* only, never for
 * cost — OpenAI Realtime is 3–4× pricier.
 */
export type ModelLadderRung = 'full' | 'reduced_vision' | 'audio_only';

export function modelLadderRung(
  breakerState: BreakerState,
  geminiHealthy: boolean,
  thresholds: CostThresholds = DEFAULT_THRESHOLDS,
): ModelLadderRung {
  if (!geminiHealthy) return 'audio_only'; // outage rung — not a cost decision
  if (breakerState.spentUsd >= thresholds.audioOnlyUsd) return 'audio_only';
  if (breakerState.spentUsd >= thresholds.degradeVisionUsd) return 'reduced_vision';
  return 'full';
}