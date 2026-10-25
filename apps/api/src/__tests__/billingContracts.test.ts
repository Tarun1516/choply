// Billing contract tests (P0-2).
//
// Regression cover for three client↔server shape breaks that made the whole
// paywall/billing surface dead at runtime:
//   1. GET /billing/plans      served `{ data }` while the client read `.plans`
//   2. GET /billing/entitlements served `{ plan, ... }` while the client read `.tier`
//   3. GET /billing/invoices   did not exist at all (client silently caught 404)
//
// These assert the SERVED shape so the mobile client can be typed against it.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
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

  // changes.md §1 — AI Pro+ repriced ₹699 → ₹899 monthly, ₹5,999 → ₹7,999
  // yearly, alongside the partner-minute cut (§2: 1,000 → 250). The served
  // price IS the charged price: POST /billing/razorpay/order multiplies this
  // by 100, so 899 here means 89900 paise on the order.
  it('serves the repriced AI Pro+ at ₹899 / ₹7,999 (changes.md §1)', async () => {
    const res = await buildApp(mockDb())('/billing/plans', {}, { ...env } as never);
    const body = (await res.json()) as { data: Array<{ id: string; monthlyInr: number; yearlyInr: number }> };
    const aiProPlus = body.data.find((p) => p.id === 'ai_pro_plus')!;
    expect(aiProPlus.monthlyInr).toBe(899);
    expect(aiProPlus.yearlyInr).toBe(7999);
  });

  // changes.md §1 — the ₹99/+60min and ₹399/+300min add-ons were checked
  // against the new COGS and are already correctly priced; they must not
  // drift while the tiers reprice.
  it('keeps the minute-pack add-ons at ₹99 and ₹399', async () => {
    const res = await buildApp(mockDb())('/billing/plans', {}, { ...env } as never);
    const body = (await res.json()) as { addons: Array<{ id: string; priceInr: number }> };
    expect(body.addons.find((a) => a.id === 'partner_min_60')!.priceInr).toBe(99);
    expect(body.addons.find((a) => a.id === 'partner_min_300')!.priceInr).toBe(399);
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

  // changes.md §1/§2 — the entitlement build must carry the NEW partner-minute
  // ladder, not just "greater than zero".
  it('builds the 250-minute AI Pro+ entitlement (changes.md §1)', () => {
    const v = buildEntitlements('ai_pro_plus');
    expect(v.entitlements.partnerMinutesPerMonth).toBe(250);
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
    // changes.md §2 — Free drops to 5 partner minutes; the vision trial is
    // the first 2 of them (one cap), still flagged `trial`.
    expect(v.entitlements.partnerMinutesPerMonth).toBe(5);
    expect(v.entitlements.visionMode).toBe('trial');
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

// P5 (missing.md §5): the RevenueCat verification key must come from `c.env`
// (Workers runtime config), and a missing key must fail LOUD rather than
// silently degrading to the weaker billing_events lookup path.
describe('POST /billing/addons — RevenueCat verification', () => {
  afterEach(() => vi.unstubAllGlobals());

  const post = (body: unknown) => ({
    method: 'POST' as const,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  /** Fake db for the addons route: resolveTier + creditAddon surfaces only. */
  function addonsDb(): DbClient {
    const chain = () => {
      const self: any = {
        values() { return self; },
        onConflictDoNothing() { return self; },
        onConflictDoUpdate() { return self; },
        returning() { return Promise.resolve([{ id: 'purchase-uuid-1' }]); },
        then(res: any) { return Promise.resolve([]).then(res); },
      };
      return self;
    };
    return {
      query: {
        subscriptions: {
          findFirst: async () => ({ planTier: 'pro', rail: 'razorpay', status: 'active', term: 'monthly', currentPeriodEnd: new Date('2026-12-01T00:00:00Z') }),
        },
        addonPurchases: { findFirst: async () => null },
        usageCounters: { findFirst: async () => null },
      },
      insert: () => chain(),
      update: () => chain(),
    } as unknown as DbClient;
  }

  const envWithRc = { ...env, REVENUECAT_API_KEY: 'rc_key_123' } as unknown as Env;

  it('fails LOUD (502) when REVENUECAT_API_KEY is absent — never the weaker event-lookup path', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const res = await buildApp(addonsDb())('/billing/addons', post({
      addonId: 'partner_min_60', rail: 'revenuecat', receiptOrOrderId: 'rc_rcpt_1',
    }), { ...env } as never);

    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('PROVIDER_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('verifies via the RevenueCat REST API using the c.env key before crediting', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        subscriber: { entitlements: { partner_minutes_60: { expires_date: '2027-01-01T00:00:00Z' } } },
      }),
    }) as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);

    const res = await buildApp(addonsDb())('/billing/addons', post({
      addonId: 'partner_min_60', rail: 'revenuecat', receiptOrOrderId: 'rc_rcpt_1',
    }), envWithRc);

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.addonPurchaseId).toBe('purchase-uuid-1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.revenuecat.com/v1/subscribers/user-1');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer rc_key_123');
  });

  it('rejects the purchase when the RevenueCat entitlement is absent or expired', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ subscriber: { entitlements: {} } }),
    }) as unknown as Response);
    vi.stubGlobal('fetch', fetchMock);

    const res = await buildApp(addonsDb())('/billing/addons', post({
      addonId: 'partner_min_60', rail: 'revenuecat', receiptOrOrderId: 'rc_rcpt_2',
    }), envWithRc);

    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });
});