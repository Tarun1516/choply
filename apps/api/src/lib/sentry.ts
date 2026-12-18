// Server-side crash reporting (Sentry), the counterpart to the mobile client's
// lib/sentry.ts. SENTRY_DSN was declared in env.ts but nothing ever consumed it,
// so API/worker errors only reached stdout. Like the mobile module this stays
// optional: the SDK is resolved lazily, and with no DSN (or no SDK installed)
// every export is a quiet no-op instead of a startup dependency.
//
// Correlation contract: every captured event carries the request id the client
// received in `X-Request-Id`, so a user's screenshot of the error joins to the
// server event. `error` objects are reported with their API code as a tag.

interface SentryScope {
  setTag(key: string, value: string): void;
  setExtra(key: string, value: unknown): void;
}
interface SentryLike {
  init(options: Record<string, unknown>): void;
  captureException(err: unknown, scope?: (s: SentryScope) => void): unknown;
  flush?(timeoutMs?: number): Promise<boolean>;
}

let sentry: SentryLike | null = null;
let initPromise: Promise<void> | null = null;

/** Initialise once. Safe to call on every request (Workers isolate reuse). */
export function initServerSentry(env: { SENTRY_DSN?: string; ENVIRONMENT?: string }): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const dsn = env.SENTRY_DSN?.trim();
    if (!dsn) return;
    try {
      const mod = (await import('@sentry/node' as string)) as Partial<SentryLike> & { default?: Partial<SentryLike> };
      const S = (mod.default ?? mod) as SentryLike;
      if (typeof S.init !== 'function') return;
      S.init({
        dsn,
        environment: env.ENVIRONMENT ?? 'development',
        tracesSampleRate: 0.1,
        // Never ship request bodies or cookies: they carry recipe content,
        // tokens and vault material (docs/10 §1.3).
        sendDefaultPii: false,
      });
      sentry = S;
    } catch {
      sentry = null; // SDK not installed in this deployment — log-only.
    }
  })();
  return initPromise;
}

export function captureServerError(
  error: unknown,
  context: { requestId?: string; code?: string; route?: string; userId?: string } = {},
): void {
  if (!sentry) return;
  try {
    sentry.captureException(error, (scope) => {
      if (context.requestId) scope.setTag('request_id', context.requestId);
      if (context.code) scope.setTag('api_error_code', context.code);
      if (context.route) scope.setTag('route', context.route);
      if (context.userId) scope.setTag('user_id', context.userId);
    });
  } catch {
    /* crash reporting must never break the error path */
  }
}

/** Await pending sends at the end of a request/run; no-op without a DSN. */
export async function flushServerSentry(timeoutMs = 2_000): Promise<void> {
  await sentry?.flush?.(timeoutMs).catch(() => undefined);
}
