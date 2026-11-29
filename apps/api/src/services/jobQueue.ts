// Fire-and-forget job enqueue to Trigger.dev over HTTPS.
// The API runs on Cloudflare Workers — no TCP, no SDK runtime — so triggers go
// through the public REST endpoint with a bearer secret. Enqueue failures are
// logged and swallowed: the request path must never break because the queue
// is down (rows are durable; POST /imports/:id/retry and crons recover them).
import type { Env } from '../env';

const TRIGGER_API = 'https://api.trigger.dev/api/v1';

export type TaskId =
  | 'extract-recipe'
  | 'session-summary'
  | 'memory-embed'
  | 'agent-run'
  | 'vision-diff'
  | 'grocery-price-refresh'
  | 'workspace-key-rotation'
  | 'community-moderation-sweep'
  | 'community-moderation'
  | 'saml-assertion'
  | 'account-purge'
  | 'audit-retention-sweep'
  | 'sso-scim'
  | 'admin-console-cron'
  | 'heirloom-process'
  // §9.8 (new_features.md): NF4 insight generation, NF3 monthly rollup
  // (savings-sweep is also cron-scheduled in the worker).
  | 'technique-insight'
  | 'savings-sweep'
  // M6 D11 phase 2: real Beckn buyer-side init (fail-closed without creds).
  | 'ondc-buyer';

export async function triggerTask(
  env: Env,
  taskId: TaskId,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const key = env.TRIGGER_SECRET_KEY;
  if (!key) {
    console.warn(`[jobQueue] TRIGGER_SECRET_KEY unset — ${taskId} not enqueued`);
    return false;
  }
  try {
    const res = await fetch(`${TRIGGER_API}/tasks/${taskId}/trigger`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload }),
    });
    if (!res.ok) {
      // 409/422 from Trigger.dev still mean "accepted or duplicate" in some
      // versions; only hard auth/config errors matter for the log.
      console.error(`[jobQueue] ${taskId} trigger failed ${res.status}`);
    }
    return res.ok;
  } catch (e) {
    console.error('[jobQueue] trigger network error', taskId, e);
    return false;
  }
}
