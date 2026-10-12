import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  SessionSupervisor,
  isRecipeComplete,
  FR39_AUTO_END_DELAY_MS,
  type SupervisorState,
  type SupervisorDeps,
} from '../sessionSupervisor';

// FR-3.9 Session control: "If the recipe completes (final task done) and the
// user doesn't end, the session auto-ends after delivering the closing summary."
// Before this, a finished cook left the live session running until the plan
// minutes ran out or the user hung up manually.
function makeSupervisor(
  overrides: Partial<SupervisorState> = {},
  deps: Partial<SupervisorDeps> = {},
  /** Canned per-tool return values, e.g. markTaskComplete → {completed, next}. */
  results: Record<string, Record<string, unknown>> = {},
) {
  const state: SupervisorState = {
    sessionId: 's1',
    recipeId: 'r1',
    language: 'en',
    taskList: [
      { taskOrder: 1, kind: 'prep', label: 'Chop', status: 'active' },
      { taskOrder: 2, kind: 'cook', label: 'Simmer', status: 'pending' },
    ],
    substitutionLog: [],
    resumptionHandle: null,
    compressedState: '',
    lastCompressAt: Date.now(),
    minutesBudget: 999,
    ...overrides,
  };
  const published: Array<{ topic: string; payload: unknown }> = [];
  const routed: Array<{ name: string; args: Record<string, unknown> }> = [];
  let endReason: string | null = null;

  const sup = new SessionSupervisor(state, {
    // Records every routed tool AND returns the canned result, so a test can
    // assert on the closing summary without replacing the recorder.
    routeTool: async (name, args) => {
      routed.push({ name, args });
      return results[name] ?? {};
    },
    publishControl: (topic, payload) => published.push({ topic, payload }),
    compress: async (s) => s.compressedState,
    openFallback: async () => null,
    onEnded: (reason) => { endReason = reason; },
    ...deps,
  });
  return { sup, state, published, routed, getEnd: () => endReason };
}

const FINAL_TASK = { markTaskComplete: { completed: 2, next: null } };
const MID_TASK = { markTaskComplete: { completed: 1, next: { taskOrder: 2, label: 'Simmer' } } };

/**
 * Drive the private live-event handler the way geminiLive feeds it. The
 * supervisor has no live connection in these tests (`start()` was never
 * called), so the connection argument is a stub — the tool_call path only
 * touches `this.live`, which is null.
 */
function emit(sup: SessionSupervisor, ev: unknown): Promise<void> {
  return (sup as unknown as {
    handleEvent(conn: unknown, ev: unknown): Promise<void>;
  }).handleEvent({ isOpen: true, sendToolResponse: () => undefined }, ev);
}

describe('isRecipeComplete', () => {
  it('is true only when a task completed and nothing is left pending', () => {
    expect(isRecipeComplete({ completed: 4, next: null })).toBe(true);
  });

  it('is false while another task is pending', () => {
    expect(isRecipeComplete({ completed: 1, next: { taskOrder: 2, label: 'Simmer' } })).toBe(false);
  });

  it('is false when the tool errored', () => {
    expect(isRecipeComplete({ error: 'no such task' })).toBe(false);
  });

  it('is false for undefined / unrelated results', () => {
    expect(isRecipeComplete(undefined)).toBe(false);
    expect(isRecipeComplete({})).toBe(false);
    expect(isRecipeComplete({ summary: 'ok' })).toBe(false);
  });
});

describe('FR-3.9 auto-end', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('does not end the session when a middle task completes', async () => {
    const { sup, state, published } = makeSupervisor({}, {}, MID_TASK);
    await emit(sup, {
      type: 'tool_call',
      calls: [{ id: '1', name: 'markTaskComplete', args: { taskOrder: 1 } }],
    });
    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS * 2);

    expect(state.ended).toBeUndefined();
    expect(published.some((p) => p.topic === 'session.closing')).toBe(false);
  });

  it('arms a graceful close when the final task completes', async () => {
    const { sup, state, published } = makeSupervisor({}, {}, FINAL_TASK);
    await emit(sup, {
      type: 'tool_call',
      calls: [{ id: '1', name: 'markTaskComplete', args: { taskOrder: 2 } }],
    });

    // The summary must be deliverable first, so it must NOT end immediately.
    expect(state.ended).toBeUndefined();
    expect(published.some((p) => p.topic === 'session.closing')).toBe(true);

    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS + 50);
    expect(state.ended).toBe('auto');
    expect(published.some((p) => p.topic === 'session.ended')).toBe(true);
  });

  it('saves the closing summary before ending', async () => {
    const { sup, routed } = makeSupervisor({}, {}, FINAL_TASK);
    await emit(sup, { type: 'tool_call', calls: [{ id: '1', name: 'markTaskComplete', args: {} }] });
    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS + 50);

    expect(routed.some((r) => r.name === 'saveSessionSummary')).toBe(true);
  });

  it('does not double-arm when the model completes the task twice', async () => {
    const { sup, published } = makeSupervisor({}, {}, FINAL_TASK);
    await emit(sup, { type: 'tool_call', calls: [{ id: '1', name: 'markTaskComplete', args: {} }] });
    await emit(sup, { type: 'tool_call', calls: [{ id: '2', name: 'markTaskComplete', args: {} }] });

    expect(published.filter((p) => p.topic === 'session.closing')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS + 50);
    expect(published.filter((p) => p.topic === 'session.ended')).toHaveLength(1);
  });

  it('a user ending the session first cancels the pending auto-end', async () => {
    const { sup, state, published } = makeSupervisor({}, {}, FINAL_TASK);
    await emit(sup, { type: 'tool_call', calls: [{ id: '1', name: 'markTaskComplete', args: {} }] });
    expect(published.some((p) => p.topic === 'session.closing')).toBe(true);

    // The cook hangs up during the summary window.
    state.ended = 'user';
    sup.stop();

    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS * 2);
    // No second end event, and the reason stays the user's.
    expect(published.filter((p) => p.topic === 'session.ended')).toHaveLength(0);
    expect(state.ended).toBe('user');
  });

  it('does not auto-end a session that already ended on the minutes limit', async () => {
    const { sup, state, published } = makeSupervisor({ minutesBudget: 0 }, {}, FINAL_TASK);
    (sup as unknown as { checkBudget(): void }).checkBudget();
    expect(state.ended).toBe('limit');

    await emit(sup, { type: 'tool_call', calls: [{ id: '1', name: 'markTaskComplete', args: {} }] });
    await vi.advanceTimersByTimeAsync(FR39_AUTO_END_DELAY_MS * 2);

    expect(state.ended).toBe('limit');
    expect(published.some((p) => p.topic === 'session.ended')).toBe(false);
  });
});