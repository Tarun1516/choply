// Moderation contract tests (Phase 4) — real moderationRoutes + stubbed DB.
//
// Locks down the rules that matter:
//   • a member cannot read another scope's queue; a channel moderator can
//   • the rank checks run inside the definer function (owner/peer refused)
//   • a sanction blocks posting while active, and stops once expired/lifted
//   • rules are readable by viewers and writable only by managers
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { moderationRoutes, activeSanction } from '../routes/moderation';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const CHANNEL_ID = '423e4567-e89b-42d3-a456-426614174000';
const POST_ID = '523e4567-e89b-42d3-a456-426614174000';
const REPORT_ID = '623e4567-e89b-42d3-a456-426614174000';

function valuesResult(rows: any[] = [{ id: 'row-1' }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoNothing = () => p;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  return p;
}

function makeDb(over: Record<string, any> = {}, executed: unknown[] = []): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
    }),
    insert: () => ({ values: () => valuesResult() }),
    update: () => ({ set: () => ({ where: async () => [] }) }),
    delete: () => ({ where: async () => [] }),
    execute: async (q: unknown) => { executed.push(q); return [{ apply_sanction: 'sanction-1' }]; },
  } as unknown as DbClient;
}

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/moderation', moderationRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function env() {
  return { RATE_LIMIT_KV: {} as KVNamespace } as unknown as Env;
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

describe('queue scoping', () => {
  it('a plain member with no moderation scope gets an empty queue', async () => {
    const app = buildApp(makeDb({ channelMembers: q(null, []), communities: q(null, []), communityMembers: q(null, []) }));
    const res = await app.request('/moderation/queue', {}, env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown[] }).data).toEqual([]);
  });

  it('a member cannot ask for a specific channel queue (403)', async () => {
    const app = buildApp(makeDb({
      channelMembers: q({ role: 'member' }),
      channels: q({ id: CHANNEL_ID, communityId: null, deletedAt: null }),
    }));
    const res = await app.request(`/moderation/queue?channelId=${CHANNEL_ID}`, {}, env());
    expect(res.status).toBe(403);
  });

  it('a channel moderator gets their channel reports with a reporter count', async () => {
    const app = buildApp(makeDb({
      channelMembers: q({ role: 'moderator' }),
      channels: q({ id: CHANNEL_ID, communityId: null, deletedAt: null }),
      reports: q(null, [{ id: REPORT_ID, targetType: 'post', targetId: POST_ID, reason: 'spam', state: 'open', reporterId: OTHER, createdAt: new Date() }]),
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, hiddenByFlags: false, deletedAt: null, createdAt: new Date() }),
    }));
    const res = await app.request(`/moderation/queue?channelId=${CHANNEL_ID}`, {}, env());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<Record<string, any>> };
    expect(body.data[0]?.id).toBe(REPORT_ID);
    expect(body.data[0]?.reporters).toBe(1);
  });
});

describe('report actions', () => {
  it('refuses a report on a channel I do not moderate (403)', async () => {
    const app = buildApp(makeDb({
      reports: q({ id: REPORT_ID, targetType: 'post', targetId: POST_ID, state: 'open' }),
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER }),
      channelMembers: q({ role: 'member' }),
      channels: q({ id: CHANNEL_ID, communityId: null }),
    }));
    const res = await app.request(`/moderation/reports/${REPORT_ID}/action`, json({ action: 'dismiss' }), env());
    expect(res.status).toBe(403);
  });

  it('a moderator removes content and sanctions the author', async () => {
    const executed: unknown[] = [];
    const app = buildApp(makeDb({
      reports: q({ id: REPORT_ID, targetType: 'post', targetId: POST_ID, state: 'open' }),
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER }),
      channelMembers: q({ role: 'moderator' }),
    }, executed));
    const res = await app.request(
      `/moderation/reports/${REPORT_ID}/action`,
      json({ action: 'remove_content', sanction: { kind: 'silence', reason: 'spam', expiresAt: new Date(Date.now() + 86_400_000).toISOString() } }),
      env(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.state).toBe('actioned');
    expect(body.sanctionId).toBe('sanction-1');
    // resolve_report + apply_sanction both ran.
    expect(executed.length).toBe(2);
  });

  it('cannot reinstate an open report (409)', async () => {
    const app = buildApp(makeDb({
      reports: q({ id: REPORT_ID, targetType: 'post', targetId: POST_ID, state: 'open' }),
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER }),
      channelMembers: q({ role: 'moderator' }),
    }));
    const res = await app.request(`/moderation/reports/${REPORT_ID}/action`, json({ action: 'reinstate' }), env());
    expect(res.status).toBe(409);
  });
});

