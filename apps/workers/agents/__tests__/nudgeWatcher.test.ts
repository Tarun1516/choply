// FR-3.4 nudge injection — the loop that makes an off-path verdict *speak*
// instead of sitting write-only in session_events.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  shouldNudge,
  renderNudge,
  pollVisionNudges,
  resetNudgeWatcher,
  NUDGE_MIN_CONFIDENCE,
} from '../nudgeWatcher';
import { parseTimeLeft } from '../geminiLive';
import { maybeEnqueueVisionDiff, resetVisionTicker, MIN_STEP_CHANGE_GAP_MS } from '../visionTicker';

/** Minimal fake of the drizzle relational query shape the watcher uses. */
function fakeDb(rows: Array<{ id: string; payload: unknown; createdAt: Date }>) {
  let served = false;
  return {
    query: {
      sessionEvents: {
        findMany: async () => {
          if (served) return [];
          served = true;
          return rows;
        },
      },
    },
  };
}

const offPath = (over: Record<string, unknown> = {}) => ({
  stepOrder: 3,
  observation: 'the onions are darkening past golden',
  confidence: 0.85,
  onPath: false,
  source: 'reference_video',
  ...over,
});

describe('shouldNudge — confidence gate + once-per-observation policy', () => {
  it('speaks at or above the 0.7 confidence gate', () => {
    expect(shouldNudge(offPath({ confidence: NUDGE_MIN_CONFIDENCE }) as never, new Set(), 0).ok).toBe(true);
    expect(shouldNudge(offPath({ confidence: 0.95 }) as never, new Set(), 0).ok).toBe(true);
  });

  it('stays silent below 0.7 (a low-confidence guess mid-cook is worse than silence)', () => {
    const r = shouldNudge(offPath({ confidence: 0.69 }) as never, new Set(), 0);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('low_confidence');
  });

  it('never nudges an on-path verdict', () => {
    expect(shouldNudge(offPath({ onPath: true }) as never, new Set(), 0).reason).toBe('on_path');
  });

  it('flags the same observation at the same step only once', () => {
    const seen = new Set<string>(['3::the onions are darkening past golden']);
    expect(shouldNudge(offPath() as never, seen, 1).reason).toBe('duplicate');
  });

  it('allows a DIFFERENT observation at the same step (state worsened)', () => {
    const seen = new Set<string>(['3::the onions are darkening past golden']);
    expect(shouldNudge(offPath({ observation: 'the pan is smoking' }) as never, seen, 1).ok).toBe(true);
  });

  it('stops after the per-session cap', () => {
    expect(shouldNudge(offPath() as never, new Set(), 30).reason).toBe('session_nudge_cap');
  });
});

describe('renderNudge', () => {
  it('produces a short subtitle-friendly instruction carrying the observation', () => {
    const text = renderNudge(offPath() as never);
    expect(text).toContain('[vision check]');
    expect(text).toContain('Step 3');
    expect(text).toContain('onions are darkening past golden');
    expect(text).toContain('one short sentence');
  });

  it('collapses whitespace and bounds length so subtitles stay readable', () => {
    const text = renderNudge(offPath({ observation: `a\n\n  b${' '.repeat(500)}` }) as never);
    expect(text).not.toContain('\n');
    expect(text.length).toBeLessThan(320);
  });

  it('returns empty for an empty observation rather than speaking noise', () => {
    expect(renderNudge({ observation: '   ' })).toBe('');
  });
});

