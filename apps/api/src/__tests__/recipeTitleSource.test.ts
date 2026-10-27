// Title provenance guarantees (changes.md §8 acceptance):
//   "A user edit flips titleSource to 'user' and is not overwritten on re-import."
//
// Two mechanisms enforce it and both are asserted here:
//   1. PATCH /recipes/:id with a title sets titleSource='user' (the flip);
//   2. POST /imports with an already-imported URL dedupes to the EXISTING
//      recipe — no new recipe row is written, so nothing can overwrite the
//      user's name.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { recipeRoutes } from '../routes/recipes';
import { importRoutes } from '../routes/imports';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const RECIPE_ID = '123e4567-e89b-42d3-a456-426614174000';
const IDEM = '423e4567-e89b-42d3-a456-426614174000';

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
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

/** Recording db — captures every insert values / update set payload. */
function recordingDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}) {
  const inserts: Array<Record<string, unknown>> = [];
  const updates: Array<Record<string, unknown>> = [];
  const db = {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    insert: (_t: any) => ({
      values: (v: any) => {
        inserts.push(v);
        return valuesResult(rows.insert);
      },
    }),
    update: (_t: any) => ({
      set: (v: any) => {
        updates.push(v);
        return { where: (_w: any) => whereResult(rows.update ?? []) };
      },
    }),
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
  return { db, inserts, updates };
}

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

const ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon',
  SUPABASE_JWT_SECRET: 'secret',
  RATE_LIMIT_KV: kv(),
  IDEMPOTENCY_KV: kv(),
} as unknown as Env;

function buildApp(route: Hono<{ Bindings: Env }>, db: DbClient, mount: string) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route(mount, route);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

const ownedRecipe = () => ({
  id: RECIPE_ID,
  ownerId: USER,
  workspaceId: null,
  title: 'Imported name',
  titleSource: 'video',
  body: {},
  vaultEncrypted: false,
  servings: '2',
});

describe('PATCH /recipes/:id — a user edit is final (changes.md §8)', () => {
  it('flips titleSource to user when the title is edited', async () => {
    const { db, updates } = recordingDb({ recipes: q(ownedRecipe()), recipeVersions: q(null) });
    const req = buildApp(recipeRoutes, db, '/recipes');
    const res = await req(
      `/recipes/${RECIPE_ID}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'My own name for it' }),
      },
      ENV,
    );
    expect(res.status).toBe(200);
    const write = updates.find((u) => 'titleSource' in u);
    expect(write).toBeDefined();
    expect(write!.title).toBe('My own name for it');
    expect(write!.titleSource).toBe('user');
  });

  it('does NOT touch titleSource when the title is left alone', async () => {
    const { db, updates } = recordingDb({ recipes: q(ownedRecipe()), recipeVersions: q(null) });
    const req = buildApp(recipeRoutes, db, '/recipes');
    const res = await req(
      `/recipes/${RECIPE_ID}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ servings: 4 }),
      },
      ENV,
    );
    expect(res.status).toBe(200);
    expect(updates.some((u) => 'titleSource' in u)).toBe(false);
  });
});

describe('POST /imports — re-import cannot overwrite (changes.md §8)', () => {
  it('dedupes an already-imported URL to the existing recipe and writes no title row', async () => {
    const { db, inserts } = recordingDb({
      subscriptions: q(null), // free tier → 10 imports/month cap, used 0
      usageCounters: q(null),
      imports: q({ id: 'imp-1', recipeId: 'rec-9', status: 'ready' }),
    });
    const req = buildApp(importRoutes, db, '/imports');
    const res = await req(
      '/imports',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': IDEM },
        body: JSON.stringify({ kind: 'url', url: 'https://www.youtube.com/shorts/abc' }),
      },
      ENV,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.duplicate).toBe(true);
    expect(body.recipeId).toBe('rec-9');
    expect(body.status).toBe('ready');
    // The only write is the quota counter — no import row, no recipe row, so
    // the user's edited title cannot be overwritten by a re-import.
    expect(inserts.some((i) => 'title' in i || 'titleSource' in i)).toBe(false);
  });
});
