// POST /pantry/scan — photos of one product become one pantry row, written
// without a confirm step. Real pantryRoutes, stubbed DB and Gemini.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { pantryRoutes } from '../routes/pantry';
import { addMonths, isoDate, normalizeProduct, qualityFor } from '../services/productScan';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string, fmt?: string) => {
      const v = store.get(k) ?? null;
      return fmt === 'json' && v ? JSON.parse(v) : v;
    },
    put: async (k: string, v: string) => { store.set(k, v); },
    delete: async (k: string) => { store.delete(k); },
  } as unknown as KVNamespace;
}

const inserted: Array<Record<string, unknown>> = [];

function makeDb(pantryCount = 0): DbClient {
  const empty = { findFirst: async () => null, findMany: async () => [] };
  return {
    query: new Proxy({ pantryItems: { findMany: async () => Array.from({ length: pantryCount }, (_, i) => ({ id: `p${i}` })) } } as Record<string, unknown>, {
      get: (t, p) => t[p as string] ?? empty,
    }),
    execute: async () => [],
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        inserted.push(v);
        const rows = [{ ...v, id: 'item-1', updatedAt: new Date() }];
        return Object.assign(Promise.resolve(rows), { returning: async () => rows, onConflictDoNothing: () => Promise.resolve(rows) });
      },
    }),
  } as unknown as DbClient;
}

function buildApp(db: DbClient) {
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

const env = () => ({ RATE_LIMIT_KV: kv(), IDEMPOTENCY_KV: kv(), GEMINI_API_KEY: 'test-key' }) as unknown as Env;

function form(photos = 1, type = 'image/jpeg') {
  const f = new FormData();
  for (let i = 0; i < photos; i += 1) f.append('image', new Blob([new Uint8Array([1, 2, i])], { type }), `p${i}.jpg`);
  f.append('today', '2026-12-01');
  return f;
}

const post = (app: ReturnType<typeof buildApp>, body: FormData) =>
  app.request('/pantry/scan', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body }, env());

const mockGemini = (answer: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 }));

afterEach(() => { vi.restoreAllMocks(); inserted.length = 0; });

describe('POST /pantry/scan', () => {
  it('sends every photo of the product in one request and writes one row', async () => {
    const spy = mockGemini({ found: true, name: 'Toor dal', brand: 'Tata', quantity: 1, unit: 'kg', mfgDate: '2026-10-05', expiryDate: null, bestBeforeMonths: 9, location: 'pantry', priceInr: 180 });
    const res = await post(buildApp(makeDb()), form(3));
    expect(res.status).toBe(201);
    const body = await res.json() as { item: { name: string; expiryDate: string }; expiryEstimated: boolean };
    expect(body.item.name).toBe('Toor dal');
    expect(body.item.expiryDate).toBe('2027-07-05');
    expect(body.expiryEstimated).toBe(true);
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ addedVia: 'scan', unit: 'kg', quantity: '1', quality: 'fresh', purchasePriceMinor: 18000 });
    const sent = JSON.parse(String((spy.mock.calls[0]![1] as RequestInit).body)) as { contents: Array<{ parts: unknown[] }> };
    expect(sent.contents[0]!.parts).toHaveLength(4); // one instruction + three photos
  });

  it('writes nothing when no product is recognised', async () => {
    mockGemini({ found: false });
    const res = await post(buildApp(makeDb()), form());
    expect(res.status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it('refuses too many photos, other file types and a full pantry before calling the model', async () => {
    const spy = mockGemini({ found: true, name: 'Milk' });
    expect((await post(buildApp(makeDb()), form(7))).status).toBe(400);
    expect((await post(buildApp(makeDb()), form(1, 'application/pdf'))).status).toBe(400);
    expect((await post(buildApp(makeDb(100_000)), form())).status).toBeGreaterThanOrEqual(400);
    expect(spy).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(0);
  });
});

describe('scan answer checks', () => {
  it('rejects days that do not exist and clamps month arithmetic', () => {
    expect(isoDate('2026-02-30')).toBeNull();
    expect(isoDate('30/02/2026')).toBeNull();
    expect(isoDate('2026-02-28')).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('never invents an amount for an unknown unit', () => {
    expect(normalizeProduct({ name: 'Paneer', quantity: 200, unit: 'blocks' })).toMatchObject({ quantity: 1, unit: 'packet', expiryDate: null });
    expect(normalizeProduct({ quantity: 1 })).toBeNull();
  });

  it('marks freshness from the cook’s own day', () => {
    expect(qualityFor('2026-11-30', '2026-12-01')).toBe('poor');
    expect(qualityFor('2026-12-03', '2026-12-01')).toBe('use_soon');
    expect(qualityFor(null, '2026-12-01')).toBe('good');
  });
});