describe('pollVisionNudges — end-to-end over a fake event log', () => {
  beforeEach(() => resetNudgeWatcher('s1'));

  it('injects a spoken nudge for an off-path verdict and publishes it to clients', async () => {
    const spoken: string[] = [];
    const published: Array<{ topic: string; payload: unknown }> = [];
    const out = await pollVisionNudges({
      sessionId: 's1',
      db: fakeDb([{ id: 'e1', payload: offPath(), createdAt: new Date() }]) as never,
      injectNudge: (t) => spoken.push(t),
      publishControl: (topic, payload) => published.push({ topic, payload }),
    });
    expect(out).toHaveLength(1);
    expect(spoken[0]).toContain('onions are darkening');
    expect(published[0]?.topic).toBe('vision.nudge');
  });

  it('does not re-nudge the same verdict on the next poll', async () => {
    const spoken: string[] = [];
    const rows = [{ id: 'e1', payload: offPath(), createdAt: new Date() }];
    await pollVisionNudges({ sessionId: 's1', db: fakeDb(rows) as never, injectNudge: (t) => spoken.push(t) });
    // Second pass sees no NEW rows (the fake serves once), and even if it did,
    // the dedupe set would suppress the repeat.
    await pollVisionNudges({ sessionId: 's1', db: fakeDb(rows) as never, injectNudge: (t) => spoken.push(t) });
    expect(spoken).toHaveLength(1);
  });

  it('skips low-confidence and on-path rows without consuming them silently', async () => {
    const spoken: string[] = [];
    const out = await pollVisionNudges({
      sessionId: 's1',
      db: fakeDb([
        { id: 'e1', payload: offPath({ confidence: 0.3 }), createdAt: new Date(1) },
        { id: 'e2', payload: offPath({ onPath: true }), createdAt: new Date(2) },
        { id: 'e3', payload: offPath({ observation: 'the garlic is burning' }), createdAt: new Date(3) },
      ]) as never,
      injectNudge: (t) => spoken.push(t),
    });
    expect(out).toHaveLength(1);
    expect(spoken[0]).toContain('garlic is burning');
  });

  it('never throws when the DB is unavailable', async () => {
    const broken = {
      query: { sessionEvents: { findMany: async () => { throw new Error('db down'); } } },
    };
    await expect(
      pollVisionNudges({ sessionId: 's1', db: broken as never, injectNudge: () => {} }),
    ).resolves.toEqual([]);
  });

  it('never lets a throwing injectNudge escape and break the loop', async () => {
    const out = await pollVisionNudges({
      sessionId: 's1',
      db: fakeDb([{ id: 'e1', payload: offPath(), createdAt: new Date() }]) as never,
      injectNudge: () => { throw new Error('socket closed'); },
    });
    expect(out).toEqual([]); // failed injection is not counted as spoken text
  });
});

describe('parseTimeLeft — GoAway deadline', () => {
  it('parses the string form the API actually sends', () => {
    expect(parseTimeLeft('10s')).toBe(10_000);
    expect(parseTimeLeft('500ms')).toBe(500);
    expect(parseTimeLeft('2m')).toBe(120_000);
  });

  it('parses a bare numeric deadline (previously returned null)', () => {
    expect(parseTimeLeft(12)).toBe(12_000);
    expect(parseTimeLeft(0)).toBe(0);
  });

  it('returns null for absent or unparseable values', () => {
    expect(parseTimeLeft(undefined)).toBeNull();
    expect(parseTimeLeft('soon')).toBeNull();
    expect(parseTimeLeft(null)).toBeNull();
  });
});

describe('vision ticker — keyframe sampling on step change', () => {
  beforeEach(() => resetVisionTicker('s2'));

  const trigger = () => {
    const calls: string[] = [];
    return { calls, fn: async (_t: string, p: Record<string, unknown>) => { calls.push(String(p.stepOrder)); return true; } };
  };

  it('throttles same-step dispatches to the 30s interval', async () => {
    const t = trigger();
    let now = 1_000_000;
    const deps = { sessionId: 's2', sourceUrl: 'https://x/v.mp4', trigger: t.fn, now: () => now };
    // Bypass the env guards the ticker applies in production.
    process.env.GEMINI_API_KEY = 'k';
    process.env.TRIGGER_SECRET_KEY = 'k';
    expect(await maybeEnqueueVisionDiff(deps, 1, 'AAA')).toBe(true);
    now += 1_000;
    expect(await maybeEnqueueVisionDiff(deps, 1, 'AAA')).toBe(false);
    expect(t.calls).toEqual(['1']);
  });

  it('dispatches on a step change inside the 30s window (FR-3.4 "plus on step change")', async () => {
    const t = trigger();
    let now = 1_000_000;
    const deps = { sessionId: 's2', sourceUrl: 'https://x/v.mp4', trigger: t.fn, now: () => now };
    process.env.GEMINI_API_KEY = 'k';
    process.env.TRIGGER_SECRET_KEY = 'k';
    await maybeEnqueueVisionDiff(deps, 1, 'AAA');
    now += MIN_STEP_CHANGE_GAP_MS + 1;
    expect(await maybeEnqueueVisionDiff(deps, 2, 'AAA')).toBe(true);
    expect(t.calls).toEqual(['1', '2']);
  });

  it('never dispatches without a source video (nothing to compare against)', async () => {
    const t = trigger();
    const out = await maybeEnqueueVisionDiff(
      { sessionId: 's3', sourceUrl: null, trigger: t.fn, now: () => 1_000_000 },
      1,
      'AAA',
    );
    expect(out).toBe(false);
    expect(t.calls).toEqual([]);
  });
});