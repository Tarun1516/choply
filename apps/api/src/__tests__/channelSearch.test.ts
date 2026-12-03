// Channel discovery — keyword search (FR-12.1) and channel creation (FR-12.2).
//
// Real communityRoutes + a stubbed DB, like communityContract.test.ts. The
// route re-checks visibility and the keyword in memory after the query returns
// (see canDiscoverChannel / channelMatchesQuery), which is what lets these
// assertions hold against a stub whose `where` is never evaluated.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { communityRoutes } from '../routes/community';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const OTHER = 'user-2';
const NEW_CHANNEL_ID = '623e4567-e89b-42d3-a456-426614174000';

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

function valuesResult(rows: any[] = [{ id: 'row-1' }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  (p as Record<string, unknown>).onConflictDoNothing = () => p;
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

/** Stub DB. Every `findMany` returns the rows it was seeded with — the route's
 *  in-memory pass is what makes the assertions meaningful. */
function makeDb(
  over: Record<string, any> = {},
  rows: { insert?: any[]; update?: any[]; execute?: any[] } = {},
) {
  const inserted: any[] = [];
  const db = {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    insert: (_t: any) => ({
      values: (v: any) => {
        inserted.push(v);
        return valuesResult(rows.insert);
      },
    }),
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => rows.execute ?? [],
  } as unknown as DbClient;
  return { db, inserted };
}

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  // Mounted at the root, exactly as apps/api/src/index.ts does.
  app.route('/', communityRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv() {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
  } as unknown as Env;
}

type Row = {
  id: string;
  name: string;
  description: string | null;
  coverUrl: string | null;
  visibility: string;
  ownerId: string;
  deletedAt: Date | null;
  createdAt: Date;
};

function channel(over: Partial<Row> & { id: string; name: string }): Row {
  return {
    description: null,
    coverUrl: null,
    visibility: 'public',
    ownerId: OTHER,
    deletedAt: null,
    createdAt: new Date('2024-05-01T00:00:00Z'),
    ...over,
  };
}

const DAL = channel({ id: 'ch-dal', name: 'Dal lovers', description: 'Lentils, every single day' });
const BAKE = channel({ id: 'ch-bake', name: 'Baking bench', description: 'Sourdough starters and rye' });
/** Another user's private channel — must never surface in listing or search. */
const OTHER_PRIVATE = channel({
  id: 'ch-secret',
  name: 'Secret supper club',
  description: 'Dal nights, invite only',
  visibility: 'private',
});
/** The caller's own private channel — a member/owner still sees it. */
const OWN_PRIVATE = channel({
  id: 'ch-own-secret',
  name: 'My recipe notebook',
  description: 'Private notes',
  ownerId: USER,
  visibility: 'private',
});
/** Long description, used for the clamp case. */
const LONG = channel({ id: 'ch-long', name: 'Long notes', description: 'y'.repeat(120) });
/** Soft-deleted row — hidden, and not matched by the word its description holds. */
const GONE = channel({ id: 'ch-gone', name: 'Gone channel', description: 'Dal archives', deletedAt: new Date() });

const ALL = [DAL, BAKE, OTHER_PRIVATE, OWN_PRIVATE, LONG, GONE];

async function list(query: string, over: Record<string, any> = {}) {
  const { db } = makeDb({ channels: q(null, ALL), ...over });
  const res = await buildApp(db).request(`/channels${query}`, {}, baseEnv());
  const body = (await res.json()) as { data: Array<Record<string, any>> };
  const ids = (body.data ?? []).map((c) => c.id);
  return { res, body, ids, sorted: [...ids].sort() };
}

describe('GET /channels — keyword search', () => {
  it('returns the unchanged listing when there is no query', async () => {
    const { res, ids, sorted } = await list('');
    expect(res.status).toBe(200);
    // Public channels + the caller's own private one; never another user's
    // private channel, never a soft-deleted one.
    expect(sorted).toEqual(['ch-bake', 'ch-dal', 'ch-long', 'ch-own-secret']);
    expect(ids).not.toContain('ch-secret');
    expect(ids).not.toContain('ch-gone');
  });

  it('treats an empty or whitespace-only query as no query', async () => {
    const plain = await list('');
    for (const query of ['?q=', '?q=%20%20%20', '?q=%20']) {
      const res = await list(query);
      expect(res.res.status, query).toBe(200);
      expect(res.ids, query).toEqual(plain.ids);
    }
  });

  it('matches channel names case-insensitively', async () => {
    const lower = await list('?q=dal');
    const upper = await list('?q=DAL');
    const mixed = await list('?q=DaL%20lo');
    for (const res of [lower, upper, mixed]) expect(res.ids).toEqual(['ch-dal']);
    // The description also contains "Dal", but only for other users' private
    // channels, which must stay invisible.
    expect(lower.ids).not.toContain('ch-secret');
  });

  it('matches descriptions as well as names', async () => {
    const { res, ids } = await list('?q=sourdough');
    expect(res.status).toBe(200);
    expect(ids).toEqual(['ch-bake']);
  });

  it('trims surrounding whitespace in the query', async () => {
    const { ids } = await list('?q=%20%20Baking%20');
    expect(ids).toEqual(['ch-bake']);
  });

  it('accepts `search` as an alias for `q`', async () => {
    const byQ = await list('?q=rye');
    const bySearch = await list('?search=rye');
    expect(bySearch.res.status).toBe(200);
    expect(bySearch.ids).toEqual(byQ.ids);
    expect(byQ.ids).toEqual(['ch-bake']);
  });

  it('clamps an over-long query instead of rejecting it', async () => {
    // 200 characters: only the first 80 are searched. If the input were not
    // clamped the tail ("NOPE") would make this match nothing.
    const { res, ids } = await list(`?q=${'y'.repeat(200)}NOPE`);
    expect(res.status).toBe(200);
    expect(ids).toEqual(['ch-long']);
    // A query that does not match within the clamp window still matches nothing.
    const miss = await list(`?q=${'z'.repeat(200)}`);
    expect(miss.res.status).toBe(200);
    expect(miss.ids).toEqual([]);
  });

  it('never searches into another user’s private channel', async () => {
    // By name …
    const byName = await list('?q=Secret%20supper');
    expect(byName.ids).toEqual([]);
    // … and by a description term only that channel carries.
    const byBody = await list('?q=invite%20only');
    expect(byBody.ids).toEqual([]);
    // The caller's own private channel is still findable by its owner.
    const own = await list('?q=notebook');
    expect(own.ids).toEqual(['ch-own-secret']);
  });

  it('filters `mine=true` to the caller’s channels, and to nothing when they have none', async () => {
    const none = await list('?mine=true');
    expect(none.res.status).toBe(200);
    expect(none.ids).toEqual([]);

    // The stub returns the same membership rows for every findMany, which is
    // enough: membership is read once and reused for `mine` and visibility.
    const member = await list('?mine=true&q=dal', { channelMembers: q(null, [{ channelId: 'ch-dal' }]) });
    expect(member.ids).toEqual(['ch-dal']);
  });

  it('keeps the response envelope the mobile list screen renders', async () => {
    const { body } = await list('?q=bench');
    const row = body.data[0]!;
    expect(Object.keys(row).sort()).toEqual(
      ['coverUrl', 'description', 'id', 'isMember', 'memberCount', 'name', 'role', 'visibility'].sort(),
    );
    expect(row.isMember).toBe(false);
    expect(typeof row.memberCount).toBe('number');
  });
});

describe('POST /channels — creation', () => {
  const json = (body: unknown) =>
    ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

  it('creates a channel and returns the id the create screen navigates to', async () => {
    const { db, inserted } = makeDb(
      { channels: q(null, []) },
      { insert: [{ id: NEW_CHANNEL_ID, name: 'Dal lovers', description: null, coverUrl: null, visibility: 'public' }] },
    );
    const res = await buildApp(db).request(
      '/channels',
      json({ name: 'Dal lovers', visibility: 'public' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.id).toBe(NEW_CHANNEL_ID);
    // The owner membership is written alongside the channel, else the creator
    // would not own the channel they just made.
    expect(inserted[0]).toMatchObject({ slug: 'dal-lovers', name: 'Dal lovers', visibility: 'public' });
    expect(inserted[1]).toMatchObject({ channelId: NEW_CHANNEL_ID, userId: USER, role: 'owner' });
  });

  it('suffixes the slug so a second channel with the same name still creates', async () => {
    // `slug` is UNIQUE while `name` is not — the old route derived the slug from
    // the name, so the second create hit the unique index and 409'd.
    const { db, inserted } = makeDb(
      { channels: q(null, [{ slug: 'dal-lovers' }]) },
      { insert: [{ id: NEW_CHANNEL_ID, name: 'Dal lovers', description: null, coverUrl: null, visibility: 'private' }] },
    );
    const res = await buildApp(db).request(
      '/channels',
      json({ name: 'Dal lovers', visibility: 'private' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(inserted[0]!.slug).toBe('dal-lovers-2');
  });

  it('rejects a whitespace-only name with 400', async () => {
    const { db } = makeDb({ channels: q(null, []) });
    const res = await buildApp(db).request('/channels', json({ name: '   ', visibility: 'public' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('rejects an unknown visibility with 400', async () => {
    const { db } = makeDb({ channels: q(null, []) });
    const res = await buildApp(db).request('/channels', json({ name: 'Dal', visibility: 'secret' }), baseEnv());
    expect(res.status).toBe(400);
  });
});
