// Regression: the creator checkout used `!verifyRazorpaySignature(...)` on an
// async helper. `!Promise` is always false, so a garbage signature marked the
// purchase paid. This route-level test fails if the await is removed.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { creatorRoutes } from '../routes/creator';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';
const PURCHASE = '22222222-2222-4222-8222-222222222222';
const IDEM = '33333333-3333-4333-8333-333333333333';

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

function makeDb(updates: unknown[]): DbClient {
  return {
    query: new Proxy({}, {
      get: (_t, p) => {
        if (p === 'creatorPurchases') {
          return {
            findFirst: async () => ({
              id: PURCHASE, buyerId: USER, providerOrderId: 'order_1', productId: 'prod_1', amountMinor: 1000,
            }),
          };
        }
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    update: () => ({
      set: (v: unknown) => ({
        where: async () => { updates.push(v); return [{ id: PURCHASE }]; },
      }),
    }),
  } as unknown as DbClient;
}

function appWith(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'buyer@x' });
    c.set('db', db);
    await next();
  });
  app.route('/creator', creatorRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function env(): Env {
  return {
    RAZORPAY_KEY_ID: 'rzp_test',
    RAZORPAY_KEY_SECRET: 'secret',
    IDEMPOTENCY_KV: kv(),
  } as unknown as Env;
}

describe('creator purchase confirmation', () => {
  it('rejects an invalid signature without marking the purchase paid', async () => {
    const updates: unknown[] = [];
    const res = await appWith(makeDb(updates)).request(
      `/creator/purchases/${PURCHASE}/confirm`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': IDEM },
        body: JSON.stringify({
          razorpayOrderId: 'order_1',
          razorpayPaymentId: 'pay_x',
          razorpaySignature: '0'.repeat(64),
        }),
      },
      env(),
    );
    expect(res.status).toBe(403);
    expect(updates).toEqual([]);
  });
});
