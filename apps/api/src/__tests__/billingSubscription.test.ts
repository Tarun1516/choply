// Subscription lifecycle (0026) + manage/cancel routes.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { billingRoutes } from '../routes/billing';
import { applyRazorpayEvent } from '../services/billingService';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';

function fakeDb(opts: { profile?: { id: string } | null; sub?: any | null } = {}) {
  const updates: Array<{ table: unknown; set: any }> = [];
  const inserts: Array<{ table: unknown; values: any }> = [];
  const execs: Array<{ text: string; params: any[] }> = [];
  const db: any = {
    query: {
      profiles: { findFirst: async () => opts.profile ?? null },
      subscriptions: { findFirst: async () => opts.sub ?? null },
    },
    update: (table: unknown) => {
      const rec: { table: unknown; set: any } = { table, set: undefined };
      updates.push(rec);
      const chain: any = {
        set(v: any) {
          rec.set = v;
          return chain;
        },
        where() {
          return Promise.resolve([]);
        },
      };
      return chain;
    },
    insert: (table: unknown) => ({
      values(v: any) {
        inserts.push({ table, values: v });
        return Promise.resolve([]);
      },
    }),
    // Definier calls (upsert/transition) record their bound arguments so
    // tests assert on them instead of on raw table updates.
    execute: async (q: any) => {
      const text = String(q?.queryChunks?.map((c: any) => (c && typeof c === 'object' && 'value' in c ? c.value.join('') : String(c))).join('') ?? q);
      execs.push({
        text,
        // drizzle interleaves raw SQL fragments (Param objects carrying a
        // string[] in .value) with the bound values themselves as plain
        // strings/booleans/ Dates/null. Keep only the latter.
        params: q?.queryChunks?.filter((c: any) =>
          c === null
            || typeof c === 'string'
            || typeof c === 'boolean'
            || (typeof c === 'object' && !Array.isArray(c.value) && !('encoder' in c) && Object.getPrototypeOf(c) === Object.prototype && false)
            || (typeof c === 'object' && c instanceof Date),
        ).filter((c: any) => !(typeof c === 'object' && c !== null && !(c instanceof Date) && Array.isArray(c.value))) ?? [],
      });
      return [];
    },
  };
  return { db: db as DbClient, updates, inserts, execs };
}

const nowSec = () => Math.floor(Date.now() / 1000);

/** Read the bound params of the definer call whose SQL contains `name`. */
function definerParams(execs: Array<{ text: string; params: any[] }>, name: string): any[] {
  const call = execs.find((e) => e.text.includes(name));
  if (!call) throw new Error(`no definer call ${name}; saw: ${execs.map((e) => e.text).join(' | ')}`);
  return call.params;
}


