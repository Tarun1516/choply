// Server-side crash reporting (Sentry), the counterpart to the mobile client's
// lib/sentry.ts. The API runs on Cloudflare Workers, so this is the Cloudflare
// SDK: src/worker.ts wraps the app with it, which sets the client up for each
// request and sends queued events after the response. Without SENTRY_DSN (and
// under tests or the local stack, which call the app directly) every call here
// does nothing.
//
// Correlation contract: every captured event carries the request id the client
// received in `X-Request-Id`, so a user's screenshot of the error joins to the
// server event. `error` objects are reported with their API code as a tag.

import { captureException, type CloudflareOptions } from '@sentry/cloudflare';
import { scrubEvent } from '@choply/shared';

export function sentryOptions(env: { SENTRY_DSN?: string; ENVIRONMENT?: string }): CloudflareOptions {
  return {
    dsn: env.SENTRY_DSN?.trim() || undefined,
    environment: env.ENVIRONMENT ?? 'development',
    tracesSampleRate: 0.1,
    // Whole transactions rather than streamed spans, so that
    // beforeSendTransaction below sees (and cleans) every URL.
    traceLifecycle: 'static',
    // Never ship request bodies, cookies or headers: they carry recipe content,
    // tokens and vault material (docs/10 §1.3).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], databaseQueryData: false },
    beforeSend: (event) => scrubEvent(event),
    beforeSendTransaction: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubEvent(breadcrumb),
  };
}

export function captureServerError(
  error: unknown,
  context: { requestId?: string; code?: string; route?: string; userId?: string } = {},
): void {
  try {
    const tags: Record<string, string> = {};
    if (context.requestId) tags.request_id = context.requestId;
    if (context.code) tags.api_error_code = context.code;
    if (context.route) tags.route = context.route;
    if (context.userId) tags.user_id = context.userId;
    captureException(error, { tags });
  } catch {
    /* crash reporting must never break the error path */
  }
}
