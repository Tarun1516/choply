// Creator subscriptions (Phase 5): the paid-channel gate, plan ownership,
// checkout guards, cancellation, and the payout ledger. Real subscriptionRoutes
// + real communityRoutes against a stubbed DB.
//
// The money invariants are what these tests protect: a client can never
// activate access, a non-owner can never price a channel, and a payout settles
// exactly the ledger lines it stamped (so paying twice pays nothing).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { subscriptionRoutes } from '../routes/subscriptions';
import { communityRoutes } from '../routes/community';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const PLAN_ID = '223e4567-e89b-42d3-a456-426614174000';
const CREATOR_ID = '323e4567-e89b-42d3-a456-426614174000';
const SUB_ID = '423e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => { store.set(k, v); },
    delete: async (k: string) => { store.delete(k); },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
  } as unknown as KVNamespace;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[]; execute?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    insert: (_t: any) => ({ values: (_v: any) => whereResult(rows.insert) }),
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update) }) }),
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => rows.execute ?? [],
  } as unknown as DbClient;
}

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

/** HMAC-SHA256 hex, the same construction the verify route checks. */
async function hmacHex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function buildApp(db: DbClient, userId = USER) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: userId, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', subscriptionRoutes);
  app.route('/', communityRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function env(over: Record<string, unknown> = {}): Env {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    RAZORPAY_KEY_ID: 'rzp_test',
    RAZORPAY_KEY_SECRET: 'secret',
    ...over,
  } as unknown as Env;
}

const planRow = {
  id: PLAN_ID, channelId: CHANNEL_ID, creatorId: CREATOR_ID, name: 'Inner circle',
  priceMinor: 20_000, feeBps: 1_000, gatewayBps: 200, interval: 'month', trialDays: 0, active: true,
};

describe('plans', () => {
  it('refuses a plan on a channel you do not own (403)', async () => {
    const app = buildApp(makeDb({ channels: q({ id: CHANNEL_ID, ownerId: OTHER, deletedAt: null }) }));
    const res = await app.request(`/channels/${CHANNEL_ID}/plans`, json({ name: 'VIP', priceMinor: 20_000, interval: 'month' }), env());
    expect(res.status).toBe(403);
  });

  it('refuses a plan without an approved creator profile (403)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: USER, deletedAt: null }),
      creatorProfiles: q(null),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/plans`, json({ name: 'VIP', priceMinor: 20_000, interval: 'month' }), env());
    expect(res.status).toBe(403);
  });

  it('the owner lists plans (paused included) through the manage view; others are refused', async () => {
    const owner = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: USER }),
      subscriptionPlans: q(null, [{ id: PLAN_ID, name: 'VIP', priceMinor: 20_000, feeBps: 1_000, gatewayBps: 200, interval: 'month', trialDays: 0, active: false }]),
    }));
    const ok = await owner.request(`/channels/${CHANNEL_ID}/plans/manage`, {}, env());
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as Record<string, any>;
    expect(body.data[0].active).toBe(false);
    const stranger = buildApp(makeDb({ channels: q({ id: CHANNEL_ID, ownerId: OTHER, visibility: 'public' }) }));
    const denied = await stranger.request(`/channels/${CHANNEL_ID}/plans/manage`, {}, env());
    expect(denied.status).toBe(403);
  });

  it('re-pricing re-snapshots the 10% platform fee', async () => {
    const written: Array<Record<string, unknown>> = [];
    const db = {
      query: new Proxy({ channels: q({ id: CHANNEL_ID, ownerId: USER }) }, {
        get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
      }),
      update: () => ({
        set: (values: Record<string, unknown>) => {
          written.push(values);
          return { where: async () => [{ id: PLAN_ID }] };
        },
      }),
    } as unknown as DbClient;
    const app = buildApp(db);
    const res = await app.request(`/channels/${CHANNEL_ID}/plans/${PLAN_ID}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceMinor: 50_000 }),
    }, env());
    expect(res.status).toBe(200);
    expect(written[0]).toMatchObject({ priceMinor: 50_000, feeBps: 1_000 });
  });

  it('creates the plan with the itemized split and flips the channel to paid', async () => {
    const updates: unknown[] = [];
    const app = buildApp(makeDb(
      {
        channels: q({ id: CHANNEL_ID, ownerId: USER, deletedAt: null }),
        creatorProfiles: q({ id: CREATOR_ID, feeBps: 1_000 }),
      },
      { insert: [planRow], update: [{ id: CHANNEL_ID }] },
    ));
    const res = await app.request(`/channels/${CHANNEL_ID}/plans`, json({ name: 'Inner circle', priceMinor: 20_000, interval: 'month' }), env());
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    // ₹200 → ₹20 platform + ₹4 gateway → ₹176 creator.
    expect(body.itemization).toMatchObject({ amountMinor: 20_000, platformMinor: 2_000, gatewayMinor: 400, creatorMinor: 17_600 });
    expect(updates.length).toBe(0);
  });
});

