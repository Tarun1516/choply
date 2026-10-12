// docs/09 §9.3 circuit breakers. These thresholds were normative and entirely
// unimplemented, so a runaway session had no dollar-axis guard.
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_THRESHOLDS,
  initialBreakerState,
  evaluateCostBreaker,
  evaluateDailyBudget,
  dailyCeilingUsd,
  modelLadderRung,
  FULL_VISION_FPS,
  DEGRADED_VISION_FPS,
} from './costBreakers';

describe('per-session cost ceiling', () => {
  it('does nothing below the first threshold', () => {
    const r = evaluateCostBreaker(initialBreakerState(), 0.5);
    expect(r.trip).toBe('none');
    expect(r.visionFps).toBe(FULL_VISION_FPS);
    expect(r.state.spentUsd).toBe(0.5);
  });

  it('downgrades vision at $1.50', () => {
    const r = evaluateCostBreaker(initialBreakerState(), DEFAULT_THRESHOLDS.degradeVisionUsd);
    expect(r.trip).toBe('vision_downgrade');
    expect(r.visionFps).toBe(DEGRADED_VISION_FPS);
    expect(r.reason).toMatch(/downgrade/i);
  });

  it('warns the user at $2.50', () => {
    const r = evaluateCostBreaker(initialBreakerState(), DEFAULT_THRESHOLDS.warnUsd);
    expect(r.trip).toBe('warn_user');
    expect(r.reason).toMatch(/high/i);
  });

  it('ends the session at the hard ceiling', () => {
    const r = evaluateCostBreaker(initialBreakerState(), DEFAULT_THRESHOLDS.stopUsd);
    expect(r.trip).toBe('session_end');
    expect(r.state.ended).toBe(true);
  });

  it('reports the MOST severe outcome when one jump crosses every threshold', () => {
    const r = evaluateCostBreaker(initialBreakerState(), 99);
    expect(r.trip).toBe('session_end');
    // Crossing the top threshold latches every lower flag too, so post-hoc
    // reporting is accurate rather than showing "ended but never warned".
    expect(r.state.warned).toBe(true);
    expect(r.state.visionDegraded).toBe(true);
    expect(r.state.ended).toBe(true);
  });

  it('latches so a per-second poll does not re-emit the same warning', () => {
    const first = evaluateCostBreaker(initialBreakerState(), DEFAULT_THRESHOLDS.warnUsd);
    expect(first.trip).toBe('warn_user');
    const second = evaluateCostBreaker(first.state, 0.1);
    expect(second.trip).toBe('none');
    expect(second.state.warned).toBe(true);
  });

  it('accumulates across calls and keeps vision degraded', () => {
    const a = evaluateCostBreaker(initialBreakerState(), 1.0);
    const b = evaluateCostBreaker(a.state, 0.6);
    expect(b.trip).toBe('vision_downgrade');
    const c = evaluateCostBreaker(b.state, 0.1);
    expect(c.visionFps).toBe(DEGRADED_VISION_FPS);
    expect(c.trip).toBe('none');
  });

  it('ignores a negative delta instead of crediting the budget', () => {
    const r = evaluateCostBreaker(initialBreakerState(), -5);
    expect(r.state.spentUsd).toBe(0);
  });

  it('honours custom thresholds', () => {
    const tight = { degradeVisionUsd: 0.1, warnUsd: 0.2, audioOnlyUsd: 0.25, stopUsd: 0.3 };
    expect(evaluateCostBreaker(initialBreakerState(), 0.15, tight).trip).toBe('vision_downgrade');
    expect(evaluateCostBreaker(initialBreakerState(), 0.25, tight).trip).toBe('warn_user');
    expect(evaluateCostBreaker(initialBreakerState(), 0.35, tight).trip).toBe('session_end');
  });
});

describe('per-user daily budget', () => {
  it('is 3x the plan-proportional monthly budget', () => {
    expect(dailyCeilingUsd(10)).toBe(30);
    expect(dailyCeilingUsd(0)).toBe(0);
  });

  it('allows under the warn ratio, warns at 80%, hard-stops at the ceiling', () => {
    expect(evaluateDailyBudget(79, 100)).toBe('allow');
    expect(evaluateDailyBudget(80, 100)).toBe('soft_warn');
    expect(evaluateDailyBudget(100, 100)).toBe('hard_stop');
  });

  it('treats an unlimited plan (ceiling 0) as always allow', () => {
    expect(evaluateDailyBudget(10_000, 0)).toBe('allow');
  });
});

describe('model downgrade ladder', () => {
  it('drops to reduced vision once the degrade threshold is crossed', () => {
    const s = { ...initialBreakerState(), spentUsd: 1.6 };
    expect(modelLadderRung(s, true)).toBe('reduced_vision');
  });

  it('falls back to audio-only on a Gemini OUTAGE even at zero cost', () => {
    // The outage rung must never be a cost decision — OpenAI is 3-4x pricier.
    expect(modelLadderRung(initialBreakerState(), false)).toBe('audio_only');
  });

  it('stays full below every threshold with a healthy provider', () => {
    expect(modelLadderRung(initialBreakerState(), true)).toBe('full');
  });

  it('stays reduced-vision between the degrade and audio-only rungs', () => {
    const s = { ...initialBreakerState(), spentUsd: DEFAULT_THRESHOLDS.warnUsd + 0.1 };
    expect(modelLadderRung(s, true)).toBe('reduced_vision');
  });

  it('goes audio-only at its own rung, above the warn threshold', () => {
    const s = { ...initialBreakerState(), spentUsd: DEFAULT_THRESHOLDS.audioOnlyUsd };
    expect(modelLadderRung(s, true)).toBe('audio_only');
  });
});
