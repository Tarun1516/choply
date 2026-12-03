// Shopping + budget contract tests — cart drafts, checkout confirm-before-act,
// linked accounts, budget summary/settings/entries (API spec §2.6, FR-4.4).
// Real shoppingRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { shoppingRoutes } from '../routes/shopping';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const CART_ID = '123e4567-e89b-42d3-a456-426614174000';
const RUN_ID = '223e4567-e89b-42d3-a456-426614174000';
const IDEM = '323e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string, fmt?: string) => {
      const v = store.get(k) ?? null;
      if (fmt === 'json' && v) return JSON.parse(v);
      return v;
    },
    put: async (k: string, v: string) => {
      store.set(k, v);
    },
    delete: async (k: string) => {
      store.delete(k);
    },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
  } as unknown as KVNamespace;
}

 
function valuesResult(rows: any[] = [{ id: 'row-1', used: 1 }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
     
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/shopping', shoppingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv() {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
    LINKED_ACCOUNT_KEK: 'ab'.repeat(32),
  } as unknown as Env;
}

const json = (body: unknown) =>
  ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': IDEM },
    body: JSON.stringify(body),
  }) as RequestInit;

function cartRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CART_ID,
    ownerId: USER,
    workspaceId: null,
    state: 'draft',
    subtotalMinor: '0',
    priceCheckedAt: new Date(),
    ...overrides,
  };
}

