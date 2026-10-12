// Resume-snapshot tests — pure serialize/parse/step-math only (SecureStore is
// absent in node, so the async save/get wrappers stay untested here).
import { describe, it, expect } from 'vitest';
import { serializeActiveSession, parseActiveSessionSnapshot } from '../lib/powersync';
import { resolveResumeStep } from '../lib/useResumeSnapshot';

const tasks = [
  { taskOrder: 1, status: 'completed' },
  { taskOrder: 2, status: 'active' },
  { taskOrder: 3, status: 'pending' },
];

describe('serialize/parseActiveSessionSnapshot', () => {
  it('round-trips id + taskOrder', () => {
    const raw = serializeActiveSession({ sessionId: 's1', taskOrder: 2, updatedAt: '2026-01-01T00:00:00.000Z' });
    expect(parseActiveSessionSnapshot(raw)).toEqual({ sessionId: 's1', taskOrder: 2, updatedAt: '2026-01-01T00:00:00.000Z' });
  });

  it('accepts legacy plain-id values', () => {
    expect(parseActiveSessionSnapshot('s1')).toEqual({ sessionId: 's1', taskOrder: null, updatedAt: '' });
  });

  it('rejects empty and malformed values', () => {
    expect(parseActiveSessionSnapshot(null)).toBeNull();
    expect(parseActiveSessionSnapshot('')).toBeNull();
    expect(parseActiveSessionSnapshot('   ')).toBeNull();
    expect(parseActiveSessionSnapshot('{nope')).toBeNull();
    expect(parseActiveSessionSnapshot('{}')).toBeNull();
    expect(parseActiveSessionSnapshot('{"sessionId":123}')).toBeNull();
  });

  it('nulls non-numeric taskOrder', () => {
    expect(parseActiveSessionSnapshot('{"sessionId":"s1","taskOrder":"2"}')).toEqual({
      sessionId: 's1',
      taskOrder: null,
      updatedAt: '',
    });
  });
});

describe('resolveResumeStep', () => {
  it('hides without snapshot, session, or tasks', () => {
    expect(resolveResumeStep(null, 's1', tasks).showBanner).toBe(false);
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: 2, updatedAt: '' }, undefined, tasks).showBanner).toBe(false);
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: 2, updatedAt: '' }, 's1', []).showBanner).toBe(false);
  });

  it('hides for another session id', () => {
    expect(resolveResumeStep({ sessionId: 'other', taskOrder: 2, updatedAt: '' }, 's1', tasks).showBanner).toBe(false);
  });

  it('resumes at the saved order while still open', () => {
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: 2, updatedAt: '' }, 's1', tasks)).toEqual({
      showBanner: true,
      stepN: 2,
    });
  });

  it('falls back to the first open step when the saved one is done', () => {
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: 1, updatedAt: '' }, 's1', tasks)).toEqual({
      showBanner: true,
      stepN: 2,
    });
  });

  it('uses the first open step for legacy id-only snapshots', () => {
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: null, updatedAt: '' }, 's1', tasks)).toEqual({
      showBanner: true,
      stepN: 2,
    });
  });

  it('hides when everything is done', () => {
    const done = tasks.map((x) => ({ ...x, status: 'completed' }));
    expect(resolveResumeStep({ sessionId: 's1', taskOrder: 3, updatedAt: '' }, 's1', done).showBanner).toBe(false);
  });
});
