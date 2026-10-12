import { describe, it, expect } from 'vitest';
import { SessionSupervisor, type SupervisorState, type SupervisorDeps } from '../sessionSupervisor';
import { parseLiveMessage } from '../geminiLive';
import { DEFAULT_THRESHOLDS } from '@choply/ai';

// FR-3.4 / docs/09 §9.3. `costBreakers.ts` shipped as pure functions with unit
// tests, but nothing in the runtime called it, so the whole ladder was dead code:
// a runaway session kept streaming camera frames and burning tokens until the
// plan minutes expired. These tests pin the wiring — that a Gemini `usage`
// event actually moves the ladder and does something observable.
function makeSupervisor(overrides: Partial<SupervisorState> = {}, deps: Partial<SupervisorDeps> = {}) {
  const state: SupervisorState = {
    sessionId: 's1',
    recipeId: 'r1',
    language: 'en',
    taskList: [],
    substitutionLog: [],
    resumptionHandle: null,
    compressedState: '',
    lastCompressAt: Date.now(),
    minutesBudget: 999,
    ...overrides,
  };
  const published: Array<{ topic: string; payload: unknown }> = [];
  const persisted: number[] = [];
  let endReason: string | null = null;

  const sup = new SessionSupervisor(state, {
    routeTool: async () => ({}),
    publishControl: (topic, payload) => published.push({ topic, payload }),
    compress: async (s) => s.compressedState,
    openFallback: async () => null,
    persistCost: (usd) => { persisted.push(usd); },
    onEnded: (reason) => { endReason = reason; },
    ...deps,
  });
  return { sup, state, published, persisted, getEnd: () => endReason };
}

describe('parseLiveMessage — usage surfacing', () => {
  it('surfaces usageMetadata from serverContent', () => {
    const evs = parseLiveMessage({
      serverContent: { turnComplete: true, usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 300, totalTokenCount: 1500 } },
    });
    const usage = evs.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ type: 'usage', inputTokens: 1200, outputTokens: 300, totalTokens: 1500 });
  });

  it('emits no usage event when the payload carries no usageMetadata', () => {
    const evs = parseLiveMessage({ serverContent: { turnComplete: true } });
    expect(evs.some((e) => e.type === 'usage')).toBe(false);
  });

  it('tolerates a partial usageMetadata without producing NaN', () => {
    const evs = parseLiveMessage({ serverContent: { usageMetadata: { totalTokenCount: 42 } } });
    const usage = evs.find((e) => e.type === 'usage') as { inputTokens: number; outputTokens: number; totalTokens: number };
    expect(Number.isNaN(usage.inputTokens)).toBe(false);
    expect(Number.isNaN(usage.totalTokens)).toBe(false);
    expect(usage.totalTokens).toBe(42);
  });
});

