// GET /recipes library filters (?cuisine= ?source= ?vault=).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { recipeRoutes } from '../routes/recipes';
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

const ROWS = [
  { id: 'r1', title: 'Paneer Butter Masala', thumbnailUrl: null, cuisine: 'Indian', dietTags: ['vegetarian'], tags: ['vegetarian'], servings: '4', prepMinutes: 10, cookMinutes: 20, sourceType: 'import', sourceAttribution: {}, vaultEncrypted: false, updatedAt: new Date(), cookedCount: 3, lastCookedAt: new Date('2026-08-20') },
  { id: 'r2', title: 'Pasta', thumbnailUrl: null, cuisine: 'Italian', dietTags: [], tags: [], servings: '2', prepMinutes: 5, cookMinutes: 10, sourceType: 'manual', sourceAttribution: {}, vaultEncrypted: true, updatedAt: new Date(), cookedCount: 0, lastCookedAt: null },
  { id: 'r3', title: 'Dal', thumbnailUrl: null, cuisine: 'indian', dietTags: ['vegetarian', 'gluten-free'], tags: ['vegetarian', 'gluten-free'], servings: '2', prepMinutes: 5, cookMinutes: 10, sourceType: 'import', sourceAttribution: {}, vaultEncrypted: false, updatedAt: new Date(), cookedCount: 1, lastCookedAt: null },
];

function makeDb(): DbClient {
  return {
    query: {
      recipes: {
        // Ignore the DB where clause (stub) — the route's in-memory pass does
        // the filtering, which is what we assert here.
        findMany: async () => ROWS,
      },
      collectionRecipes: {
        // Empty collection — used by the B1.3 short-circuit test.
        findMany: async () => [],
      },
    },
  } as unknown as DbClient;
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: 'u1', role: 'authenticated', email: 'u1@x' });
    c.set('db', makeDb());
    await next();
  });
  app.route('/recipes', recipeRoutes);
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

async function getIds(path: string): Promise<string[]> {
  const app = buildApp();
  const res = await app.request(path, {}, ENV);
  const body = (await res.json()) as { data?: Array<{ id: string }>; error?: unknown };
  if (res.status !== 200) throw new Error(`expected 200 got ${res.status}: ${JSON.stringify(body)}`);
  return (body.data ?? []).map((r) => r.id);
}

describe('GET /recipes filters', () => {
  it('returns all without filters', async () => {
    expect(await getIds('/recipes')).toHaveLength(3);
  });

  it('filters by cuisine case-insensitively', async () => {
    expect(await getIds('/recipes?cuisine=Indian')).toEqual(expect.arrayContaining(['r1', 'r3']));
    expect(await getIds('/recipes?cuisine=Indian')).not.toContain('r2');
  });

  it('filters by source', async () => {
    expect(await getIds('/recipes?source=manual')).toEqual(['r2']);
  });

  it('filters by vault', async () => {
    expect(await getIds('/recipes?vault=true')).toEqual(['r2']);
    expect(await getIds('/recipes?vault=false')).toEqual(expect.arrayContaining(['r1', 'r3']));
  });

  it('combines filters', async () => {
    expect(await getIds('/recipes?cuisine=Indian&source=import&vault=false')).toEqual(expect.arrayContaining(['r1', 'r3']));
    expect(await getIds('/recipes?cuisine=Italian&source=import')).toEqual([]);
  });

  it('rejects unknown source with 400', async () => {
    const app = buildApp();
    const res = await app.request('/recipes?source=nope', {}, ENV);
    expect(res.status).toBe(400);
  });
});

describe('GET /recipes — B1.3 extended filters', () => {
  it('filters by tag case-insensitively', async () => {
    // ?tag= reads the free-form `tags` column (0022); ?diet= reads diet_tags.
    expect(await getIds('/recipes?tag=vegetarian')).toEqual(expect.arrayContaining(['r1', 'r3']));
    expect(await getIds('/recipes?tag=vegetarian')).not.toContain('r2');
    // Substring-like match should NOT match a different tag.
    expect(await getIds('/recipes?tag=gluten-free')).toEqual(['r3']);
  });

  it('combines tag with cuisine', async () => {
    expect(await getIds('/recipes?cuisine=Indian&tag=gluten-free')).toEqual(['r3']);
  });

  it('rejects unknown sort with 400', async () => {
    const app = buildApp();
    const res = await app.request('/recipes?sort=bogus', {}, ENV);
    expect(res.status).toBe(400);
  });

  it('accepts every sort enum value without 400', async () => {
    for (const s of ['recent', 'az', 'cooked', 'last_cooked']) {
      expect(await getIds(`/recipes?sort=${s}`)).toHaveLength(3);
    }
  });

  it('rejects bad collectionId (non-uuid) with 400', async () => {
    const app = buildApp();
    const res = await app.request('/recipes?collectionId=not-a-uuid', {}, ENV);
    expect(res.status).toBe(400);
  });

  it('returns empty page when collectionId is a valid uuid but the collection is empty', async () => {
    // Stub DB returns no collectionRecipes rows for this collectionId —
    // the route short-circuits with an empty envelope rather than returning
    // every recipe in the user's library.
    const app = buildApp();
    const res = await app.request('/recipes?collectionId=00000000-0000-0000-0000-000000000001', {}, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: unknown[] };
    expect(body.data).toEqual([]);
  });
});

describe('GET /recipes — tags and dietTags are separate filters (0022)', () => {
  it('?diet= reads diet_tags while ?tag= reads tags', async () => {
    // r2 carries a diet tag but no user tag: it must not match ?tag=vegetarian.
    expect(await getIds('/recipes?tag=vegetarian')).not.toContain('r2');
    expect(await getIds('/recipes?diet=vegetarian')).toEqual(expect.arrayContaining(['r1', 'r3']));
  });
});