describe('sanctions', () => {
  it('applies through the definer function', async () => {
    const executed: unknown[] = [];
    const app = buildApp(makeDb({}, executed));
    const res = await app.request('/moderation/sanctions', json({ userId: OTHER, channelId: CHANNEL_ID, kind: 'warn' }), env());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, unknown>).id).toBe('sanction-1');
    expect(executed.length).toBe(1);
  });

  it('requires a scope (400)', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/moderation/sanctions', json({ userId: OTHER, kind: 'warn' }), env());
    expect(res.status).toBe(400);
  });

  it('lifts a sanction and restores channel membership for a ban', async () => {
    const app = buildApp(makeDb({
      userSanctions: q({ id: 'sanction-1', userId: OTHER, channelId: CHANNEL_ID, communityId: null, kind: 'ban' }),
      channelMembers: q({ role: 'moderator' }),
      channels: q({ id: CHANNEL_ID, communityId: null }),
    }));
    const res = await app.request('/moderation/sanctions/sanction-1/lift', { method: 'POST' }, env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, unknown>).lifted).toBe(true);
  });
});

describe('activeSanction (enforced by every posting path)', () => {
  it('returns an active sanction', async () => {
    const db = makeDb({
      channels: q({ communityId: null }),
      userSanctions: q(null, [{ kind: 'silence', expiresAt: new Date(Date.now() + 1000_000), liftedAt: null }]),
    });
    expect(await activeSanction(db, CHANNEL_ID, USER)).toEqual({ kind: 'silence', expiresAt: expect.any(Date) });
  });

  it('returns null when there is none', async () => {
    const db = makeDb({ channels: q({ communityId: null }), userSanctions: q(null, []) });
    expect(await activeSanction(db, CHANNEL_ID, USER)).toBeNull();
  });
});

describe('rules', () => {
  it('reads a community\'s rules', async () => {
    const app = buildApp(makeDb({ communityRules: q(null, [{ body: 'Be kind', position: 0 }]) }));
    const res = await app.request('/moderation/communities/323e4567-e89b-42d3-a456-426614174000/rules', {}, env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: string[] }).data).toEqual(['Be kind']);
  });

  it('refuses rule edits from a non-manager (403)', async () => {
    const app = buildApp(makeDb({
      communities: q({ ownerId: OTHER }),
      communityMembers: q({ role: 'member' }),
    }));
    const res = await app.request('/moderation/communities/323e4567-e89b-42d3-a456-426614174000/rules', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: ['No spam'] }),
    }, env());
    expect(res.status).toBe(403);
  });
});

describe('triage and community bans', () => {
  it('a moderator takes a report', async () => {
    const executed: unknown[] = [];
    const app = buildApp(makeDb({}, executed));
    const res = await app.request(`/moderation/reports/${REPORT_ID}/triage`, { method: 'POST' }, env());
    expect(res.status).toBe(200);
    expect(executed).toHaveLength(1);
  });

  it('maps a definer refusal to 403, not 500', async () => {
    const db = {
      query: new Proxy({}, { get: () => ({ findFirst: async () => null, findMany: async () => [] }) }),
      insert: () => ({ values: () => valuesResult() }),
      update: () => ({ set: () => ({ where: async () => [] }) }),
      delete: () => ({ where: async () => [] }),
      // The driver wraps the PostgresError, so the code sits on the cause.
      execute: async () => { throw Object.assign(new Error('wrapped'), { cause: { code: '42501' } }); },
    } as unknown as DbClient;
    const app = buildApp(db);
    const res = await app.request('/moderation/sanctions', json({ userId: OTHER, communityId: '323e4567-e89b-42d3-a456-426614174000', kind: 'warn' }), env());
    expect(res.status).toBe(403);
  });

  it('a community-scoped ban is accepted as a sanction', async () => {
    const executed: unknown[] = [];
    const app = buildApp(makeDb({}, executed));
    const res = await app.request('/moderation/sanctions', json({ userId: OTHER, communityId: '323e4567-e89b-42d3-a456-426614174000', kind: 'ban' }), env());
    expect(res.status).toBe(201);
    expect(executed).toHaveLength(1);
  });
});
