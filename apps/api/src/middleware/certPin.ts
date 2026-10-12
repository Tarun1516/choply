// Middleware — certificate pinning enforcement (docs/10 §6.1, docs/CERT_PINS.md).
// The mobile app sends the SPKI pin it validated server-side as the
// `X-Cert-Pin` header (set at native build time from `extra.certPins`).
//
// Behavior:
//   - Non-production hosts and unset CERT_PIN_ALLOWLIST → soft-log only
//     (never blocks), so dev/preview keep working.
//   - Production + allowlist configured → the presented pin MUST be in the
//     allowlist, else 403 CERT_PIN_FAILED (fail-closed). A missing header is
//     also a 403 in production when the allowlist is set.
//
// The allowlist lives in env (CERT_PIN_ALLOWLIST, comma-separated) so pin
// rotation is a deploy-time change, not a code change.
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';

declare module 'hono' {
  interface ContextVariableMap {
    certPinPresent: boolean;
  }
}

export function certPin(): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const allowlist = (c.env.CERT_PIN_ALLOWLIST ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const isProd =
      c.req.header('X-Forwarded-Env') === 'production' || c.req.url.startsWith('https://');
    const presented = c.req.header('X-Cert-Pin');

    if (allowlist.length === 0 || !isProd) {
      // Dev/soft-launch: observe, don't block.
      if (!presented) {
        console.warn('[certPin] X-Cert-Pin header missing (soft mode)', {
          path: c.req.path,
          method: c.req.method,
        });
      }
      c.set('certPinPresent', Boolean(presented));
      return next();
    }

    if (!presented) {
      c.set('certPinPresent', false);
      return c.json({ error: { code: 'CERT_PIN_FAILED', message: 'X-Cert-Pin header required' } }, 403);
    }
    if (!allowlist.includes(presented)) {
      c.set('certPinPresent', false);
      return c.json({ error: { code: 'CERT_PIN_FAILED', message: 'Presented certificate pin is not in the allowlist' } }, 403);
    }

    c.set('certPinPresent', true);
    await next();
  };
}
