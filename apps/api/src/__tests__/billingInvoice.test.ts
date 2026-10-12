// GST invoice endpoint tests (M6): preview math, booked-invoice ledger
// lookup, and honest fail-closed behavior when the seller GSTIN is missing.
// No live Razorpay calls — the webhook ledger row is the source of truth.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { billingRoutes } from '../routes/billing';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';

function buildApp(db: DbClient | null, env: Record<string, string> = {}) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/billing', billingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

function baseEnv(extra: Record<string, string> = {}) {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'secret',
    R2_PUBLIC_BASE: 'https://r2.example',
    CHOPLY_GSTIN: '29ABCDE1234F1Z5',
    CHOPLY_SELLER_STATE: '29',
    ...extra,
  } as unknown as Env;
}

 
function mockDb(over: Record<string, any> = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
  } as unknown as DbClient;
}

 
const q1 = (v: any) => ({ findFirst: async () => v, findMany: async () => [] });

describe('GET /billing/invoice/preview (pure GST math, no DB)', () => {
  it('intra-state GSTIN splits CGST+SGST 50/50', async () => {
    const request = buildApp(null);
    const res = await request(
      '/billing/invoice/preview?amountMinor=10000&gstin=29ABCDE1234F1Z5&seq=7',
      {},
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.taxMinor).toBe(1800);
    expect(body.totalMinor).toBe(11800);
    expect(body.breakup).toEqual({ cgstMinor: 900, sgstMinor: 900, igstMinor: 0, type: 'CGST+SGST' });
    expect(body.invoiceNumber).toMatch(/^CHOPLY\/\d{2}-\d{2}\/000007$/);
  });

  it('inter-state GSTIN bills IGST', async () => {
    const request = buildApp(null);
    const res = await request(
      '/billing/invoice/preview?amountMinor=10000&gstin=27ABCDE1234F1Z5',
      {},
      baseEnv(),
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.breakup).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 1800, type: 'IGST' });
  });

  it('missing amountMinor → 400', async () => {
    const request = buildApp(null);
    expect((await request('/billing/invoice/preview', {}, baseEnv())).status).toBe(400);
  });

  it('invalid customer GSTIN → 400 (never silently intra-state)', async () => {
    const request = buildApp(null);
    expect((await request('/billing/invoice/preview?amountMinor=100&gstin=nope', {}, baseEnv())).status).toBe(400);
  });

  it('missing seller GSTIN fails closed with GSTIN_NOT_CONFIGURED', async () => {
    const request = buildApp(null);
    const env = baseEnv();
    delete (env as unknown as Record<string, string | undefined>).CHOPLY_GSTIN;
    const saved = process.env.CHOPLY_GSTIN;
    delete process.env.CHOPLY_GSTIN;
    try {
      const res = await request('/billing/invoice/preview?amountMinor=100', {}, env);
      expect(res.status).toBe(502);
      expect(((await res.json()) as Record<string, any>).error.message).toContain('GSTIN_NOT_CONFIGURED');
    } finally {
      if (saved !== undefined) process.env.CHOPLY_GSTIN = saved;
    }
  });
});

describe('GET /billing/invoice/:runId (ledger-backed, no live Razorpay)', () => {
  const event = { railEventId: 'pay_TEST123', payload: { amountMinor: 34900 } };
  const profile = { id: USER, displayName: 'Chef', email: 'chef@x.co' };
  const db = () =>
    mockDb({
      billingEvents: q1(event),
      profiles: q1(profile),
      addonPurchases: q1(null),
    });

  it('issues totals from the ledger row with the configured GSTIN', async () => {
    const request = buildApp(db());
    const res = await request('/billing/invoice/pay_TEST123', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.totals.subtotalMinor).toBe(34900);
    expect(body.totals.taxMinor).toBe(Math.round(34900 * 0.18));
    expect(body.totals.totalMinor).toBe(body.totals.subtotalMinor + body.totals.taxMinor);
    expect(body.supplier.gstin).toBe('29ABCDE1234F1Z5');
    expect(body.supplier.gstin).not.toBe('29AAACC1234E1Z9');
    expect(body.invoiceNumber).toMatch(/^CHOPLY\//);
  });

  it('unknown runId → 404', async () => {
    const request = buildApp(mockDb({ billingEvents: q1(null) }));
    expect((await request('/billing/invoice/nope', {}, baseEnv())).status).toBe(404);
  });

  it('invalid gstin query → 400', async () => {
    const request = buildApp(db());
    expect((await request('/billing/invoice/pay_TEST123?gstin=nope', {}, baseEnv())).status).toBe(400);
  });
});
