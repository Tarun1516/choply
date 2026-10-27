// §9.8 new_features.md — contract tests for the NF1–NF8 / B1–B2 route domains.
// Same harness style as usage.test.ts: Hono app + fake user + per-route DB
// doubles. Entitlement gates (402 shapes), metering, and the money paths are
// the assertions that matter here.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { savingsRoutes } from '../routes/savings';
import { dietaryRoutes } from '../routes/dietary';
import { substitutionRoutes } from '../routes/substitutions';
import { creatorRoutes } from '../routes/creator';
import { opsRoutes } from '../routes/ops';
import { cookingIqRoutes } from '../routes/cookingIq';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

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

const USER = { id: 'u1', role: 'authenticated', email: 'u1@x' };

function baseEnv(extra: Record<string, unknown> = {}): Env {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
    ...extra,
  } as unknown as Env;
}

function buildApp(routes: Hono<{ Bindings: Env }>, mount: string, db: DbClient | null, envExtra: Record<string, unknown> = {}) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', USER);
    c.set('db', db);
    c.set('entitlement', { tier: 'pro' });
    await next();
  });
  app.route(mount, routes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return { app, env: baseEnv(envExtra) };
}

/** Query-proxy DB double: every table's findFirst/findMany resolves from the
 *  given tables map; select() chains resolve from `selects` in call order. */
function makeDb(opts: {
  subs?: Array<{ planTier: string; status: string }>;
  tables?: Record<string, { first?: unknown; many?: unknown[] }>;
  selects?: unknown[][];
  returning?: unknown[];
  executedRows?: unknown[][];
} = {}): DbClient {
  // `resolveTier` (entitlement.ts) reads db.query.subscriptions.findFirst.
  // Fold the `subs` option into the tables map under the `subscriptions` key
  // so paid-tier tests actually resolve to their declared plan — previously
  // subs was accepted but never wired, so every paid-tier contract test
  // resolved to 'free' and gate-assertions saw 402 where the route code was
  // correct.
  const subs = opts.subs ?? [{ planTier: 'pro', status: 'active' }];
  const tables: Record<string, { first?: unknown; many?: unknown[] }> = {
    ...(opts.tables ?? {}),
    subscriptions: {
      first: subs[0]
        ? { userId: 'u1', planTier: subs[0]!.planTier, status: subs[0]!.status, currentPeriodEnd: null }
        : null,
    },
  };
  const selects = opts.selects ?? [];
  let selectIdx = 0;
  let returningIdx = 0;
  let execIdx = 0;
  const chain: Record<string, unknown> = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    offset: () => chain,
    groupBy: () => chain,
    leftJoin: () => chain,
    innerJoin: () => chain,
    then: (resolve: (v: unknown[]) => void) => resolve(selects[selectIdx++] ?? []),
  };
  /** insert().values().returning() AND insert().values().onConflict*.returning()
   *  must both resolve — consumeQuota uses the on-conflict chain.
   *  `returning: []` (empty array, not omitted) simulates the atomic
   *  gate-and-consume's cap-HIT path: the WHERE-clause made Postgres skip the
   *  row, so `.returning()` resolves to no rows. */
  const insertChain: Record<string, unknown> = {
    values: () => insertChain,
    onConflictDoUpdate: () => insertChain,
    onConflictDoNothing: () => insertChain,
    where: () => insertChain,
    returning: async () => {
      if (opts.returning) {
        const rows = opts.returning[returningIdx++] ?? [];
        return Array.isArray(rows) ? rows : [rows];
      }
      return [{ id: 'row-1' }];
    },
  };
  const updateChain: Record<string, unknown> = {
    set: () => updateChain,
    where: () => updateChain,
    returning: async () => {
      if (opts.returning) {
        const rows = opts.returning[returningIdx++] ?? [];
        return Array.isArray(rows) ? rows : [rows];
      }
      return [{ id: 'row-1' }];
    },
  };
  return {
    query: new Proxy({}, {
      get: (_t, table: string) => ({
        findFirst: async () => (tables[table]?.first ?? null) as never,
        findMany: async () => (tables[table]?.many ?? []) as never,
      }),
    }),
    select: () => chain,
    insert: () => insertChain,
    update: () => updateChain,
    delete: () => ({ where: () => ({ returning: async () => [] }) }),
    execute: async () => ({ rows: opts.executedRows?.[execIdx++] ?? [] }),
  } as unknown as DbClient;
}

const json = (body: unknown, method = 'POST'): RequestInit => ({
  method,
  body: JSON.stringify(body),
  headers: {
    'Content-Type': 'application/json',
    // idempotency() requires a uuid key on job-enqueueing POSTs.
    'Idempotency-Key': '11111111-2222-3333-4444-555555555555',
  },
});

