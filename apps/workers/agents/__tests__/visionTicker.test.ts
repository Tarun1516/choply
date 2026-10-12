// visionTicker — the deferred reference-diff producer. Proves the throttle,
// the "no source video → no dispatch" gate, the env fail-closed, and the
// rollback on a transient trigger failure. No live Trigger/Gemini needed.
import { describe, it, expect, beforeEach } from 'vitest';
import { maybeEnqueueVisionDiff, resetVisionTicker, VISION_DIFF_INTERVAL_MS } from '../visionTicker';

const SESSION = 'sess-1';
let enqueued: Array<{ task: string; payload: Record<string, unknown> }>;
const okTrigger = async (task: string, payload: Record<string, unknown>) => {
  enqueued.push({ task, payload });
  return true;
};

beforeEach(() => {
  enqueued = [];
  resetVisionTicker(SESSION);
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.TRIGGER_SECRET_KEY = 'test-trigger';
});

describe('maybeEnqueueVisionDiff', () => {
  it('does NOT dispatch without a source video (nothing to diff against)', async () => {
    const fired = await maybeEnqueueVisionDiff(
      { sessionId: SESSION, sourceUrl: null, trigger: okTrigger },
      3,
      'AAAA',
    );
    expect(fired).toBe(false);
    expect(enqueued).toHaveLength(0);
  });

  it('dispatches once with a source video, carrying the right payload', async () => {
    const clock = 1_000_000;
    const fired = await maybeEnqueueVisionDiff(
      { sessionId: SESSION, sourceUrl: 'https://youtu.be/x', now: () => clock, trigger: okTrigger },
      4,
      'QUJDRA==',
    );
    expect(fired).toBe(true);
    expect(enqueued[0]!.task).toBe('vision-diff');
    expect(enqueued[0]!.payload).toMatchObject({ sessionId: SESSION, stepOrder: 4, frameBase64: 'QUJDRA==' });
    void clock;
  });

  it('throttles to ≤1 per VISION_DIFF_INTERVAL_MS per session', async () => {
    let clock = 2_000_000;
    const deps = () => ({ sessionId: SESSION, sourceUrl: 'https://youtu.be/x', now: () => clock, trigger: okTrigger });
    expect(await maybeEnqueueVisionDiff(deps(), 1, 'AA')).toBe(true);
    clock += 5_000;
    expect(await maybeEnqueueVisionDiff(deps(), 1, 'AA')).toBe(false); // within window
    clock += VISION_DIFF_INTERVAL_MS; // now past the window
    expect(await maybeEnqueueVisionDiff(deps(), 2, 'AA')).toBe(true);
    expect(enqueued).toHaveLength(2);
  });

  it('rolls the throttle back when the trigger rejects (retry next frame)', async () => {
    let clock = 3_000_000;
    const fail = async () => false;
    const deps = () => ({ sessionId: SESSION, sourceUrl: 'https://youtu.be/x', now: () => clock, trigger: fail, log: () => {} });
    expect(await maybeEnqueueVisionDiff(deps(), 1, 'AA')).toBe(false);
    clock += 100; // next frame, well within a would-be window
    // Because dispatch failed, the entry was cleared → the next call tries again.
    const retry = async (t: string, p: Record<string, unknown>) => { enqueued.push({ task: t, payload: p }); return true; };
    expect(await maybeEnqueueVisionDiff({ ...deps(), trigger: retry }, 1, 'AA')).toBe(true);
    expect(enqueued).toHaveLength(1);
  });

  it('fails closed when GEMINI/TRIGGER keys are absent', async () => {
    delete process.env.GEMINI_API_KEY;
    const fired = await maybeEnqueueVisionDiff(
      { sessionId: SESSION, sourceUrl: 'https://youtu.be/x', trigger: okTrigger },
      1,
      'AA',
    );
    expect(fired).toBe(false);
  });
});
