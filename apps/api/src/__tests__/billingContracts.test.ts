// Billing contract tests (P0-2).
//
// Regression cover for three client↔server shape breaks that made the whole
// paywall/billing surface dead at runtime:
//   1. GET /billing/plans      served `{ data }` while the client read `.plans`
//   2. GET /billing/entitlements served `{ plan, ... }` while the client read `.tier`
//   3. GET /billing/invoices   did not exist at all (client silently caught 404)
//
// These assert the SERVED shape so the mobile client can be typed against it.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { billingRoutes, billingPublicRoutes } from '../routes/billing';
import { buildEntitlements } from '../services/billingService';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/billing', billingPublicRoutes);
  app.route('/billing', billingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

 
function mockDb(over: Record<string, any> = {}): DbClient {
  return {
    query: {
      subscriptions: {
        findFirst: async () => ({ planTier: 'pro', rail: 'razorpay', status: 'active', term: 'monthly', currentPeriodEnd: new Date('2026-12-01T00:00:00Z') }),
        findMany: async () => [
          {
            id: 's1',
            planTier: 'pro',
            term: 'monthly',
            status: 'active',
            createdAt: new Date('2026-09-15T10:00:00Z'),
          },
        ],
      },
      addonPurchases: {
        findMany: async () => [
          {
            id: 'p1',
            addon: 'partner_min_300',
            quantity: 1,
            priceMinor: 39900,
            status: 'active',
            createdAt: new Date('2026-09-01T10:00:00Z'),
          },
        ],
      },
      usageCounters: { findFirst: async () => null },
    },
    ...over,
  } as unknown as DbClient;
}

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_JWT_SECRET: 'secret',
} as unknown as Env;

describe('GET /billing/plans contract', () => {
  it('serves { data, addons } — the shape docs/06 §2.14 specifies', async () => {
    const req = buildApp(mockDb());
    const res = await req('/billing/plans', {}, { ...env } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: unknown[]; addons: unknown[] };
    expect(Array.isArray(body.data)).toBe(true);
    expect(Array.isArray(body.addons)).toBe(true);
    // The client normalizes `data` → `plans`; assert no legacy `plans` key leaks.
    expect((body as Record<string, unknown>).plans).toBeUndefined();
  });

  it('includes every PRD §8 plan tier with prices', async () => {
    const res = await buildApp(mockDb())('/billing/plans', {}, { ...env } as never);
    const body = (await res.json()) as { data: Array<{ id: string; monthlyInr: number }> };
    const ids = body.data.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['free', 'pro', 'ai_pro_plus', 'team', 'enterprise']));
    const pro = body.data.find((p) => p.id === 'pro')!;
    expect(pro.monthlyInr).toBe(349); // PRD §8
  });
});

describe('buildEntitlements contract', () => {
  it('exposes `plan` (not `tier`) with the nested §9 matrix', () => {
    const v = buildEntitlements('ai_pro_plus', 'razorpay', '2026-12-01T00:00:00Z');
    expect(v.plan).toBe('ai_pro_plus');
    expect((v as unknown as Record<string, unknown>).tier).toBeUndefined();
    expect(v.entitlements.partnerMinutesPerMonth).toBeGreaterThan(0);
    expect(Array.isArray(v.entitlements.aiVoices)).toBe(true);
  });

  it('mirrors PRD §9 for the free tier', () => {
    const v = buildEntitlements('free');
    expect(v.entitlements.socialImportsPerMonth).toBe(10);
    expect(v.entitlements.voiceNotesPerMonth).toBe(5);
    expect(v.entitlements.discoveryMsgsPerDay).toBe(15);
    expect(v.entitlements.pantryItems).toBe(40);
    expect(v.entitlements.shareLinks).toBe(3);
    expect(v.entitlements.reminders).toBe(3);
    expect(v.entitlements.memoryRetentionDays).toBe(30);
  });
});

describe('GET /billing/invoices', () => {
  it('exists and returns { data }', async () => {
    const req = buildApp(mockDb());
    const res = await req('/billing/invoices', {}, { ...env } as never);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string; amountInr: number; description: string; status: string }> };
    expect(Array.isArray(body.data)).toBe(true);
  });

  it('converts paise to rupees and labels add-ons', async () => {
    const req = buildApp(mockDb());
    const res = await req('/billing/invoices', {}, { ...env } as never);
    const body = (await res.json()) as { data: Array<{ amountInr: number; description: string; status: string }> };
    const row = body.data.find((r) => r.description.includes('300'));
    expect(row).toBeDefined();
    expect(row!.amountInr).toBe(399); // 39900 paise → ₹399
    expect(row!.status).toBe('paid');
  });

  it('fails closed without a database', async () => {
    const res = await buildApp(null)('/billing/invoices', {}, { ...env } as never);
    expect(res.status).toBe(502);
  });
});