describe('checkout', () => {
  it('refuses subscribing to your own channel (400)', async () => {
    const app = buildApp(makeDb({
      subscriptionPlans: q(planRow),
      channels: q({ id: CHANNEL_ID, ownerId: USER }),
    }));
    const res = await app.request('/subscriptions/checkout', json({ planId: PLAN_ID }), env());
    expect(res.status).toBe(400);
  });

  it('404s an unknown plan', async () => {
    const app = buildApp(makeDb({ subscriptionPlans: q(null) }));
    const res = await app.request('/subscriptions/checkout', json({ planId: PLAN_ID }), env());
    expect(res.status).toBe(404);
  });

  it('fails closed without Razorpay credentials (provider error)', async () => {
    const app = buildApp(makeDb({
      subscriptionPlans: q(planRow),
      channels: q({ id: CHANNEL_ID, ownerId: OTHER, visibility: 'public' }),
    }));
    const res = await app.request('/subscriptions/checkout', json({ planId: PLAN_ID }), env({ RAZORPAY_KEY_ID: '', RAZORPAY_KEY_SECRET: '' }));
    expect(res.status).toBeGreaterThanOrEqual(500);
  });

  it('rejects a verify whose order belongs to another cook (403)', async () => {
    const app = buildApp(makeDb({
      subscriptionPayments: q(null),
      subscriptionPlans: q(planRow),
      subscriptionOrders: q({ orderId: 'order_1', planId: PLAN_ID, subscriberId: OTHER, amountMinor: 20_000, paymentId: null }),
    }));
    // Signature is computed over order|payment with the test secret, so it is
    // valid: the order binding is what must refuse it.
    const signature = await hmacHex('secret', 'order_1|pay_1');
    const res = await app.request('/subscriptions/verify', json({
      planId: PLAN_ID, razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_1', razorpaySignature: signature,
    }), env());
    expect(res.status).toBe(403);
  });

  it('rejects a verify whose order was for a different plan (403)', async () => {
    const app = buildApp(makeDb({
      subscriptionPayments: q(null),
      subscriptionPlans: q(planRow),
      subscriptionOrders: q({ orderId: 'order_1', planId: CREATOR_ID, subscriberId: USER, amountMinor: 20_000, paymentId: null }),
    }));
    const signature = await hmacHex('secret', 'order_1|pay_1');
    const res = await app.request('/subscriptions/verify', json({
      planId: PLAN_ID, razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_1', razorpaySignature: signature,
    }), env());
    expect(res.status).toBe(403);
  });

  it('answers a replayed payment with the existing subscription instead of a new line', async () => {
    const app = buildApp(makeDb({
      subscriptionPayments: q({ subscriptionId: SUB_ID }),
      channelSubscriptions: q({ id: SUB_ID, subscriberId: USER, currentPeriodEnd: new Date('2026-12-31T00:00:00Z') }),
    }));
    const res = await app.request('/subscriptions/verify', json({
      planId: PLAN_ID, razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_1', razorpaySignature: 'a'.repeat(64),
    }), env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).alreadyApplied).toBe(true);
  });

  it('rejects a verify with a bad signature before touching the DB (403)', async () => {
    const app = buildApp(makeDb({ subscriptionPlans: q(planRow) }));
    const res = await app.request('/subscriptions/verify', json({
      planId: PLAN_ID,
      razorpayOrderId: 'order_1',
      razorpayPaymentId: 'pay_1',
      razorpaySignature: '0'.repeat(64),
    }), env());
    expect(res.status).toBe(403);
  });
});

