// Weekly, lifetime, free trial and closing offer: who may have what, what the
// payment provider is asked to charge, and what each webhook grants.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { billingRoutes } from '../routes/billing';
import { applyRazorpayEvent, applyRevenueCatEvent } from '../services/billingService';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';
const DAY = 86_400;
const nowSec = () => Math.floor(Date.now() / 1000);

/** `rows` is what the user holds; the fake honours the where clause so "has a
 *  lifetime row" and "has any row" are answered separately. */
function fakeDb(rows: any[] = []) {
  const execs: Array<{ text: string; params: any[] }> = [];
  const ops = {
    and: (...f: any[]) => (r: any) => f.every((x) => x(r)),
    eq: (k: string, v: unknown) => (r: any) => r[k] === v,
    ne: (k: string, v: unknown) => (r: any) => r[k] !== v,
    inArray: (k: string, v: unknown[]) => (r: any) => v.includes(r[k]),
  };
  const columns = { userId: 'userId', status: 'status', rail: 'rail' };
  const db: any = {
    query: {
      profiles: { findFirst: async () => ({ id: USER }) },
      subscriptions: {
        findFirst: async (q?: { where?: (c: typeof columns, o: typeof ops) => (r: any) => boolean }) =>
          rows.find((r) => (q?.where ? q.where(columns, ops)(r) : true)) ?? null,
      },
    },
    execute: async (q: any) => {
      const chunks = q?.queryChunks ?? [];
      const literal = (c: any) => c && typeof c === 'object' && Array.isArray(c.value);
      execs.push({
        text: chunks.filter(literal).map((c: any) => c.value.join('')).join(''),
        params: chunks.filter((c: any) => !literal(c)),
      });
      return [{ id: USER }];
    },
  };
  return { db: db as DbClient, execs };
}

const row = (over: Record<string, unknown> = {}) => ({
  userId: USER, planTier: 'pro', rail: 'razorpay', status: 'active', term: 'monthly',
  railSubscriptionId: 'sub_1', currentPeriodEnd: new Date(Date.now() + 14 * DAY * 1000), cancelAtPeriodEnd: false, ...over,
});

function app(db: DbClient) {
  const a = new Hono<{ Bindings: Env }>();
  a.use('*', requestId);
  a.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@example.com' });
    c.set('db', db);
    await next();
  });
  a.route('/billing', billingRoutes);
  a.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return a;
}

const env = { RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's', RAZORPAY_PLAN_PRO_YEARLY: 'plan_y', RAZORPAY_PLAN_PRO_WEEKLY: 'plan_w', RAZORPAY_PLAN_PRO_MONTHLY: 'plan_m' } as unknown as Env;

const post = (db: DbClient, path: string, body: unknown) =>
  app(db).request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, env);

function stubRazorpay() {
  const fetchMock = vi.fn(async (..._args: unknown[]) => ({
    ok: true, status: 200, json: async () => ({ id: 'sub_new', short_url: 'https://rzp.io/i/x' }),
  }) as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);
  return {
    fetchMock,
    sent: () => JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('GET /billing/offers', () => {
  it('offers a newcomer the 7-day trial and 30% off the first year', async () => {
    const body = await (await app(fakeDb().db).request('/billing/offers', {}, env)).json() as any;
    expect(body.trial).toMatchObject({ days: 7, term: 'yearly' });
    expect(body.closingOffer).toMatchObject({ firstYearInr: 2099, regularInr: 2999, percentOff: 30 });
  });

  it('offers neither to someone who has subscribed before, even if it lapsed', async () => {
    const body = await (await app(fakeDb([row({ status: 'expired' })]).db).request('/billing/offers', {}, env)).json() as any;
    expect(body.trial).toBeNull();
    expect(body.closingOffer).toBeNull();
  });
});

describe('POST /billing/razorpay/subscription — trial, offer, weekly', () => {
  it('starts a newcomer yearly plan 7 days from now', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb().db, '/billing/razorpay/subscription', { planTier: 'pro', term: 'yearly' });
    expect((await res.json() as any).trialDays).toBe(7);
    const sent = rzp.sent();
    expect(sent.start_at - nowSec()).toBeGreaterThan(7 * DAY - 60);
    expect(sent.start_at - nowSec()).toBeLessThanOrEqual(7 * DAY);
    expect(sent.addons).toBeUndefined();
    expect(sent.notes).toMatchObject({ kind: 'trial', startAt: String(sent.start_at) });
  });

  it('charges the discounted first year up front and renews a year later', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb().db, '/billing/razorpay/subscription', { planTier: 'pro', term: 'yearly', offer: 'closing' });
    expect(res.status).toBe(201);
    const sent = rzp.sent();
    expect(sent.addons[0].item.amount).toBe(209_900);
    expect(sent.start_at - nowSec()).toBeGreaterThan(364 * DAY);
    expect(sent.notes.kind).toBe('first_year');
  });

  it('refuses the offer to a returning subscriber without calling Razorpay', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb([row({ status: 'expired' })]).db, '/billing/razorpay/subscription', { planTier: 'pro', term: 'yearly', offer: 'closing' });
    expect(res.status).toBe(400);
    expect(rzp.fetchMock).not.toHaveBeenCalled();
  });

  it('sells weekly with no trial', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb().db, '/billing/razorpay/subscription', { planTier: 'pro', term: 'weekly' });
    expect((await res.json() as any).amountMinor).toBe(12_900);
    expect(rzp.sent().start_at).toBeUndefined();
    expect(rzp.sent().total_count).toBe(520);
  });
});