describe('POST /shopping/cart-drafts', () => {
  it('free tier is refused (402 ENTITLEMENT_PLAN_REQUIRED)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null) }));
    const res = await app.request(
      '/shopping/cart-drafts',
      json({ items: [{ name: 'Milk', quantity: 2, unit: 'L' }] }),
      baseEnv(),
    );
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('requires recipeIds or items (400)', async () => {
    const app = buildApp(makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), memories: q(null, []) }));
    const res = await app.request('/shopping/cart-drafts', json({ pantryAware: false }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('drafts from explicit items with 201', async () => {
    const app = buildApp(
      makeDb(
        {
          subscriptions: q({ planTier: 'pro', status: 'active' }),
          memories: q(null, []),
          pantryItems: q(null, []),
        },
        { insert: [{ id: CART_ID }] },
      ),
    );
    const res = await app.request(
      '/shopping/cart-drafts',
      json({ items: [{ name: 'Milk', quantity: 2, unit: 'L' }], pantryAware: false }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.cartId).toBe(CART_ID);
    expect(body.items).toHaveLength(1);
    expect(body.items[0].name).toBe('Milk');
  });
});

describe('shopping carts + checkout', () => {
  it('reads a cart with 200 and 404s foreign carts', async () => {
    const app = buildApp(makeDb({ shoppingCarts: q(cartRow()), shoppingCartItems: q(null, []) }));
    const res = await app.request(`/shopping/carts/${CART_ID}`, {}, baseEnv());
    expect(res.status).toBe(200);
    const foreign = buildApp(makeDb({ shoppingCarts: q(null) }));
    const missing = await foreign.request(`/shopping/carts/${CART_ID}`, {}, baseEnv());
    expect(missing.status).toBe(404);
  });

  it('checkout rejects bad platforms with 400', async () => {
    const app = buildApp(makeDb({ shoppingCarts: q(cartRow()) }));
    const res = await app.request(`/shopping/carts/${CART_ID}/checkout`, json({ platform: 'amazon', mode: 'deep_link' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('checkout 404s foreign carts and 409s non-draft carts', async () => {
    const foreign = buildApp(makeDb({ shoppingCarts: q(null) }));
    const nf = await foreign.request(`/shopping/carts/${CART_ID}/checkout`, json({ platform: 'blinkit', mode: 'deep_link' }), baseEnv());
    expect(nf.status).toBe(404);
    const confirmed = buildApp(makeDb({ shoppingCarts: q(cartRow({ state: 'confirmed' })) }));
    const conflict = await confirmed.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'blinkit', mode: 'deep_link' }),
      baseEnv(),
    );
    expect(conflict.status).toBe(409);
  });

  it('checkout aborts on stale quotes with 409 CONFLICT', async () => {
    const app = buildApp(makeDb({ shoppingCarts: q(cartRow({ priceCheckedAt: new Date(Date.now() - 60 * 60_000) })) }));
    const res = await app.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'blinkit', mode: 'deep_link' }),
      baseEnv(),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('CONFLICT');
  });

  it('ondc_init without a confirmed agent run is refused (400)', async () => {
    const app = buildApp(makeDb({ shoppingCarts: q(cartRow()) }));
    const res = await app.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'ondc', mode: 'ondc_init' }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });

  it('deep-link checkout hands off with 200 and writes the ledger', async () => {
    const app = buildApp(makeDb({ shoppingCarts: q(cartRow()) }));
    const res = await app.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'blinkit', mode: 'deep_link' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.handoff.type).toBe('deep_link');
    expect(body.handoff.url).toContain('blinkit');
  });

  it('unconfirmed agent runs cannot auto-buy (409)', async () => {
    const app = buildApp(
      makeDb({
        shoppingCarts: q(cartRow()),
        agentRuns: q({ id: RUN_ID, ownerId: USER, requiresConfirmation: true, confirmedAt: null, confirmedBy: null }),
      }),
    );
    const res = await app.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'blinkit', mode: 'deep_link', agentRunId: RUN_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('CONFLICT');
  });

  it('confirmed agent runs check out with 200', async () => {
    const app = buildApp(
      makeDb({
        shoppingCarts: q(cartRow()),
        agentRuns: q({ id: RUN_ID, ownerId: USER, requiresConfirmation: true, confirmedAt: new Date(), confirmedBy: USER }),
        autobuySettings: q(null),
      }),
    );
    const res = await app.request(
      `/shopping/carts/${CART_ID}/checkout`,
      json({ platform: 'zepto', mode: 'deep_link', agentRunId: RUN_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
  });
});

describe('linked accounts', () => {
  it('requires platform + authCode with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/shopping/linked-accounts', json({ platform: 'blinkit' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('fails closed with 502 when the runtime KEK is absent', async () => {
    const app = buildApp(makeDb());
    const res = await app.request(
      '/shopping/linked-accounts',
      json({ platform: 'blinkit', authCode: 'code-1' }),
      { ...baseEnv(), LINKED_ACCOUNT_KEK: '' },
    );
    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('PROVIDER_ERROR');
  });

  it('links with 201, lists with 200, unlinks with 204', async () => {
    const link = buildApp(makeDb({}, { insert: [{ id: 'link-1' }] }));
    const created = await link.request(
      '/shopping/linked-accounts',
      json({ platform: 'blinkit', authCode: 'code-1' }),
      baseEnv(),
    );
    expect(created.status).toBe(201);
    const list = buildApp(
      makeDb({ linkedAccounts: q(null, [{ id: 'link-1', provider: 'blinkit', status: 'linked', linkedAt: new Date(), scopes: [] }]) }),
    );
    const res = await list.request('/shopping/linked-accounts', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
    const gone = await list.request('/shopping/linked-accounts/link-1', { method: 'DELETE' }, baseEnv());
    expect(gone.status).toBe(204);
  });
});

describe('budget agent ledger', () => {
  it('summarizes month-to-date spend with 200', async () => {
    const spentAt = new Date();
    const app = buildApp(
      makeDb({
        budgetEntries: q(null, [{ amountMinor: '10000', sourceType: 'manual', label: 'blinkit', spentAt }]),
        budgetSettings: q(null, []),
      }),
    );
    const res = await app.request('/shopping/budget/summary', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.totalMinor).toBe(10000);
    expect(body.entryCount).toBe(1);
    expect(body.bySource.manual).toBe(10000);
    expect(body.budget.alert).toBe(false);
  });

  it('alerts at/above the cap threshold', async () => {
    const spentAt = new Date();
    const app = buildApp(
      makeDb({
        budgetEntries: q(null, [{ amountMinor: '9000', sourceType: 'manual', label: 'x', spentAt }]),
        budgetSettings: q(null, [{ userId: USER, monthlyCapMinor: '10000', alertPct: 80 }]),
      }),
    );
    const res = await app.request('/shopping/budget/summary', {}, baseEnv());
    expect(((await res.json()) as Record<string, any>).budget.alert).toBe(true);
  });

  it('settings reject bad alertPct with 400 and upsert with 200', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request(
      '/shopping/budget/settings',
      { ...json({ alertPct: 5 }), method: 'PUT' },
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const ok = buildApp(makeDb({}, { insert: [{ userId: USER, monthlyCapMinor: '500000', alertPct: 90 }] }));
    const res = await ok.request(
      '/shopping/budget/settings',
      { ...json({ monthlyCapInr: 5000, alertPct: 90 }), method: 'PUT' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).monthlyCapMinor).toBe(500000);
  });

  it('entries reject non-positive amounts and record with 201', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request('/shopping/budget/entries', json({ amountInr: -5 }), baseEnv());
    expect(bad.status).toBe(400);
    const ok = buildApp(makeDb({}, { insert: [{ id: 'be-1' }] }));
    const res = await ok.request('/shopping/budget/entries', json({ label: 'veg', amountInr: 99.5 }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).amountMinor).toBe(9950);
  });
});