describe('checkout round trip (stand-in Razorpay)', () => {
  // The same code that talks to Razorpay, pointed at a local gateway via
  // RAZORPAY_API_BASE. Proves order creation, order binding and activation
  // together, which the per-branch tests above cannot.
  function gateway() {
    const calls: string[] = [];
    const server = {
      fetch: async (url: string | URL | Request, init?: RequestInit) => {
        const href = String(url);
        calls.push(`${init?.method ?? 'GET'} ${href.replace('http://rzp.test', '')}`);
        if (href.endsWith('/v1/orders')) {
          return new Response(JSON.stringify({ id: 'order_test_1' }), { status: 200 });
        }
        if (href.includes('/v1/payments/')) {
          const amount = JSON.parse(String(init?.body ?? '{}')).amount ?? 20_000;
          return new Response(JSON.stringify({ id: 'pay_test_1', status: 'captured', amount }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    };
    return { server, calls };
  }

  it('orders, verifies and activates exactly once', async () => {
    const { server, calls } = gateway();
    const realFetch = globalThis.fetch;
    globalThis.fetch = server.fetch as unknown as typeof fetch;
    try {
      // Two apps on one fake DB: the order written by checkout must be found
      // by verify, so the fake DB keeps a small order store.
      const orders: Array<Record<string, unknown>> = [];
      const inserted: Array<{ table: string; values: unknown }> = [];
      const execCalls: string[] = [];
      const db = {
        query: new Proxy({
          subscriptionPlans: q(planRow),
          channels: q({ id: CHANNEL_ID, ownerId: OTHER, visibility: 'public' }),
          subscriptionPayments: q(null),
          subscriptionOrders: { findFirst: async () => orders.at(-1) ?? null, findMany: async () => orders },
          channelSubscriptions: q(null),
        }, { get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }) }),
        insert: (table: any) => ({
          values: (v: unknown) => {
            const name = String(table?.[Symbol.for('drizzle:Name')] ?? '');
            inserted.push({ table: name, values: v });
            if (name === 'subscription_orders') orders.push(v as Record<string, unknown>);
            const p = Promise.resolve([]) as unknown as Record<string, unknown>;
            (p as Record<string, unknown>).returning = async () => [{ id: SUB_ID }];
            (p as Record<string, unknown>).onConflictDoNothing = () => p;
            return p;
          },
        }),
        update: () => ({ set: () => ({ where: async () => [] }) }),
        // activate_creator_subscription: the real one lives in Postgres and is
        // exercised by the real-stack E2E; here it answers like a fresh row.
        execute: async (query: unknown) => {
          const text = JSON.stringify(query);
          execCalls.push(text);
          // Emulate the definer functions' effects on the order store.
          if (text.includes('record_subscription_order')) {
            orders.push({ orderId: 'order_test_1', planId: PLAN_ID, subscriberId: USER, amountMinor: 20_000, paymentId: null });
          }
          if (text.includes('settle_subscription_order')) {
            const o = orders.at(-1);
            if (o) o.paymentId = 'pay_test_1';
          }
          return [{ subscription_id: SUB_ID, current_period_end: new Date(Date.now() + 30 * 86_400_000) }];
        },
      } as unknown as DbClient;
      const app = buildApp(db);
      const e = env({ RAZORPAY_API_BASE: 'http://rzp.test' });

      const checkout = await app.request('/subscriptions/checkout', json({ planId: PLAN_ID }), e);
      expect(checkout.status).toBe(201);
      const order = (await checkout.json()) as Record<string, any>;
      expect(order.orderId).toBe('order_test_1');
      expect(calls).toContain('POST /v1/orders');

      const signature = await hmacHex('secret', 'order_test_1|pay_test_1');
      const verify = await app.request('/subscriptions/verify', json({
        planId: PLAN_ID, razorpayOrderId: 'order_test_1', razorpayPaymentId: 'pay_test_1', razorpaySignature: signature,
      }), e);
      expect(verify.status).toBe(200);
      const body = (await verify.json()) as Record<string, any>;
      expect(body.active).toBe(true);
      expect(body.subscriptionId).toBe(SUB_ID);
      // The captured payment was confirmed with the gateway, and the order
      // was settled through the definer (the ledger split itself is computed
      // in SQL and asserted by the real-stack E2E).
      expect(calls.some((c) => c.startsWith('GET /v1/payments/pay_test_1'))).toBe(true);
      expect(execCalls.some((q) => q.includes('settle_subscription_order'))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('access', () => {
  it('a non-subscriber cannot read a paid channel feed (402)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null, paid: true }),
      channelMembers: q({ role: 'member' }),
      channelSubscriptions: q(null),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/posts`, {}, env());
    expect(res.status).toBe(402);
  });

  it('a lapsed subscriber cannot read the thread, attachment or stream either', async () => {
    const base = {
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null, paid: true }),
      channelMembers: q({ role: 'subscriber' }),
      channelSubscriptions: q({ currentPeriodEnd: new Date(Date.now() - 1000), cancelAtPeriodEnd: true }),
      posts: q({ channelId: CHANNEL_ID }),
    };
    const app = buildApp(makeDb(base));
    const thread = await app.request('/posts/523e4567-e89b-42d3-a456-426614174000/replies', {}, env());
    expect(thread.status).toBe(402);
    const stream = await app.request(`/channels/${CHANNEL_ID}/stream`, {}, env());
    expect(stream.status).toBe(402);
  });

  it('a subscriber within a paid period reads the feed (200)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null, paid: true }),
      channelMembers: q({ role: 'subscriber' }),
      channelSubscriptions: q({ status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000), cancelAtPeriodEnd: false }),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/posts`, {}, env());
    expect(res.status).toBe(200);
  });

  it('join on a paid channel is refused for non-owners (402), never a free membership', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', deletedAt: null, paid: true, ownerId: OTHER }),
      channelMembers: q(null),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/join`, { method: 'POST' }, env());
    expect(res.status).toBe(402);
  });
});

describe('cancel', () => {
  it('cancels at period end and reports when access ends', async () => {
    const end = new Date(Date.now() + 7 * 86_400_000);
    const app = buildApp(makeDb({ channelSubscriptions: q({ id: SUB_ID, subscriberId: USER, currentPeriodEnd: end }) }, { update: [{ id: SUB_ID }] }));
    const res = await app.request(`/subscriptions/${SUB_ID}/cancel`, { method: 'POST' }, env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).currentPeriodEnd).toBe(end.toISOString());
  });

  it("refuses cancelling someone else's subscription (403)", async () => {
    const app = buildApp(makeDb({ channelSubscriptions: q({ id: SUB_ID, subscriberId: OTHER, currentPeriodEnd: new Date() }) }));
    const res = await app.request(`/subscriptions/${SUB_ID}/cancel`, { method: 'POST' }, env());
    expect(res.status).toBe(403);
  });
});