describe('POST /billing/razorpay/lifetime', () => {
  it('creates a one-time payment link for ₹7,999', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb().db, '/billing/razorpay/lifetime', { planTier: 'pro' });
    expect(res.status).toBe(201);
    expect(rzp.fetchMock.mock.calls[0]![0]).toBe('https://api.razorpay.com/v1/payment_links');
    expect(rzp.sent()).toMatchObject({ amount: 799_900, notes: { userId: USER, term: 'lifetime' } });
  });

  it('will not sell it over a plan that is still renewing', async () => {
    const rzp = stubRazorpay();
    const res = await post(fakeDb([row()]).db, '/billing/razorpay/lifetime', { planTier: 'pro' });
    expect(res.status).toBe(400);
    expect(rzp.fetchMock).not.toHaveBeenCalled();
  });
});

const upsert = (execs: Array<{ text: string; params: any[] }>) =>
  execs.find((e) => e.text.includes('upsert_subscription_webhook'))!.params;
const subEvent = (event: string, entity: Record<string, unknown>, notes: Record<string, string>) => ({
  event,
  payload: {
    subscription: { entity: { id: 'sub_1', ...entity, notes: { userId: USER, planTier: 'pro', term: 'yearly', ...notes } } },
    // Razorpay sends the payment too, with no notes of its own.
    payment: { entity: { id: 'pay_1', status: 'captured', notes: {} } },
  },
});

describe('webhooks', () => {
  it('authentication starts a trial that ends when billing starts', async () => {
    const { db, execs } = fakeDb();
    const startAt = nowSec() + 7 * DAY;
    await applyRazorpayEvent(db, subEvent('subscription.authenticated', {}, { kind: 'trial', startAt: String(startAt) }));
    const p = upsert(execs);
    expect(p.slice(1, 5)).toEqual(['pro', 'razorpay', 'trialing', 'yearly']);
    expect(p[5]).toBe(new Date(startAt * 1000).toISOString());
  });

  it('authentication alone grants nothing for an ordinary subscription', async () => {
    const { db, execs } = fakeDb();
    expect((await applyRazorpayEvent(db, subEvent('subscription.authenticated', {}, {}))).applied).toBe(false);
    expect(execs.filter((e) => e.text.includes('subscription_webhook'))).toHaveLength(0);
  });

  it('a failed renewal charge gets grace, never another year', async () => {
    const trialEnd = new Date(Date.now() - 1000);
    const { db, execs } = fakeDb([row({ status: 'trialing', term: 'yearly', currentPeriodEnd: trialEnd })]);
    await applyRazorpayEvent(db, subEvent('subscription.pending', { current_end: nowSec() + 365 * DAY }, {}));
    const p = upsert(execs);
    expect(p[3]).toBe('past_due');
    expect(p[5]).toBe(trialEnd.toISOString());
  });

  it('a lifetime payment is stored apart from recurring plans, with no end date', async () => {
    const { db, execs } = fakeDb();
    await applyRazorpayEvent(db, {
      event: 'payment_link.paid',
      payload: {
        payment_link: { entity: { id: 'plink_1', notes: { userId: USER, planTier: 'pro', term: 'lifetime' } } },
        payment: { entity: { id: 'pay_life', status: 'captured', amount: 799_900 } },
      },
    });
    expect(upsert(execs).slice(1, 7)).toEqual(['pro', 'lifetime', 'active', 'lifetime', null, 'pay_life']);
  });

  it('an underpaid "lifetime" payment grants nothing', async () => {
    const { db, execs } = fakeDb();
    const res = await applyRazorpayEvent(db, {
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'p', status: 'captured', amount: 100, notes: { userId: USER, planTier: 'pro', term: 'lifetime' } } } },
    });
    expect(res.applied).toBe(false);
    expect(execs.filter((e) => e.text.includes('subscription_webhook'))).toHaveLength(0);
  });

  it('turning off auto-renew in a store keeps access until the period ends', async () => {
    const { db, execs } = fakeDb([row({ rail: 'revenuecat', status: 'trialing' })]);
    const end = Date.now() + 3 * DAY * 1000;
    await applyRevenueCatEvent(db, { type: 'CANCELLATION', app_user_id: USER, product_id: 'choply_pro_yearly', expiration_at_ms: end });
    const call = execs.find((e) => e.text.includes('transition_subscription_webhook'))!;
    expect(call.params).toEqual([USER, 'revenuecat', 'trialing', new Date(end).toISOString(), true]);
  });
});
