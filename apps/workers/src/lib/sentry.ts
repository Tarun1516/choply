// Worker crash reporting (Sentry), mirroring apps/api/src/lib/sentry.ts.
//
// Trigger.dev jobs, the BullMQ workers and the Cooking Partner agents worker
// all ran without any error reporting: a failed run only reached Trigger.dev's
// run inspector or stdout. This module is optional by design: the SDK is
// resolved lazily, and with no SENTRY_DSN (or no SDK installed) every export is
// a quiet no-op, so workers keep running unchanged.
//
// Correlation contract: callers pass the identifiers they already have (task
// id, agent run id, workspace/session id) as tags, so a Sentry event joins to
// the durable row the user sees.
//
// Sentry must never break a job: every function swallows its own errors.

import { scrubEvent } from '@uneats/shared';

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

/** Initialise once per process. Safe to call from every job. */
export function initWorkerSentry(env: NodeJS.ProcessEnv = process.env): Promise<void> {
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
        environment: env.ENVIRONMENT ?? env.NODE_ENV ?? 'development',
        tracesSampleRate: 0.1,
        // So that beforeSendTransaction sees (and cleans) every URL.
        traceLifecycle: 'static',
        // Jobs carry recipe bodies, tokens and vault material (docs/10 §1.3).
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], databaseQueryData: false },
        beforeSend: scrubEvent,
        beforeSendTransaction: scrubEvent,
        beforeBreadcrumb: scrubEvent,
      });
      sentry = S;
    } catch {
      sentry = null; // SDK missing in this deployment — log-only.
    }
  })();
  return initPromise;
}

export function captureWorkerError(
  error: unknown,
  context: { task?: string; runId?: string; userId?: string; workspaceId?: string; sessionId?: string; extra?: Record<string, unknown> } = {},
): void {
  if (!sentry) return;
  try {
    sentry.captureException(error, (scope) => {
      if (context.task) scope.setTag('task', context.task);
      if (context.runId) scope.setTag('run_id', context.runId);
      if (context.userId) scope.setTag('user_id', context.userId);
      if (context.workspaceId) scope.setTag('workspace_id', context.workspaceId);
      if (context.sessionId) scope.setTag('session_id', context.sessionId);
      if (context.extra) scope.setExtra('extra', context.extra);
    });
  } catch {
    /* crash reporting must never break a job */
  }
}

/** Await pending sends at the end of a run; no-op without a DSN. */
export async function flushWorkerSentry(timeoutMs = 2_000): Promise<void> {
  await sentry?.flush?.(timeoutMs).catch(() => undefined);
}
