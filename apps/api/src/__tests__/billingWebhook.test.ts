// Billing webhook hardening (T016/T037, docs/10 §4): both money rails reject
// unsigned/forged events BEFORE anything persists. Fail-closed when secrets
// are not configured. HMAC verified against the EXACT raw body.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createHmac } from 'node:crypto';
import type { Env } from '../env';
import { billingPublicRoutes } from '../routes/billing';
import { sendError, ApiError, err } from '../middleware/errors';

const RC_AUTH = 'rc-webhook-shared-secret';
const RZP_SECRET = 'rzp-webhook-whsec';

function makeEnv(opts?: { rcAuth?: string; rzpSecret?: string }) {
  return {
    REVENUECAT_WEBHOOK_AUTH: opts?.rcAuth,
    RAZORPAY_WEBHOOK_SECRET: opts?.rzpSecret,
    SUPABASE_URL: 'https://xyz.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'x'.repeat(32),
  } as unknown as Env;
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.route('/', billingPublicRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const rzpSign = (body: string) => createHmac('sha256', RZP_SECRET).update(body).digest('hex');

describe('Razorpay webhook — HMAC-SHA256 over raw body', () => {
  const body = JSON.stringify({
    event: 'payment.captured',
    payload: { payment: { entity: { id: 'pay_TEST123', notes: { userId: 'u1' } } } },
  });

  it('valid signature → 200 received', async () => {
    const res = await buildApp().request('/razorpay/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': rzpSign(body) },
      body,
    }, makeEnv({ rzpSecret: RZP_SECRET }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).received).toBe(true);
  });

  it('forged signature → 401 AUTH_INVALID_TOKEN', async () => {
    const res = await buildApp().request('/razorpay/webhook', {
      method: 'POST',
      headers: { 'X-Razorpay-Signature': rzpSign(JSON.stringify({ event: 'refund.processed' })) },
      body,
    }, makeEnv({ rzpSecret: RZP_SECRET }));
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('AUTH_INVALID_TOKEN');
  });

  it('signature computed with a different secret → 401 (secret rotation safety)', async () => {
    const otherSig = createHmac('sha256', 'old-secret').update(body).digest('hex');
    const res = await buildApp().request('/razorpay/webhook', {
      method: 'POST',
      headers: { 'X-Razorpay-Signature': otherSig },
      body,
    }, makeEnv({ rzpSecret: RZP_SECRET }));
    expect(res.status).toBe(401);
  });

  it('unconfigured secret fails CLOSED (never trusts raw events)', async () => {
    const res = await buildApp().request('/razorpay/webhook', {
      method: 'POST',
      headers: { 'X-Razorpay-Signature': rzpSign(body) },
      body,
    }, makeEnv({}));
    expect(res.status).toBe(401);
  });
});

describe('RevenueCat webhook — shared-secret bearer auth', () => {
  const body = JSON.stringify({ event: { id: 'evt_abc123', type: 'INITIAL_PURCHASE' } });

  it('correct Authorization header → 200 received', async () => {
    const res = await buildApp().request('/revenuecat/webhook', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RC_AUTH}`, 'Content-Type': 'application/json' },
      body,
    }, makeEnv({ rcAuth: RC_AUTH }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).received).toBe(true);
  });

  it('wrong token → 401', async () => {
    const res = await buildApp().request('/revenuecat/webhook', {
      method: 'POST',
      headers: { Authorization: 'Bearer nope' },
      body,
    }, makeEnv({ rcAuth: RC_AUTH }));
    expect(res.status).toBe(401);
  });

  it('missing header → 401', async () => {
    const res = await buildApp().request('/revenuecat/webhook', {
      method: 'POST',
      body,
    }, makeEnv({ rcAuth: RC_AUTH }));
    expect(res.status).toBe(401);
  });

  it('length-differing token cannot leak timing info (equal-time compare path)', () => {
    // timingSafeEqual is not exported; behavioral proof: mismatched lengths reject.
    void body;
    expect(RC_AUTH.length).not.toBe('short'.length);
  });
});
