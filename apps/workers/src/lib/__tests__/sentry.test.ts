// Worker crash reporting (src/lib/sentry.ts) must be optional and must never
// break a job. No DSN → no-op; with a DSN → init + capture with tags; a
// throwing SDK → swallowed.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fresh module per test: the module memoises its init promise.
async function freshSentry() {
  vi.resetModules();
  return await import('../sentry');
}

const capture = vi.fn();
const init = vi.fn();
const flush = vi.fn(async () => true);

vi.mock('@sentry/node', () => ({
  default: {
    init: (...a: unknown[]) => init(...a),
    captureException: (e: unknown, scope?: (s: { setTag: Function; setExtra: Function }) => void) => {
      capture(e);
      scope?.({ setTag: vi.fn(), setExtra: vi.fn() });
    },
    flush: () => flush(),
  },
}));

describe('worker sentry', () => {
  beforeEach(() => {
    init.mockClear();
    capture.mockClear();
  });

  it('is a no-op without a DSN', async () => {
    const s = await freshSentry();
    await s.initWorkerSentry({} as NodeJS.ProcessEnv);
    s.captureWorkerError(new Error('x'), { task: 't' });
    await s.flushWorkerSentry();
    expect(init).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('initialises once and captures with tags when a DSN is set', async () => {
    const s = await freshSentry();
    const env = { SENTRY_DSN: 'https://k@example.invalid/1' } as NodeJS.ProcessEnv;
    await s.initWorkerSentry(env);
    await s.initWorkerSentry(env); // second call must not re-init
    s.captureWorkerError(new Error('boom'), { task: 'agent-run', runId: 'r1' });
    await s.flushWorkerSentry();
    expect(init).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('never throws when the SDK does', async () => {
    const s = await freshSentry();
    await s.initWorkerSentry({ SENTRY_DSN: 'https://k@example.invalid/1' } as NodeJS.ProcessEnv);
    capture.mockImplementationOnce(() => {
      throw new Error('sdk exploded');
    });
    expect(() => s.captureWorkerError(new Error('x'))).not.toThrow();
  });
});
