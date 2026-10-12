// Shared analytics emitter (PRD §11). Single source so the API (authoritative
// transactional events) and the workers (agent_run, import_completed, …) emit
// through one catalog-validated path.
//
// Fail-open by design: a missing PostHog key must never fail the caller. With
// no provider configured we still emit a structured `[analytics]` log line
// (queryable in log sinks); when POSTHOG_HOST + a key are set we also POST
// /capture/ via `waitUntil` when available (Cloudflare Workers).
import { ANALYTICS_EVENTS } from '../constants/analyticsEvents';

const ALLOWED = new Set<string>(Object.values(ANALYTICS_EVENTS));

function posthogConfig(env?: object): { host: string; key: string } | null {
  const e = (env ?? {}) as Record<string, string | undefined>;
  const host = e.POSTHOG_HOST?.trim();
  const key = e.POSTHOG_SERVER_KEY?.trim() ?? e.EXPO_PUBLIC_POSTHOG_KEY?.trim();
  if (!host || !key) return null;
  return { host: host.replace(/\/$/, ''), key };
}

/**
 * Emit one analytics event. Never throws — analytics must not break a request or
 * a job. Unknown event names (off the catalog) are dropped with a warning so a
 * typo fails a log grep, not silently invents a metric.
 */
export function trackEvent(
  env: object | undefined,
  distinctId: string | null,
  event: string,
  props: Record<string, unknown> = {},
  waitUntil?: (p: Promise<unknown>) => void,
): void {
  try {
    if (ALLOWED.size > 0 && !ALLOWED.has(event)) {
      console.warn(`[analytics] unknown event dropped: ${event}`);
      return;
    }
    const payload = { event, distinctId: distinctId ?? 'anonymous', properties: props, at: new Date().toISOString() };
    const ph = posthogConfig(env);
    if (ph) {
      const body = JSON.stringify({ api_key: ph.key, event, distinct_id: distinctId ?? 'anonymous', properties: { ...props } });
      const p = fetch(`${ph.host}/capture/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
        .catch((e) => console.warn('[analytics] posthog capture failed', e instanceof Error ? e.message : e));
      if (waitUntil) waitUntil(p);
      else void p;
    }
    console.log(`[analytics] ${JSON.stringify(payload)}`);
  } catch {
    /* analytics must never break the caller */
  }
}