// ── NF3 savings ──
describe('NF3 savings routes', () => {
  it('free tier clamps history to 3 months and reports the unlock window', async () => {
    const db = makeDb({
      subs: [{ planTier: 'free', status: 'active' }],
      tables: { savingsSnapshots: { many: [{ periodStart: '2026-10-01', foodSavedMinor: 100, wasteLostMinor: 0, mealsCooked: 4, orderingBaselineMinor: 100, streakWeeks: 1, computedAt: new Date() }] } },
    });
    const { app, env } = buildApp(savingsRoutes, '/savings', db);
    const res = await app.request('/savings?months=12', { method: 'GET' }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { monthsUnlocked: number; data: unknown[] };
    expect(body.monthsUnlocked).toBe(3);
    expect(body.data.length).toBe(1);
  });

  it('pdf requires Pro (402 with plan-required code on free)', async () => {
    const db = makeDb({ subs: [{ planTier: 'free', status: 'active' }] });
    const { app, env } = buildApp(savingsRoutes, '/savings', db);
    const res = await app.request('/savings/pdf', { method: 'GET' }, env);
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('refresh recomputes and upserts the current month', async () => {
    const db = makeDb({ selects: [[]] });
    const { app, env } = buildApp(savingsRoutes, '/savings', db);
    const res = await app.request('/savings/refresh', { method: 'POST' }, env);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { refreshed: boolean }).refreshed).toBe(true);
  });
});

// ── NF7 dietary guardian ──
describe('NF7 dietary routes', () => {
  it('free tier caps household profiles at 1 with the entitlement shape', async () => {
    const db = makeDb({
      subs: [{ planTier: 'free', status: 'active' }],
      selects: [[{ count: 1 }]],
    });
    const { app, env } = buildApp(dietaryRoutes, '/dietary', db);
    const res = await app.request('/dietary/profiles', json({ memberName: 'Aarav', kind: 'allergy', allergens: ['peanut'], conditions: [], active: true }), env);
    expect(res.status).toBe(402);
    const body = (await res.json()) as { error: { code: string; details: { limit: number } } };
    expect(body.error.code).toBe('ENTITLEMENT_LIMIT');
    expect(body.error.details.limit).toBe(1);
  });

  it('evaluate returns per-member conflicts for trigger matches', async () => {
    const db = makeDb({
      tables: {
        dietaryProfiles: {
          many: [{ id: 'p1', userId: 'u1', memberName: 'Aarav', kind: 'allergy', allergens: ['peanut'], conditions: [], severity: 'fatal', active: true }],
        },
      },
    });
    const { app, env } = buildApp(dietaryRoutes, '/dietary', db);
    const res = await app.request('/dietary/evaluate', json({ ingredients: ['peanut butter', 'onion'] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { conflicts: Array<{ memberName: string; matchedOn: string[] }> };
    expect(body.conflicts).toHaveLength(1);
    expect(body.conflicts[0]!.memberName).toBe('Aarav');
    expect(body.conflicts[0]!.matchedOn).toContain('peanut');
  });
});

// ── NF5 substitution graph ──
describe('NF5 substitution routes', () => {
  it('free tier hits the daily lookup cap (402) after the plan allowance', async () => {
    const db = makeDb({
      subs: [{ planTier: 'free', status: 'active' }],
      tables: { substitutions: { first: null } },
      // consumeQuota's atomic INSERT … ON CONFLICT … WHERE used < cap returns
      // NO rows when the cap is hit (Postgres skips) — empty returning = the
      // exhausted signal, which the route turns into ENTITLEMENT_LIMIT.
      returning: [],
    });
    const { app, env } = buildApp(substitutionRoutes, '/substitutions', db);
    const res = await app.request('/substitutions/lookup?from=vanilla&to=chocolate', { method: 'GET' }, env);
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('ENTITLEMENT_LIMIT');
  });

  it('unpaid users cannot contribute (plan-required 402)', async () => {
    const db = makeDb({ subs: [{ planTier: 'free', status: 'active' }] });
    const { app, env } = buildApp(substitutionRoutes, '/substitutions', db);
    const res = await app.request('/substitutions', json({ fromKey: 'vanilla', toKey: 'chocolate' }), env);
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('paid contribution lands as pending for curation', async () => {
    const db = makeDb({ tables: { substitutions: { first: null } }, returning: [{ id: 's1', fromKey: 'vanilla', toKey: 'chocolate', status: 'pending', useCount: 0, upvotes: 0, source: 'community' }] });
    const { app, env } = buildApp(substitutionRoutes, '/substitutions', db);
    const res = await app.request('/substitutions', json({ fromKey: 'vanilla', toKey: 'chocolate', ratioText: '1:1' }), env);
    expect(res.status).toBe(201);
    expect(((await res.json()) as { status: string }).status).toBe('pending');
  });
});

// ── NF6 creator ──
describe('NF6 creator routes', () => {
  it('unapproved creators cannot create products (403)', async () => {
    // The route looks up the caller's profile WHERE status='approved'; a mock
    // row can't model the WHERE clause, so `first: null` is what an unapproved
    // creator resolves to → forbidden.
    const db = makeDb({ tables: { creatorProfiles: { first: null } } });
    const { app, env } = buildApp(creatorRoutes, '/creator', db);
    const res = await app.request('/creator/products', json({ type: 'collection', title: 'Thali nights', priceInr: 99, collectionId: '11111111-1111-1111-1111-111111111111' }), env);
    expect(res.status).toBe(403);
  });

  it('purchase requires Razorpay credentials (fail-closed provider error)', async () => {
    const db = makeDb({
      tables: {
        // creatorId = null → own-check if (product.creatorId) is false; no
        // seller profile lookup in purchase route (that happens in confirm).
        creatorProducts: { first: { id: 'prod1', creatorId: null, type: 'collection', title: 'T', priceMinor: 9900, active: true } },
        creatorPurchases: { first: null },
      },
    });
    const { app, env } = buildApp(creatorRoutes, '/creator', db, {}); // no RAZORPAY keys
    const res = await app.request('/creator/products/prod1/purchase', json({}), env);
    if (res.status !== 502) {
      const body = await res.clone().json().catch(() => ({}));
      console.error('[purchase test] got', res.status, body);
    }
    expect(res.status).toBe(502);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('PROVIDER_ERROR');
  });

  it('creator approval is a moderation-console action, not a user action', async () => {
    const db = makeDb({ tables: { creatorProfiles: { first: { id: 'cp1', userId: 'other', status: 'applied' } } } });
    const { app, env } = buildApp(creatorRoutes, '/creator', db);
    const res = await app.request('/creator/other/status', json({ status: 'approved' }, 'PATCH'), env);
    expect(res.status).toBe(403);
  });
});

// ── B1/B2 ops ──
describe('B1/B2 ops routes', () => {
  it('compliance dashboard is Team/Enterprise (402 on Pro)', async () => {
    const db = makeDb({ subs: [{ planTier: 'pro', status: 'active' }] });
    const { app, env } = buildApp(opsRoutes, '/ops', db);
    const res = await app.request('/ops/compliance?workspaceId=w1', { method: 'GET' }, env);
    expect(res.status).toBe(402);
  });

  it('non-members cannot read a workspace dashboard (403)', async () => {
    const db = makeDb({ subs: [{ planTier: 'team', status: 'active' }], tables: { workspaceMembers: { first: null } } });
    const { app, env } = buildApp(opsRoutes, '/ops', db);
    const res = await app.request('/ops/compliance?workspaceId=w1', { method: 'GET' }, env);
    expect(res.status).toBe(403);
  });

  it('members read the dashboard; dish costs roll up with per-serving math', async () => {
    const db = makeDb({
      subs: [{ planTier: 'team', status: 'active' }],
      tables: {
        workspaceMembers: { first: { workspaceId: 'w1', userId: 'u1', roleKey: 'owner' } },
        // The route reads dish costs via db.query.dishCostSnapshots.findMany.
        dishCostSnapshots: { many: [{ recipeId: 'r1', periodStart: '2026-10-01', costMinor: 10000, servings: 4, wasteMinor: 0, unpricedCount: 1, sessionCount: 3 }] },
      },
    });
    const { app, env } = buildApp(opsRoutes, '/ops', db);
    const res = await app.request('/ops/dish-costs?workspaceId=w1', { method: 'GET' }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ costPerServingMinor: number | null }> };
    expect(body.data[0]!.costPerServingMinor).toBe(2500);
  });
});

// ── NF4 Cooking IQ ──
describe('NF4 cooking-iq routes', () => {
  it('free tier is plan-gated', async () => {
    const db = makeDb({ subs: [{ planTier: 'free', status: 'active' }] });
    const { app, env } = buildApp(cookingIqRoutes, '/cooking-iq', db);
    const res = await app.request('/cooking-iq', { method: 'GET' }, env);
    expect(res.status).toBe(402);
  });

  it('pro reads raw stats with recipe titles joined', async () => {
    const db = makeDb({
      tables: {
        techniqueStats: {
          many: [{ id: 't1', userId: 'u1', recipeId: 'r1', timesCooked: 4, totalSessions: 4, avgSessionSeconds: '1320', substitutionCount: 2, visionOnPathRate: '0.85', avgRating: '4.5', lastCookedAt: new Date() }],
        },
      },
      // The route resolves each row's title via db.select().from(recipes) —
      // the select chain resolves arguments in call order.
      selects: [[{ title: 'Biryani' }]],
    });
    const { app, env } = buildApp(cookingIqRoutes, '/cooking-iq', db);
    const res = await app.request('/cooking-iq', { method: 'GET' }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ recipeTitle: string | null; insightsAvailable: boolean }> };
    expect(body.data[0]!.recipeTitle).toBe('Biryani');
    // Pro gets stats but NOT AI insights (ai_pro_plus gate)…
    expect(body.data[0]!.insightsAvailable).toBe(false);
  });
});