describe('SessionSupervisor cost breaker wiring', () => {
  it('a small turn does not trip any rung', () => {
    const { sup, state, published } = makeSupervisor();
    const d = sup.applyCost(0.01);
    expect(d?.trip).toBe('none');
    expect(state.ended).toBeUndefined();
    expect(published.filter((p) => p.topic.startsWith('cost.'))).toHaveLength(0);
  });

  it('crossing degradeVisionUsd latches the vision downgrade and tells the client', () => {
    const { sup, published } = makeSupervisor();
    sup.applyCost(DEFAULT_THRESHOLDS.degradeVisionUsd + 0.01);
    const ladder = published.find((p) => p.topic === 'cost.ladder');
    expect(ladder).toBeDefined();
    expect(ladder!.payload).toMatchObject({ rung: 'reduced_vision' });
  });

  it('crossing audioOnlyUsd moves the ladder to audio_only', () => {
    const { sup, published } = makeSupervisor();
    sup.applyCost(DEFAULT_THRESHOLDS.audioOnlyUsd + 0.01);
    const ladder = published.find((p) => p.topic === 'cost.ladder');
    expect(ladder!.payload).toMatchObject({ rung: 'audio_only', audioOnly: true });
  });

  it('warn_user fires exactly once and announces the ceiling', () => {
    const { sup, published } = makeSupervisor();
    sup.applyCost(DEFAULT_THRESHOLDS.warnUsd + 0.01);
    expect(published.filter((p) => p.topic === 'cost.warning')).toHaveLength(1);
    // A second charge past the same rung must not re-warn the cook.
    sup.applyCost(0.05);
    expect(published.filter((p) => p.topic === 'cost.warning')).toHaveLength(1);
  });

  it('the ceiling ends the session gracefully as "auto", not "error"', () => {
    const { sup, state, published, getEnd } = makeSupervisor();
    sup.applyCost(DEFAULT_THRESHOLDS.stopUsd + 0.01);
    expect(state.ended).toBe('auto');
    expect(getEnd()).toBe('auto');
    expect(published.some((p) => p.topic === 'cost.ceiling')).toBe(true);
  });

  it('an already-ended session ignores further spend', () => {
    const { sup, state, getEnd } = makeSupervisor();
    sup.applyCost(DEFAULT_THRESHOLDS.stopUsd + 1);
    expect(state.ended).toBe('auto');
    // Would be a second onEnded if the guard were missing.
    sup.applyCost(DEFAULT_THRESHOLDS.stopUsd + 1);
    expect(getEnd()).toBe('auto');
  });

  it('persists cumulative spend so a worker restart resumes the same rung', () => {
    const { sup, state, persisted } = makeSupervisor();
    sup.applyCost(0.5);
    sup.applyCost(0.25);
    expect(persisted.at(-1)).toBeCloseTo(0.75, 6);
    expect(state.costSpentUsd).toBeCloseTo(0.75, 6);
  });

  it('restores the ladder position from persisted cost on construction', () => {
    const { sup, published } = makeSupervisor({ costSpentUsd: DEFAULT_THRESHOLDS.audioOnlyUsd + 1 });
    // A worker restart means the cook's client has reconnected, so the first
    // charge re-announces the CURRENT rung — otherwise a reconnecting client
    // would keep claiming full vision while the worker is audio-only. It must
    // announce exactly once, not once per turn.
    sup.applyCost(0.01);
    const ladder = published.filter((p) => p.topic === 'cost.ladder');
    expect(ladder).toHaveLength(1);
    expect(ladder[0]!.payload).toMatchObject({ rung: 'audio_only' });

    sup.applyCost(0.01);
    sup.applyCost(0.01);
    expect(published.filter((p) => p.topic === 'cost.ladder')).toHaveLength(1);
  });

  it('a Gemini outage drops to audio_only regardless of spend (outage rung)', () => {
    const { sup, published } = makeSupervisor();
    sup.applyCost(0.01, false);
    const ladder = published.find((p) => p.topic === 'cost.ladder');
    expect(ladder!.payload).toMatchObject({ rung: 'audio_only' });
  });

  it('a cumulative usage event charges only the delta, not the whole total', () => {
    const { sup, state } = makeSupervisor();
    // Gemini reports a RUNNING total each turn. Re-billing the whole total
    // every turn would trip the $3.50 ceiling within a handful of turns, so
    // chargeUsage must bill only what is new. This drives the real private
    // entry point the supervisor uses on a `usage` event.
    const charge = (totalTokens: number) =>
      (sup as unknown as { chargeUsage(ev: { inputTokens: number; outputTokens: number; totalTokens: number }): void })
        .chargeUsage({ inputTokens: totalTokens, outputTokens: 0, totalTokens });

    charge(1_000_000);
    const afterFirst = state.costSpentUsd!;
    expect(afterFirst).toBeGreaterThan(0);

    // Same total repeated must bill nothing more.
    charge(1_000_000);
    expect(state.costSpentUsd!).toBeCloseTo(afterFirst, 9);

    // Doubling the cumulative total bills exactly the same delta again.
    charge(2_000_000);
    expect(state.costSpentUsd!).toBeCloseTo(afterFirst * 2, 9);
  });

  it('a cumulative usage total cannot trip the ceiling by re-reporting', () => {
    const { sup, state } = makeSupervisor();
    const charge = (totalTokens: number) =>
      (sup as unknown as { chargeUsage(ev: { inputTokens: number; outputTokens: number; totalTokens: number }): void })
        .chargeUsage({ inputTokens: totalTokens, outputTokens: 0, totalTokens });

    // Report the same large total 50 times. Naive per-turn billing would end
    // the session on the second or third report.
    for (let i = 0; i < 50; i += 1) charge(200_000_000);
    expect(state.ended).toBeUndefined();
    expect(state.costSpentUsd!).toBeLessThan(DEFAULT_THRESHOLDS.stopUsd);
  });
});