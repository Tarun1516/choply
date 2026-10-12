// POST /pantry/from-receipt — multipart image → Gemini vision line items.
// Mounts the real pantryRoutes with a stubbed DB + fetch.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { pantryRoutes } from '../routes/pantry';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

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

function makeDb(opts: { pantryCount?: number; tier?: string } = {}): DbClient {
  const pantryRows = Array.from({ length: opts.pantryCount ?? 0 }, (_, i) => ({ id: `p${i}` }));
  return {
    query: {
      subscriptions: {
        findFirst: async () => (opts.tier ? { planTier: opts.tier, status: 'active' } : null),
      },
      pantryItems: {
        findMany: async () => pantryRows,
      },
    },
  } as unknown as DbClient;
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: 'u1', role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/pantry', pantryRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv(extra: Record<string, unknown> = {}) {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'secret',
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
    GEMINI_API_KEY: 'test-gemini-key',
    ...extra,
  } as unknown as Env;
}

const IDEM = '123e4567-e89b-42d3-a456-426614174000';

function receiptForm(bytes = new Uint8Array([1, 2, 3, 4]), name = 'receipt.jpg', type = 'image/jpeg') {
  const form = new FormData();
  form.append('image', new Blob([bytes as unknown as ArrayBuffer], { type }), name);
  return form;
}

function mockGemini(items: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(
      JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items }) }] } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  );
}

describe('POST /pantry/from-receipt', () => {
  let fetchSpy: { mockRestore(): void } | undefined;
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => fetchSpy?.mockRestore());

  it('parses receipt items via Gemini vision (name/quantity/unit/priceInr)', async () => {
    const app = buildApp(makeDb());
    fetchSpy = mockGemini([
      { name: 'Amul Milk', quantity: 1, unit: 'L', priceInr: 66 },
      { name: 'Atta', quantity: 5, unit: 'kg', priceInr: 240 },
    ]);
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: receiptForm() }, baseEnv());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { items: Array<{ name: string; quantity: number | null; unit: string | null; priceInr: number | null }> };
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({ name: 'Amul Milk', quantity: 1, unit: 'L', priceInr: 66 });
  });

  it('normalizes missing fields to null', async () => {
    const app = buildApp(makeDb());
    fetchSpy = mockGemini([{ name: 'Salt' }]);
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: receiptForm() }, baseEnv());
    expect(res.status).toBe(201);
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(body.items[0]).toEqual({ name: 'Salt', quantity: null, unit: null, priceInr: null });
  });

  it('rejects non-multipart bodies with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request(
      '/pantry/from-receipt',
      { method: 'POST', headers: { 'Idempotency-Key': IDEM, 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });

  it('rejects missing image part with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: new FormData() }, baseEnv());
    expect(res.status).toBe(400);
  });

  it('rejects >10MB images with 413', async () => {
    const app = buildApp(makeDb());
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: receiptForm(big) }, baseEnv());
    expect(res.status).toBe(413);
  });

  it('fails closed with 502 when GEMINI_API_KEY is missing', async () => {
    const app = buildApp(makeDb());
    const env = baseEnv();
    delete (env as unknown as Record<string, unknown>).GEMINI_API_KEY;
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: receiptForm() }, env);
    expect(res.status).toBe(502);
  });

  it('enforces the pantry cap (402 when at limit)', async () => {
    const app = buildApp(makeDb({ pantryCount: 40 }));
    const res = await app.request('/pantry/from-receipt', { method: 'POST', headers: { 'Idempotency-Key': IDEM }, body: receiptForm() }, baseEnv());
    expect(res.status).toBe(402);
  });
});
