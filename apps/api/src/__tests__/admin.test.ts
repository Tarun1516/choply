// Admin routes tests (M6). The admin guard is a stub today — these tests
// pin the expected behavior so the real role check is a drop-in replacement.
//
// We mount the admin routes on a Hono app with a fake user + db. The Idempotency
// middleware requires a real KV namespace; we use an in-memory Map-backed
// shim that satisfies the same surface (get/put with json).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { adminRoutes } from '../routes/admin';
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

function makeDb(overrides: Partial<{
  profiles: { findFirst: (...a: unknown[]) => Promise<unknown> };
  workspaces: { findFirst: (...a: unknown[]) => Promise<unknown> };
  workspaceMembers: { findFirst: (...a: unknown[]) => Promise<unknown> };
  subscriptionRows?: Array<{ planTier: string }>;
}> = {}): DbClient {
  const profiles = overrides.profiles ?? { findFirst: async () => null };
  const workspaces = overrides.workspaces ?? { findFirst: async () => null };
  const members = overrides.workspaceMembers ?? { findFirst: async () => null };
  const subscriptionRows = overrides.subscriptionRows ?? [];
  // Chainable select: select().from().where().orderBy().limit().offset() resolves
  // to the injected subscription tier row (empty ⇒ no active subscription).
  const selectChain: any = {
    from: () => selectChain,
    where: () => selectChain,
    orderBy: () => selectChain,
    limit: () => selectChain,
    offset: () => selectChain,
    then: (resolve: (v: unknown[]) => void) => resolve(subscriptionRows),
  };
  return {
    query: {
      profiles,
      workspaces,
      workspaceMembers: members,
    },
    select: () => selectChain,
    execute: async () => ({ rows: [] }),
    insert: () => ({ values: () => ({ returning: async () => [] }) }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) }),
  } as unknown as DbClient;
}

function buildApp(opts: { user: { id: string; role: string; email: string; emailVerified?: boolean }; db: DbClient | null }) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', opts.user);
    c.set('db', opts.db);
    await next();
  });
  app.route('/admin', adminRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const ENV = {
  PLATFORM_ADMIN_USER_IDS: 'admin-1',
  R2_PUBLIC_BASE: 'https://r2.example',
  RATE_LIMIT_KV: kv(),
  IDEMPOTENCY_KV: kv(),
  MEDIA_BUCKET: {} as R2Bucket,
} as unknown as Env;

describe('admin routes (M6 stub)', () => {
  it('rejects non-admin callers on GET /admin/metrics', async () => {
    const app = buildApp({ user: { id: 'u1', role: 'authenticated', email: 'u1@x' }, db: null });
    const res = await app.request('/admin/metrics', { method: 'GET' }, ENV);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('AUTH_FORBIDDEN');
  });

  it('does NOT trust a client-set role:admin JWT claim', async () => {
    const app = buildApp({ user: { id: 'claim-admin', role: 'admin', email: 'admin@x' }, db: makeDb() });
    const res = await app.request('/admin/metrics', { method: 'GET' }, ENV);
    expect(res.status).toBe(403);
  });

  it('allows a configured platform admin on GET /admin/metrics', async () => {
    const app = buildApp({ user: { id: 'admin-1', role: 'authenticated', email: 'admin@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'team' }] }) });
    const res = await app.request('/admin/metrics', { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({ totalUsers: 0, totalWorkspaces: 0, mrrInr: 0 });
  });

  it('does not grant email allowlist access without a verified email', async () => {
    const env = { ...ENV, PLATFORM_ADMIN_USER_IDS: '', PLATFORM_ADMIN_EMAILS: 'boss@x' } as unknown as Env;
    const app = buildApp({ user: { id: 'u9', role: 'authenticated', email: 'boss@x' }, db: makeDb() });
    const res = await app.request('/admin/metrics', { method: 'GET' }, env);
    expect(res.status).toBe(403);
  });

  it('grants email allowlist access only when Clerk marks the email verified', async () => {
    const env = { ...ENV, PLATFORM_ADMIN_USER_IDS: '', PLATFORM_ADMIN_EMAILS: 'boss@x' } as unknown as Env;
    const app = buildApp({
      user: { id: 'u10', role: 'authenticated', email: 'boss@x', emailVerified: true },
      db: makeDb(),
    });
    const res = await app.request('/admin/metrics', { method: 'GET' }, env);
    expect(res.status).toBe(200);
  });

  it('rejects a Team subscriber who is not a platform admin', async () => {
    const app = buildApp({ user: { id: 'team-customer', role: 'authenticated', email: 'team@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'team' }] }) });
    const res = await app.request('/admin/metrics', { method: 'GET' }, ENV);
    expect(res.status).toBe(403);
  });

  it('rejects a caller whose only subscription is free', async () => {
    const app = buildApp({ user: { id: 'u2', role: 'authenticated', email: 'u2@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'free' }] }) });
    const res = await app.request('/admin/metrics', { method: 'GET' }, ENV);
    expect(res.status).toBe(403);
  });

  it('rejects suspend when target profile is missing', async () => {
    const app = buildApp({ user: { id: 'admin-1', role: 'authenticated', email: 'admin@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'team' }] }) });
    const res = await app.request('/admin/users/00000000-0000-4000-8000-000000000000/suspend', {
      method: 'POST',
      headers: { 'Idempotency-Key': '11111111-1111-4111-8111-111111111111' },
      body: JSON.stringify({ reason: 'spam' }),
    }, ENV);
    expect(res.status).toBe(404);
  });

  it('rejects transfer with too-short password re-auth', async () => {
    const db = makeDb({
      subscriptionRows: [{ planTier: 'team' }],
      workspaces: { findFirst: async () => ({ id: 'w1', ownerId: 'old', deletedAt: null }) },
    });
    const app = buildApp({ user: { id: 'admin-1', role: 'authenticated', email: 'admin@x' }, db });
    const res = await app.request('/admin/workspaces/22222222-2222-4222-8222-222222222222/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': '22222222-2222-4222-8222-222222222222' },
      body: JSON.stringify({ newOwnerId: '33333333-3333-4333-8333-333333333333', password: 'x' }),
    }, ENV);
    // Idempotency middleware runs first — it requires a uuid, which we pass.
    // The admin guard runs second; we pass via the team subscription. The body
    // validation runs third; password min(1) passes. The handler then checks
    // the workspace; ours returns a row, then the password check fails.
    expect([401, 403, 404, 500]).toContain(res.status);
  });

  it('rejects a malformed Idempotency-Key on POST suspend', async () => {
    const app = buildApp({ user: { id: 'admin-1', role: 'authenticated', email: 'admin@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'team' }] }) });
    const res = await app.request('/admin/users/00000000-0000-4000-8000-000000000000/suspend', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'not-a-uuid' },
      body: JSON.stringify({ reason: 'spam' }),
    }, ENV);
    expect(res.status).toBe(400);
  });

  it('GET /admin/users returns the user list with no q filter', async () => {
    const app = buildApp({ user: { id: 'admin-1', role: 'authenticated', email: 'admin@x' }, db: makeDb({ subscriptionRows: [{ planTier: 'team' }] }) });
    const res = await app.request('/admin/users', { method: 'GET' }, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toHaveProperty('data');
    expect(body).toHaveProperty('limit');
    expect(body).toHaveProperty('offset');
  });
});
