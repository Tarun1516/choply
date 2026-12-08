// Community spaces contract tests — communities, groups, direct messages.
// Real communitySpaceRoutes + stubbed DB. Covers the routes the mobile hub
// calls, including the inline-creation surface.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { communitySpaceRoutes } from '../routes/communitySpaces';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const OTHER = '223e4567-e89b-42d3-a456-426614174000';
const COMMUNITY_ID = '323e4567-e89b-42d3-a456-426614174000';
const CHANNEL_ID = '423e4567-e89b-42d3-a456-426614174000';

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

function valuesResult(rows: any[] = [{ id: 'row-1' }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  (p as Record<string, unknown>).onConflictDoNothing = () => p;
  return p;
}

function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; execute?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => Promise.resolve([]) }) }),
    delete: (_t: any) => ({ where: (_w: any) => Promise.resolve([]) }),
    execute: async () => rows.execute ?? [],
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
  app.route('/', communitySpaceRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function env() {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
  } as unknown as Env;
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

describe('communities', () => {
  it('creates a community and its owner membership', async () => {
    const app = buildApp(makeDb({}, { insert: [{ id: COMMUNITY_ID, name: 'Sunday bakers', description: null, visibility: 'public' }] }));
    const res = await app.request('/communities', json({ name: 'Sunday bakers' }), env());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, unknown>).id).toBe(COMMUNITY_ID);
  });

  it('rejects a nameless community', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/communities', json({ name: '' }), env());
    expect(res.status).toBe(400);
  });

  it('lists public communities plus the caller own', async () => {
    const app = buildApp(makeDb({
      communities: q(null, [{ id: COMMUNITY_ID, name: 'Sunday bakers', description: null, iconUrl: null, visibility: 'public', ownerId: OTHER, createdAt: new Date() }]),
      communityMembers: q(null, []),
      channels: q(null, []),
    }));
    const res = await app.request('/communities', {}, env());
    expect(res.status).toBe(200);
    const body = await res.json() as { data: Array<{ id: string }> };
    expect(body.data[0]?.id).toBe(COMMUNITY_ID);
  });

  it('creates a channel inside a community', async () => {
    const app = buildApp(makeDb(
      {
        communities: q({ id: COMMUNITY_ID, ownerId: USER, visibility: 'public' }),
        channelMembers: q(null, []),
        channels: q(null, []),
      },
      { insert: [{ id: CHANNEL_ID, name: 'Sourdough', description: null, coverUrl: null, visibility: 'public', kind: 'channel', communityId: COMMUNITY_ID, ownerId: USER, slug: 'sourdough' }] },
    ));
    const res = await app.request(`/communities/${COMMUNITY_ID}/channels`, json({ name: 'Sourdough', visibility: 'public' }), env());
    expect(res.status).toBe(201);
    const body = await res.json() as { kind: string; communityId: string };
    expect(body.kind).toBe('channel');
    expect(body.communityId).toBe(COMMUNITY_ID);
  });
});

describe('groups and direct messages', () => {
  it('creates a private group', async () => {
    const app = buildApp(makeDb(
      { channelMembers: q(null, []), channels: q(null, []) },
      { insert: [{ id: CHANNEL_ID, name: 'Weekend cooks', description: null, coverUrl: null, visibility: 'private', kind: 'group', communityId: null, ownerId: USER, slug: 'weekend-cooks' }] },
    ));
    const res = await app.request('/channels/group', json({ name: 'Weekend cooks' }), env());
    expect(res.status).toBe(201);
    expect(((await res.json()) as { kind: string }).kind).toBe('group');
  });

  it('refuses to DM yourself', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/channels/dm', json({ userId: USER }), env());
    expect(res.status).toBe(400);
  });

  it('opens a DM with another cook and returns the existing one on repeat', async () => {
    const existing = {
      id: CHANNEL_ID, name: 'Asha', description: null, coverUrl: null,
      visibility: 'private', kind: 'dm', communityId: null, ownerId: OTHER,
      slug: 'dm-x', directKey: `${USER}:${OTHER}`,
    };
    const app = buildApp(makeDb({
      channels: q(existing, []),
      channelMembers: q(null, []),
    }, { execute: [{ id: OTHER, display_name: 'Asha', avatar_url: null }] }));
    const res = await app.request('/channels/dm', json({ userId: OTHER }), env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as { id: string }).id).toBe(CHANNEL_ID);
  });

  it('lists direct conversations for the caller', async () => {
    const app = buildApp(makeDb({
      channelMembers: q(null, [{ channelId: CHANNEL_ID, role: 'member' }]),
      channels: q(null, [{
        id: CHANNEL_ID, name: 'Asha', description: null, coverUrl: null,
        visibility: 'private', kind: 'dm', communityId: null, ownerId: OTHER,
        slug: 'dm-x', directKey: `${USER}:${OTHER}`,
      }]),
      profiles: q({ id: OTHER, displayName: 'Asha' }),
    }, { execute: [{ id: OTHER, display_name: 'Asha', avatar_url: null }] }));
    const res = await app.request('/channels/direct', {}, env());
    expect(res.status).toBe(200);
    const body = await res.json() as { data: Array<{ kind: string }> };
    expect(body.data[0]?.kind).toBe('dm');
  });
});

describe('cook search', () => {
  it('requires at least two characters', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/users/search?q=a', {}, env());
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown[] }).data).toEqual([]);
  });
});