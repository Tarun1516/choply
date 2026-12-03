// Middleware 2 — rateLimit (spec §5.3): edge token buckets in KV, per-plan
// table. 429s always include Retry-After + X-RateLimit-* headers.
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import { err } from './errors';

/** Token-bucket rates per plan (requests/min) — API spec §5.3 table. */
const GENERAL_RPM: Record<string, number> = { free: 300, pro: 600, ai_pro_plus: 900, team: 1200, enterprise: 1200 };

export interface RateLimitOptions {
  /** Bucket key prefix, e.g. 'imports'. Defaults to 'general'. */
  bucket?: string;
  /** Per-plan requests/min; falls back to GENERAL_RPM. */
  perPlanRpm?: Record<string, number>;
  /**
   * Two-stage enforcement (docs/06 §5.1 + X1 fix):
   * - 'pre' runs before auth: anonymous flood protection keyed by IP at the
   *   Free anonymous budget (entitlement is not resolved yet).
   * - 'post' runs after entitlement: per-plan budget keyed by user id.
   * Defaults to 'pre' for backwards compatibility.
   */
  stage?: 'pre' | 'post';
}

export function rateLimit(opts: RateLimitOptions = {}): MiddlewareHandler<{ Bindings: Env }> {
  const stage = opts.stage ?? 'pre';
  return async (c, next) => {
    // Cloudflare's native rate-limit binding is atomic at the edge and is the
    // authoritative ceiling when configured. KV remains the per-plan counter
    // (and the local/dev fallback). A missing binding is a deployment
    // misconfiguration, not an abusive caller: use whichever limiter exists,
    // and only shed the limiter when neither is present.
    if (!c.env.RATE_LIMIT_KV && !c.env.RATE_LIMITER) {
      console.error('[rateLimit] no RATE_LIMIT_KV or RATE_LIMITER binding — limiter disabled for this request');
      await next();
      return;
    }
    if (stage === 'post' && !c.get('entitlement')) {
      // No entitlement resolved (should not happen on authed routes) —
      // fail open to the pre-auth bucket rather than mis-bucketing.
      await next();
      return;
    }
    const tier = stage === 'post' ? ((c.get('entitlement')?.tier ?? 'free') as string) : 'free';
    const rpm = opts.perPlanRpm?.[tier] ?? GENERAL_RPM[tier] ?? GENERAL_RPM.free!;
    const identity =
      stage === 'post'
        ? (c.get('user')?.id ?? c.req.header('CF-Connecting-IP') ?? 'anon')
        : (c.req.header('CF-Connecting-IP') ?? 'anon');
    const key = `${opts.bucket ?? 'general'}:${stage}:${identity}`;

    const window = 60; // 60s window
    const now = Math.floor(Date.now() / 1000);
    const slot = Math.floor(now / window);
    const kvKey = `rl:${key}:${slot}`;

    const reset = (slot + 1) * window;

    // Hard ceiling: one atomic edge decision even when several isolates handle
    // the same key concurrently. The binding's configured limit is deployment
    // policy; the per-plan KV counter below is the exact product limit.
    if (c.env.RATE_LIMITER) {
      const { success } = await c.env.RATE_LIMITER.limit({ key });
      if (!success) {
        const retryAfter = Math.max(1, reset - now);
        c.header('X-RateLimit-Limit', String(rpm));
        c.header('X-RateLimit-Remaining', '0');
        c.header('X-RateLimit-Reset', String(reset));
        c.header('Retry-After', String(retryAfter));
        throw err.rateLimited(retryAfter);
      }
    }

    const count = c.env.RATE_LIMIT_KV ? Number((await c.env.RATE_LIMIT_KV.get(kvKey)) ?? 0) : 0;
    const remaining = Math.max(0, rpm - count);
    c.header('X-RateLimit-Limit', String(rpm));
    c.header('X-RateLimit-Remaining', String(remaining));
    c.header('X-RateLimit-Reset', String(reset));

    if (count >= rpm) {
      const retryAfter = Math.max(1, reset - now);
      c.header('Retry-After', String(retryAfter));
      throw err.rateLimited(retryAfter);
    }

    // KV expiration must be ≥60s in the future (Cloudflare + Miniflare
    // enforce this): pad past the window edge. Key includes the slot so the
    // extra TTL never leaks counts across windows.
    if (c.env.RATE_LIMIT_KV) {
      await c.env.RATE_LIMIT_KV.put(kvKey, String(count + 1), { expiration: reset + 60 });
    }
    await next();
  };
}
