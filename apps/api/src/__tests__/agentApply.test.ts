// Agent run confirm / apply / cancel flow tests (F4 acceptance, M6 widening).
// We mount the agent routes on a Hono app with a fake user + db. The
// triggerTask call is dropped (the worker doesn't run in this unit test).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { agentRoutes } from '../routes/agents';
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

interface AgentRun {
  id: string;
  ownerId: string;
  agentType: string;
  status: string;
  input: unknown;
  output: unknown;
  confirmedAt: Date | null;
  confirmedBy: string | null;
  createdAt: Date;
}

function makeDb(opts: {
  runs?: AgentRun[];
  subs?: Array<{ planTier: string; status: string }>;
}): DbClient {
  const runs = opts.runs ?? [];
  const subs = opts.subs ?? [{ planTier: 'ai_pro_plus', status: 'active' }];
  // Helper: invoke a Drizzle where-callback with the operators bag so the
  // production code's `(_, { and, eq }) => ...` form can destructure.
  // We return true on any operator call — the mock's job is to deliver the
  // configured row, not to evaluate real predicates.
  const invokeWhere = (cond: unknown, row: AgentRun) => {
    if (typeof cond === 'function') {
      const ops = {
        and: (...args: unknown[]) => true,
        or: (...args: unknown[]) => true,
        eq: (a: unknown, b: unknown) => true,
        ne: (a: unknown, b: unknown) => true,
        inArray: (a: unknown, b: unknown) => true,
        gte: (a: unknown, b: unknown) => true,
        desc: (a: unknown) => a,
        asc: (a: unknown) => a,
        sql: (s: unknown) => s,
      };
      try {
        return Boolean((cond as (r: AgentRun, operators: Record<string, unknown>) => unknown)(row, ops));
      } catch {
        return true;
      }
    }
    return true;
  };
  return {
    query: {
      agentRuns: {
        findFirst: async (q: unknown) => {
          const builder = q as { where?: (r: AgentRun) => boolean } | undefined;
          if (!builder || typeof builder.where !== 'function') return runs[0] ?? null;
          return runs.find((r) => invokeWhere(builder.where, r)) ?? null;
        },
        findMany: async (q?: unknown) => {
          const builder = q as { where?: (r: AgentRun) => boolean } | undefined;
          if (!builder || typeof builder.where !== 'function') return runs;
          return runs.filter((r) => invokeWhere(builder.where, r));
        },
      },
      subscriptions: {
        findFirst: async () => subs[0] ?? null,
      },
      usageCounters: {
        findFirst: async () => ({ agentRuns: {} }),
      },
    },
    insert: () => ({
      values: (v: Partial<AgentRun>) => ({
        returning: async () => [{ id: v.id ?? '11111111-1111-1111-1111-111111111111', ...v } as AgentRun],
      }),
    }),
    update: () => {
      const lastUpdate: Partial<AgentRun> = {};
      const b: any = {
        set(v: Partial<AgentRun>) { Object.assign(lastUpdate, v); return b; },
        where(cond?: unknown) { invokeWhere(cond, runs[0] ?? ({} as AgentRun)); return b; },
        returning: async () => runs.map((r) => ({ ...r, ...lastUpdate } as AgentRun)),
      };
      return b;
    },
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
}

function buildApp(opts: { user: { id: string; role: string; email: string }; db: DbClient }) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', opts.user);
    c.set('db', opts.db);
    await next();
  });
  app.route('/agents', agentRoutes);
  app.onError((e, c) => {
     
    console.error('test app error:', e);
    return e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal());
  });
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

describe('agent runs — confirm/apply/cancel', () => {
  const RUN_ID = '00000000-0000-0000-0000-000000000001';
  const USER_ID = 'user-1';

  it('rejects /confirm on a run not awaiting confirmation', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'nutrition', status: 'queued', input: {}, output: null, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ approve: true }),
    }, ENV);
    expect(res.status).toBe(409);
  });

  it('rejects /apply on a run that has not been confirmed', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'shopping', status: 'queued', input: {}, output: null, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}/apply`, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' },
      body: JSON.stringify({}),
    }, ENV);
    expect(res.status).toBe(409);
  });

  it('approves a confirmation in awaiting_confirm state', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'shopping', status: 'awaiting_confirm', input: {}, output: null, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ approve: true }),
    }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.status).toBe('queued');
  });

  it('cancels a run in queued state', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'shopping', status: 'queued', input: {}, output: null, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}`, {
      method: 'DELETE',
    }, ENV);
    expect(res.status).toBe(204);
  });

  it('refuses to cancel a completed run', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'shopping', status: 'completed', input: {}, output: null, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}`, {
      method: 'DELETE',
    }, ENV);
    expect(res.status).toBe(409);
  });

  it('returns run detail with tool-call log', async () => {
    const db = makeDb({ runs: [{ id: RUN_ID, ownerId: USER_ID, agentType: 'shopping', status: 'completed', input: {}, output: { ok: true }, confirmedAt: null, confirmedBy: null, createdAt: new Date() }] });
    const app = buildApp({ user: { id: USER_ID, role: 'authenticated', email: 'u@x' }, db });
    const res = await app.request(`/agents/runs/${RUN_ID}`, { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.id).toBe(RUN_ID);
  });
});