describe('applyRazorpayEvent — subscription lifecycle', () => {
  it('subscription.charged extends the paid period and clears a pending cancel', async () => {
    const { db, updates, execs } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1' },
    });
    const end = nowSec() + 30 * 86_400;

    const res = await applyRazorpayEvent(db, {
      event: 'subscription.charged',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'active', current_end: end, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });

    expect(res.applied).toBe(true);
    const p = definerParams(execs, 'upsert_subscription_webhook');
    expect(p).toContain('active');
    expect(p).toContain(false);
    // Timestamps are bound as text: the driver rejects a Date in raw SQL.
    expect(p).toContain(new Date(end * 1000).toISOString());
  });

  it('a mid-period cancellation keeps access and flags cancelAtPeriodEnd', async () => {
    const { db, updates, execs } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1' },
    });

    await applyRazorpayEvent(db, {
      event: 'subscription.cancelled',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'cancelled', current_end: nowSec() + 10 * 86_400, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });

    const p = definerParams(execs, 'upsert_subscription_webhook');
    expect(p).toContain('active');
    expect(p).toContain(true);
  });

  it('a cancellation whose paid period already elapsed ends access now', async () => {
    const { db, updates, execs } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1' },
    });

    await applyRazorpayEvent(db, {
      event: 'subscription.cancelled',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'cancelled', current_end: nowSec() - 86_400, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });

    const p = definerParams(execs, 'upsert_subscription_webhook');
    expect(p).toContain('cancelled');
  });

  it('subscription.halted marks the row past_due, starts grace and notifies', async () => {
    const { db, updates, inserts, execs } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1' },
    });
    const end = nowSec() + 86_400;

    await applyRazorpayEvent(db, {
      event: 'subscription.halted',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'halted', current_end: end, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });

    const p = definerParams(execs, 'upsert_subscription_webhook');
    expect(p).toContain('past_due');
    expect(p).toContain(false);
    // Params are (userId, tier, rail, status, term, periodEnd, railSubId,
    // cancelAtPeriodEnd, graceEndsAt, graceReminderSentAt).
    const graceArg = p[8] as string;
    expect(graceArg).toEqual(new Date(end * 1000 + 3 * 86_400_000).toISOString());
    const inbox = inserts.find((i) => i.table === s.inboxItems)!;
    expect(inbox.values[0].type).toBe('payment_failed');
    expect(inbox.values[0].payload.gracePeriodEndsAt).toBe(graceArg);
  });

  it('a repeated halt keeps the existing grace window and does not re-notify', async () => {
    const grace = new Date(Date.now() + 2 * 86_400_000);
    const reminded = new Date();
    const { db, inserts, execs } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1', status: 'past_due', gracePeriodEndsAt: grace, graceReminderSentAt: reminded },
    });

    await applyRazorpayEvent(db, {
      event: 'subscription.halted',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'halted', current_end: nowSec() + 86_400, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });

    expect(inserts.find((i) => i.table === s.inboxItems)).toBeUndefined();

    const { db: db2, updates, execs: execs2 } = fakeDb({
      profile: { id: USER },
      sub: { id: 'sub-row-1', railSubscriptionId: 'rzp_sub_1', status: 'past_due', gracePeriodEndsAt: grace, graceReminderSentAt: reminded },
    });
    await applyRazorpayEvent(db2, {
      event: 'subscription.halted',
      payload: {
        subscription: {
          entity: { id: 'rzp_sub_1', status: 'halted', current_end: nowSec() + 86_400, notes: { userId: USER, planTier: 'pro', term: 'monthly' } },
        },
      },
    });
    const p = definerParams(execs2, 'upsert_subscription_webhook');
    expect(p).toContain(grace.toISOString());
    expect(p).toContain(reminded.toISOString());
  });
});

