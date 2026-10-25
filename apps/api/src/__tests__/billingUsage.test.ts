// /billing/usage caps per tier (changes.md §2 acceptance) + Team pooling math
// (changes.md §2: "Team pooling still computes per-seat × seats").
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { billingRoutes } from '../routes/billing';
import { resolvePartnerBudget } from '../services/partnerMetering';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/billing', billingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

function tierDb(planTier: string | null): DbClient {
  return {
    query: {
      subscriptions: {
        findFirst: async () => (planTier ? { planTier, rail: 'razorpay', status: 'active', term: 'monthly', currentPeriodEnd: new Date('2026-12-01T00:00:00Z') } : null),
      },
      // No counter rows this period → used 0 across the board.
      usageCounters: { findFirst: async () => null, findMany: async () => [] },
    },
  } as unknown as DbClient;
}

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_JWT_SECRET: 'secret',
} as unknown as Env;

async function partnerMinutesLimit(planTier: string | null): Promise<number> {
  const res = await buildApp(tierDb(planTier))('/billing/usage', {}, { ...env } as never);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { counters: Array<{ key: string; used: number; limit: number }> };
  const counter = body.counters.find((c) => c.key === 'partnerMinutes');
  expect(counter).toBeDefined();
  expect(counter!.used).toBe(0);
  return counter!.limit;
}

describe('GET /billing/usage — the partner-minute ladder per tier (changes.md §2)', () => {
  it('Free reports 5 minutes', async () => {
    expect(await partnerMinutesLimit(null)).toBe(5);
  });

  it('Pro reports 60 minutes', async () => {
    expect(await partnerMinutesLimit('pro')).toBe(60);
  });

  it('AI Pro+ reports 250 minutes', async () => {
    expect(await partnerMinutesLimit('ai_pro_plus')).toBe(250);
  });

  it('Team reports 100 minutes per seat', async () => {
    expect(await partnerMinutesLimit('team')).toBe(100);
  });

  it('appends the add-on minute balance as its own counter', async () => {
    const db = {
      query: {
        subscriptions: { findFirst: async () => ({ planTier: 'pro', rail: 'razorpay', status: 'active', term: 'monthly', currentPeriodEnd: new Date('2026-12-01T00:00:00Z') }) },
        usageCounters: {
          findFirst: async () => ({ addonMinutesBalance: '300' }),
          findMany: async () => [],
        },
      },
    } as unknown as DbClient;
    const res = await buildApp(db)('/billing/usage', {}, { ...env } as never);
    const body = (await res.json()) as { counters: Array<{ key: string; used: number; limit: number }> };
    const addon = body.counters.find((c) => c.key === 'addonMinutes');
    expect(addon).toBeDefined();
    expect(addon!.used).toBe(300);
    expect(addon!.limit).toBe(-1); // add-ons are a balance, not a capped counter
  });
});

describe('resolvePartnerBudget — Team pooling (changes.md §2)', () => {
  function pooledDb(seats: number, memberUsage: Array<string>): DbClient {
    return {
      query: {
        usageCounters: {
          findFirst: async () => null,
          findMany: async () => memberUsage.map((partnerMinutesUsed) => ({ partnerMinutesUsed })),
        },
        workspaces: { findFirst: async () => ({ seatsIncluded: seats }) },
        workspaceMembers: { findMany: async () => memberUsage.map((_u, i) => ({ userId: `member-${i}` })) },
      },
    } as unknown as DbClient;
  }

  it('cap is per-seat × seats and usage is the pooled sum', async () => {
    const budget = await resolvePartnerBudget(pooledDb(3, ['40', '60']), USER, 'team', 'ws-1');
    expect(budget.pooled).toBe(true);
    expect(budget.seats).toBe(3);
    expect(budget.quotaCap).toBe(300); // 100/seat × 3 seats
    expect(budget.quotaUsed).toBe(100);
    expect(budget.quotaRemaining).toBe(200);
  });

  it('a single-seat team behaves like a personal cap', async () => {
    const budget = await resolvePartnerBudget(pooledDb(1, ['10']), USER, 'team', 'ws-1');
    expect(budget.quotaCap).toBe(100);
    expect(budget.quotaRemaining).toBe(90);
  });

  it('personal (non-team) scope uses the caller tier only', async () => {
    const db = {
      query: {
        usageCounters: { findFirst: async () => ({ partnerMinutesUsed: '55' }), findMany: async () => [] },
      },
    } as unknown as DbClient;
    const budget = await resolvePartnerBudget(db, USER, 'pro', null);
    expect(budget.pooled).toBe(false);
    expect(budget.quotaCap).toBe(60);
    expect(budget.quotaRemaining).toBe(5);
  });

  it('add-on minutes raise the cap', async () => {
    const db = {
      query: {
        usageCounters: { findFirst: async () => ({ partnerMinutesUsed: '250', addonMinutesBalance: '60' }), findMany: async () => [] },
      },
    } as unknown as DbClient;
    const budget = await resolvePartnerBudget(db, USER, 'ai_pro_plus', null);
    expect(budget.quotaCap).toBe(310); // 250 included + 60 add-on
    expect(budget.quotaRemaining).toBe(60);
  });
});
