import { describe, it, expect } from 'vitest';
import {
  SessionSupervisor,
  type SupervisorState,
  type SupervisorDeps,
} from '../sessionSupervisor';

// FR-3.10 — docs/09 §3.1: context compression runs every 5 minutes OR at 70%
// context utilization. The utilization trigger is the character-pressure proxy
// (CONTEXT_PRESSURE_CHARS) in sessionSupervisor.ts: a chatty session must
// trigger an early compression instead of silently overflowing the live
// model's window between 5-minute ticks. Typed out here as a behavioral test
// so the trigger cannot regress to time-only compression.

const CHARS = ((): string => {
  // One long AI text delta >= the whole pressure threshold.
  return 'x'.repeat(30_000);
})();

function make() {
  const state: SupervisorState = {
    sessionId: 's-cp',
    recipeId: 'r1',
    language: 'en',
    taskList: [{ taskOrder: 1, kind: 'prep', label: 'Chop', status: 'active' }],
    substitutionLog: [],
    resumptionHandle: null,
    compressedState: '',
    lastCompressAt: Date.now(),
    minutesBudget: 999,
  };
  let compressCalls = 0;
  const deps: Partial<SupervisorDeps> = {
    routeTool: async () => ({}),
    publishControl: () => undefined,
    compress: async (s) => {
      compressCalls += 1;
      return s.compressedState;
    },
    openFallback: async () => null,
    onEnded: () => undefined,
  };
  const sup = new SessionSupervisor(state, deps as SupervisorDeps);
  const emit = (ev: unknown): Promise<void> =>
    (sup as unknown as {
      handleEvent(conn: unknown, ev: unknown): Promise<void>;
    }).handleEvent({ isOpen: true, sendToolResponse: () => undefined }, ev);
  const flush = () => new Promise<void>((r) => setImmediate(r));
  return { sup, state, emit, count: () => compressCalls, flush };
}

describe('FR-3.10 context-pressure compression trigger', () => {
  it('a transcript burst past the pressure threshold triggers an early compression', async () => {
    const m = make();
    await m.emit({
      type: 'text',
      delta: CHARS,
    } as never);
    // compressContext is fire-and-forget; give it a microtask.
    await m.flush();
    expect(m.count()).toBe(1);
    expect(m.state.compressedState).toBe('');
    expect(m.state.lastCompressAt).toBeGreaterThan(0);
  });

  it('transcript below the threshold does not compress early', async () => {
    const m = make();
    await m.emit({ type: 'text', delta: 'short question' } as never);
    await m.flush();
    expect(m.count()).toBe(0);
  });

  it('the counter resets after a compression so the next burst is needed again', async () => {
    const m = make();
    await m.emit({ type: 'text', delta: CHARS } as never);
    await m.flush();
    const callsAfterFirstBurst = m.count();
    await m.emit({ type: 'text', delta: 'x'.repeat(100) } as never);
    await m.flush();
    expect(m.count()).toBe(callsAfterFirstBurst);
  });

  it('no early compression after the session already ended', async () => {
    const m = make();
    m.state.ended = 'user';
    await m.emit({ type: 'text', delta: CHARS } as never);
    await m.flush();
    expect(m.count()).toBe(0);
  });
});
