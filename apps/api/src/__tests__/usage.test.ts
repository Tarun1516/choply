// Usage route tests (M6). Mount the usage routes on a Hono app with a fake
// user + db. We exercise the three endpoints: /, /history, /forecast.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { usageRoutes } from '../routes/usage';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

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

function makeDb(opts: {
  subs?: Array<{ planTier: string; status: string }>;
  usage?: Array<{ periodStart: Date; periodKind: string; importsCount: number; voiceNotesCount: number; chatMsgsCount: number; partnerMinutesUsed: string; shoppingDraftsCount: number; agentRuns: Record<string, number> }>;
} = {}): DbClient {
  const subs = opts.subs ?? [{ planTier: 'pro', status: 'active' }];
  const usage = opts.usage ?? [];
  // Chainable select: select() -> from() -> where() -> orderBy() -> limit() -> offset() -> then() resolves to usage
  const selectChain: any = {
    from: () => selectChain,
    where: () => selectChain,
    orderBy: () => selectChain,
    limit: () => selectChain,
    offset: () => selectChain,
    then: (resolve: (v: unknown[]) => void) => resolve(usage),
  };
  return {
    query: {
      subscriptions: { findFirst: async () => subs[0] ?? null },
      usageCounters: {
        findFirst: async () => usage[0] ?? null,
        findMany: async () => usage,
      },
    },
    select: () => selectChain,
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
}

function buildApp(opts: { user: { id: string; role: string; email: string }; db: DbClient | null }) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', opts.user);
    c.set('db', opts.db);
    await next();
  });
  app.route('/usage', usageRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_JWT_SECRET: 'secret',
  R2_PUBLIC_BASE: 'https://r2.example',
  RATE_LIMIT_KV: kv(),
  IDEMPOTENCY_KV: kv(),
  MEDIA_BUCKET: {} as R2Bucket,
} as unknown as Env;

describe('usage routes', () => {
  it('GET /usage returns a counter list and plan', async () => {
    const app = buildApp({ user: { id: 'u1', role: 'authenticated', email: 'u1@x' }, db: makeDb() });
    const res = await app.request('/usage', { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.plan).toBe('pro');
    expect(Array.isArray(body.counters)).toBe(true);
    expect(body.counters.length).toBeGreaterThan(0);
  });

  it('GET /usage/history returns rows for the requested window', async () => {
    const now = new Date();
    const db = makeDb({
      usage: [
        { periodStart: new Date(now.getTime() - 86_400_000), periodKind: 'daily', importsCount: 1, voiceNotesCount: 0, chatMsgsCount: 0, partnerMinutesUsed: '0', shoppingDraftsCount: 0, agentRuns: {} },
        { periodStart: new Date(now.getTime() - 5 * 86_400_000), periodKind: 'daily', importsCount: 0, voiceNotesCount: 2, chatMsgsCount: 0, partnerMinutesUsed: '0', shoppingDraftsCount: 0, agentRuns: {} },
      ],
    });
    const app = buildApp({ user: { id: 'u1', role: 'authenticated', email: 'u1@x' }, db });
    const res = await app.request('/usage/history?days=7', { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toHaveProperty('importsCount');
  });

  it('GET /usage/forecast projects linear end-of-period usage', async () => {
    const app = buildApp({ user: { id: 'u1', role: 'authenticated', email: 'u1@x' }, db: makeDb() });
    const res = await app.request('/usage/forecast', { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toHaveProperty('projections');
    expect(Array.isArray(body.projections)).toBe(true);
    for (const p of body.projections) {
      expect(p).toHaveProperty('key');
      expect(p).toHaveProperty('used');
      expect(p).toHaveProperty('limit');
      expect(p).toHaveProperty('projected');
    }
  });

  it('rejects when database is unavailable', async () => {
    const app = buildApp({ user: { id: 'u1', role: 'authenticated', email: 'u1@x' }, db: null });
    const res = await app.request('/usage', { method: 'GET' }, ENV);
    expect(res.status).toBe(502);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('PROVIDER_ERROR');
  });
});