describe('applyRazorpayEvent — refunds', () => {
  it('a full refund revokes the subscription and notifies the buyer', async () => {
    const { db, updates, inserts, execs } = fakeDb({ profile: { id: USER } });

    const res = await applyRazorpayEvent(db, {
      event: 'refund.processed',
      payload: {
        payment: { entity: { id: 'pay_1', amount: 34_900, notes: { userId: USER } } },
        refund: { entity: { id: 'rfnd_1', payment_id: 'pay_1', amount: 34_900, status: 'processed' } },
      },
    });

    expect(res.applied).toBe(true);
    expect(definerParams(execs, 'transition_subscription_webhook')).toContain('cancelled');
    const inbox = inserts.find((i) => i.table === s.inboxItems)!;
    expect(inbox.values[0].type).toBe('refund_issued');
    expect(inbox.values[0].userId).toBe(USER);
  });

  it('a partial refund is audited but does not revoke access', async () => {
    const { db, updates, inserts, execs } = fakeDb({ profile: { id: USER } });

    const res = await applyRazorpayEvent(db, {
      event: 'payment.refunded',
      payload: {
        payment: { entity: { id: 'pay_1', amount: 34_900, notes: { userId: USER } } },
        refund: { entity: { id: 'rfnd_2', payment_id: 'pay_1', amount: 5_000 } },
      },
    });

    expect(res.applied).toBe(true);
    expect(updates.filter((u) => u.table === s.subscriptions)).toHaveLength(0);
    expect(inserts.find((i) => i.table === s.inboxItems)!.values[0].payload.full).toBe(false);
  });

  it('an unattributable refund applies nothing', async () => {
    const { db, updates, execs } = fakeDb({ profile: null, sub: null });

    const res = await applyRazorpayEvent(db, {
      event: 'refund.processed',
      payload: { refund: { entity: { id: 'rfnd_3', payment_id: 'pay_unknown', amount: 100 } } },
    });

    expect(res.applied).toBe(false);
    expect(updates).toHaveLength(0);
  });
});

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@example.com' });
    c.set('db', db);
    await next();
  });
  app.route('/billing', billingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

const env = {
  RAZORPAY_KEY_ID: 'rzp_test_key',
  RAZORPAY_KEY_SECRET: 'rzp_test_secret',
} as unknown as Env;

// A subscription that is still inside its paid period, anchored to "now" so
// the fixture cannot rot into a past date as the clock advances.
const PERIOD_END = new Date(Date.now() + 14 * 86_400_000);
const PERIOD_END_ISO = PERIOD_END.toISOString();

function activeSub(over: Record<string, unknown> = {}) {
  return {
    id: 'sub-row-1',
    userId: USER,
    planTier: 'pro',
    rail: 'razorpay',
    railSubscriptionId: 'rzp_sub_1',
    status: 'active',
    term: 'monthly',
    currentPeriodEnd: PERIOD_END,
    cancelAtPeriodEnd: false,
    createdAt: new Date(Date.now() - 30 * 86_400_000),
    ...over,
  };
}

describe('GET /billing/subscription', () => {
  it('returns the active row and its next charge date', async () => {
    const { db } = fakeDb({ sub: activeSub() });
    const res = await buildApp(db)('/billing/subscription', {}, { ...env } as never);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.plan).toBe('pro');
    expect(body.subscription.id).toBe('sub-row-1');
    expect(body.subscription.nextChargeAt).toBe(PERIOD_END_ISO);
    expect(body.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it('hides nextChargeAt when cancellation is pending', async () => {
    const { db } = fakeDb({ sub: activeSub({ cancelAtPeriodEnd: true }) });
    const res = await buildApp(db)('/billing/subscription', {}, { ...env } as never);

    const body = (await res.json()) as any;
    expect(body.subscription.cancelAtPeriodEnd).toBe(true);
    expect(body.subscription.nextChargeAt).toBeNull();
  });

  it('keeps a past_due subscription entitled inside its grace window', async () => {
    const { db } = fakeDb({
      sub: activeSub({ status: 'past_due', gracePeriodEndsAt: new Date(Date.now() + 86_400_000) }),
    });
    const res = await buildApp(db)('/billing/subscription', {}, { ...env } as never);

    const body = (await res.json()) as any;
    expect(body.plan).toBe('pro');
    expect(body.subscription.status).toBe('past_due');
  });

  it('treats a past_due subscription as free once grace expires', async () => {
    const { db } = fakeDb({
      sub: activeSub({ status: 'past_due', gracePeriodEndsAt: new Date(Date.now() - 1000) }),
    });
    const res = await buildApp(db)('/billing/subscription', {}, { ...env } as never);

    const body = (await res.json()) as any;
    expect(body.plan).toBe('free');
    expect(body.subscription).toBeNull();
  });

  it('returns a null subscription on the free plan', async () => {
    const { db } = fakeDb({ sub: null });
    const res = await buildApp(db)('/billing/subscription', {}, { ...env } as never);

    const body = (await res.json()) as any;
    expect(body.plan).toBe('free');
    expect(body.subscription).toBeNull();
  });

  it('fails closed without a database', async () => {
    const res = await buildApp(null)('/billing/subscription', {}, { ...env } as never);
    expect(res.status).toBe(502);
  });
});

describe('POST /billing/subscription/cancel', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('schedules a Razorpay cancellation at cycle end', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { db, updates, execs } = fakeDb({ sub: activeSub() });

    const res = await buildApp(db)('/billing/subscription/cancel', { method: 'POST' }, { ...env } as never);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.cancelled).toBe(true);
    expect(body.cancelAtPeriodEnd).toBe(true);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('https://api.razorpay.com/v1/subscriptions/rzp_sub_1/cancel');
    expect(JSON.parse(String(call[1].body))).toEqual({ cancel_at_cycle_end: 1 });
    expect(definerParams(execs, 'transition_subscription_webhook')).toContain(true);
  });

  it('refuses to fake-cancel a store subscription and returns the manage URL', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { db, updates, execs } = fakeDb({
      sub: activeSub({ rail: 'revenuecat', railSubscriptionId: 'rc_sub_1' }),
    });

    const res = await buildApp(db)('/billing/subscription/cancel', { method: 'POST' }, { ...env } as never);

    expect(res.status).toBe(409);
    const body = (await res.json()) as any;
    expect(body.cancelled).toBe(false);
    expect(body.manageUrl).toBe('https://apps.apple.com/account/subscriptions');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it('returns 404 when there is nothing to cancel', async () => {
    const { db } = fakeDb({ sub: null });
    const res = await buildApp(db)('/billing/subscription/cancel', { method: 'POST' }, { ...env } as never);
    expect(res.status).toBe(404);
  });
});

describe('POST /billing/razorpay/subscription', () => {
  afterEach(() => vi.unstubAllGlobals());

  const post = (body: unknown) => ({
    method: 'POST' as const,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  it('creates the plan then a subscription with mandate fields and attribution notes', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'plan_new' }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'sub_new', status: 'created', short_url: 'https://rzp.io/i/sub_new' }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { db } = fakeDb();

    const res = await buildApp(db)('/billing/razorpay/subscription', post({ planTier: 'pro', term: 'monthly' }), { ...env } as never);

    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.subscriptionId).toBe('sub_new');
    expect(body.paymentUrl).toBe('https://rzp.io/i/sub_new');
    expect(body.amountMinor).toBe(34_900);
    expect(body.upiAutopayEligible).toBe(true);

    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    const planCall = calls[0]!;
    const subCall = calls[1]!;
    expect(planCall[0]).toBe('https://api.razorpay.com/v1/plans');
    expect(JSON.parse(String(planCall[1].body)).item.amount).toBe(34_900);
    expect(subCall[0]).toBe('https://api.razorpay.com/v1/subscriptions');
    const subBody = JSON.parse(String(subCall[1].body));
    // UPI AutoPay mandate contract: notify the customer, finite cycle count,
    // and notes that subscription.* webhooks use for attribution.
    expect(subBody.plan_id).toBe('plan_new');
    expect(subBody.customer_notify).toBe(1);
    expect(subBody.total_count).toBe(120);
    expect(subBody.notes).toEqual({ userId: USER, planTier: 'pro', term: 'monthly' });
  });

  it('skips plan creation when a plan id is pinned in env', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'sub_pinned', status: 'created', short_url: 'https://rzp.io/i/sub_pinned' }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { db } = fakeDb();
    const pinnedEnv = { ...env, RAZORPAY_PLAN_PRO_MONTHLY: 'plan_pinned' } as unknown as Env;

    const res = await buildApp(db)('/billing/razorpay/subscription', post({ planTier: 'pro', term: 'monthly' }), pinnedEnv);

    expect(res.status).toBe(201);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const subCall = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(subCall[1].body)).plan_id).toBe('plan_pinned');
  });

  it('flags team yearly as UPI AutoPay-ineligible (₹22,999 > ₹15,000 per-debit cap)', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'plan_team_y' }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'sub_team_y', status: 'created', short_url: 'https://rzp.io/i/sub_team_y' }) } as Response);
    vi.stubGlobal('fetch', fetchMock);
    const { db } = fakeDb();

    const res = await buildApp(db)('/billing/razorpay/subscription', post({ planTier: 'team', term: 'yearly' }), { ...env } as never);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.amountMinor).toBe(2_299_900);
    expect(body.upiAutopayEligible).toBe(false);
    // Yearly cycles are finite at 10 in the mandate config.
    expect(JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)).total_count).toBe(10);
  });

  it('fails closed without Razorpay keys', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { db } = fakeDb();
    const noKeys = {
    } as unknown as Env;

    const res = await buildApp(db)('/billing/razorpay/subscription', post({ planTier: 'pro', term: 'monthly' }), noKeys);

    expect(res.status).toBe(502);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
