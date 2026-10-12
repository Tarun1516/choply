// Memory contract tests — browse with retention tombstones, semantic
// recall, pin, edit, delete, wipe (F11). Real memoryRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { memoryRoutes } from '../routes/memory';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const MEM_ID = '123e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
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

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

 
function valuesResult(rows: any[] = [{ id: 'row-1' }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  return p;
}

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[]; del?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
     
    delete: (_t: any) => ({ where: (_w: any) => whereResult(rows.del ?? []) }),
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
  app.route('/memories', memoryRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv() {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'secret',
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
  } as unknown as Env;
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

function memRow(overrides: Record<string, unknown> = {}) {
  return {
    id: MEM_ID,
    ownerId: USER,
    kind: 'cook_history',
    content: 'Cooked dal makhani with extra butter',
    structured: null,
    embedding: null,
    occurredAt: new Date(),
    createdAt: new Date(),
    ...overrides,
  };
}

describe('GET /memories', () => {
  it('browses memories with 200', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null), memories: q(null, [memRow()]) }));
    const res = await app.request('/memories', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toHaveLength(1);
    expect(body.data[0].text).toContain('dal makhani');
  });

  it('tombstones rows beyond the free retention window', async () => {
    const old = memRow({ id: 'old-1', occurredAt: new Date(Date.now() - 60 * 86_400_000) });
    const app = buildApp(makeDb({ subscriptions: q(null), memories: q(null, [memRow(), old]) }));
    const res = await app.request('/memories', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    const tomb = body.data.find((r: Record<string, unknown>) => r.id === 'old-1');
    expect(tomb.tombstone).toBe(true);
    expect(tomb.text).toBeNull();
  });
});

describe('POST /memories/recall', () => {
  it('rejects empty queries and oversized limits with 400', async () => {
    const app = buildApp(makeDb());
    const empty = await app.request('/memories/recall', json({ query: '' }), baseEnv());
    expect(empty.status).toBe(400);
    const big = await app.request('/memories/recall', json({ query: 'dal', limit: 99 }), baseEnv());
    expect(big.status).toBe(400);
  });

  it('recalls lexically without a key with 200', async () => {
    const app = buildApp(
      makeDb({
        subscriptions: q(null),
        memories: q(null, [memRow(), memRow({ id: 'm2', content: 'Bought paneer for tikka' })]),
      }),
    );
    const res = await app.request('/memories/recall', json({ query: 'dal makhani' }), baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.candidates.length).toBeGreaterThan(0);
    expect(body.candidates[0].memoryId).toBe(MEM_ID);
    expect(typeof body.candidates[0].score).toBe('number');
  });
});

describe('memory pin / edit / delete / wipe', () => {
  it('pin 404s foreign memories and toggles with 200', async () => {
    const foreign = buildApp(makeDb({ memories: q(null) }));
    const nf = await foreign.request(`/memories/${MEM_ID}/pin`, { method: 'POST' }, baseEnv());
    expect(nf.status).toBe(404);
    const app = buildApp(makeDb({ memories: q(memRow()) }, { update: [memRow()] }));
    const res = await app.request(`/memories/${MEM_ID}/pin`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).pinned).toBe(true);
  });

  it('edit 404s foreign memories and patches text with 200', async () => {
    const foreign = buildApp(makeDb({ memories: q(null) }));
    const nf = await foreign.request(
      `/memories/${MEM_ID}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x' }) },
      baseEnv(),
    );
    expect(nf.status).toBe(404);
    const updated = memRow({ content: 'edited' });
    const app = buildApp(makeDb({ memories: q(memRow()) }, { update: [updated] }));
    const res = await app.request(
      `/memories/${MEM_ID}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'edited' }) },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).text).toBe('edited');
  });

  it('delete 404s foreign memories and removes with 204', async () => {
    const foreign = buildApp(makeDb({ memories: q(null) }));
    const nf = await foreign.request(`/memories/${MEM_ID}`, { method: 'DELETE' }, baseEnv());
    expect(nf.status).toBe(404);
    const app = buildApp(makeDb({ memories: q(memRow()) }));
    const res = await app.request(`/memories/${MEM_ID}`, { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
  });

  it('wipe requires confirm:true with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/memories/wipe', json({ confirm: false }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('wipe deletes the caller’s rows with 200', async () => {
    const app = buildApp(makeDb({}, { del: [{ id: 'm1' }, { id: 'm2' }] }));
    const res = await app.request('/memories/wipe', json({ confirm: true }), baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).deleted).toBe(2);
  });
});
