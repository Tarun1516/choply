// POST /pantry/items/from-recipe — FR-8.6 one-tap pantry stock from a recipe.
//
// The route did not exist at all: the pantry could only be filled by hand, one
// typed item at a time, even though the mirror operation (POST /consume, which
// decrements stock after cooking) was fully implemented. The survey claim that
// "endpoints.ts:325 already exists" was wrong — that is the *voice* import.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { pantryRoutes } from '../routes/pantry';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const RECIPE = '11111111-1111-1111-1111-111111111111';

const LINE = (name: string, quantity: string | null, unit: string | null, optional = false) => ({
  id: `l-${name}`,
  recipeId: RECIPE,
  lineOrder: 0,
  name,
  quantity,
  unit,
  ingredientId: null,
  optional,
  group: null,
});

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/pantry', pantryRoutes);
  app.onError((e, c) => {
    if (!(e instanceof ApiError)) console.error('UNMASKED', e);
    return e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal());
  });
  return app.request.bind(app);
}

const ENV = {} as unknown as Env;

function makeDb(opts: {
  recipe?: Record<string, unknown> | null;
  lines?: Array<Record<string, unknown>>;
  pantryCount?: number;
  tier?: string;
}) {
  const inserted: Array<Record<string, unknown>> = [];
  const db: any = {
    query: {
      recipes: {
        findFirst: async () =>
          'recipe' in opts ? opts.recipe : { id: RECIPE, ownerId: USER, servings: '4' },
      },
      recipeIngredients: { findMany: async () => opts.lines ?? [] },
      subscriptions: {
        findFirst: async () =>
          opts.tier ? { planTier: opts.tier, status: 'active' } : { planTier: 'ai_pro_plus', status: 'active' },
      },
      pantryItems: {
        findMany: async () => Array.from({ length: opts.pantryCount ?? 0 }, (_, i) => ({ id: `p${i}` })),
        findFirst: async () => null,
      },
      // attachIngredientId (FR-9.3) resolves each line against the canonical
      // ontology and records a user alias. Both are best-effort, so the fake
      // reports "no match" — these tests are about the from-recipe behaviour,
      // not about ingredient resolution (see ingredientMatch.test.ts).
      ingredients: { findFirst: async () => null },
      ingredientNames: { findFirst: async () => null },
      userSettings: { findFirst: async () => null },
    },
    insert: () => {
      // A real drizzle builder: `insert(t).values(v).returning()` chains.
      const rec: any = { values: undefined };
      const builder: any = {
        values(v: any) {
          rec.values = v;
          return builder;
        },
        set() {
          return builder;
        },
        where() {
          return builder;
        },
        returning() {
          const id = `new-${inserted.length}`;
          inserted.push(rec.values);
          return Promise.resolve([
            { id, ...rec.values, deletedAt: null, brand: null, barcode: null, lowThreshold: null },
          ]);
        },
        // Awaiting the builder itself (no .returning()) must also work.
        then(res: any) {
          return Promise.resolve([]).then(res);
        },
      };
      return builder;
    },
  };
  return { db: db as DbClient, inserted };
}

const post = (db: DbClient, body: Record<string, unknown>) =>
  buildApp(db)('/pantry/items/from-recipe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipeId: RECIPE, ...body }),
  }, ENV);

describe('POST /pantry/items/from-recipe — happy path', () => {
  it('creates one pantry row per ingredient', async () => {
    const { db, inserted } = makeDb({
      lines: [LINE('rice', '200', 'g'), LINE('water', '400', 'ml')],
    });
    const res = await post(db, {});
    if (res.status !== 201) throw new Error(`status ${res.status}: ${JSON.stringify(await res.clone().json())}`);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { addedCount: number; data: unknown[] };
    expect(body.addedCount).toBe(2);
    expect(inserted).toHaveLength(2);
  });

  it('marks the rows as recipe-derived', async () => {
    const { db, inserted } = makeDb({ lines: [LINE('rice', '200', 'g')] });
    await post(db, {});
    expect(inserted[0]!.addedVia).toBe('recipe');
  });

  it('skips optional ingredients by default and includes them on request', async () => {
    const lines = [LINE('rice', '200', 'g'), LINE('garnish', '1', 'tbsp', true)];

    const off = makeDb({ lines });
    const r1 = await post(off.db, {});
    expect(((await r1.json()) as { addedCount: number }).addedCount).toBe(1);

    const on = makeDb({ lines });
    const r2 = await post(on.db, { includeOptional: true });
    expect(((await r2.json()) as { addedCount: number }).addedCount).toBe(2);
  });

  it('scales quantities to the requested servings', async () => {
    // Recipe is authored for 4 servings; asking for 8 doubles the rice.
    const { db, inserted } = makeDb({ lines: [LINE('rice', '200', 'g')] });
    await post(db, { servings: 8 });
    expect(Number(inserted[0]!.quantity)).toBeCloseTo(400, 5);
  });

  it('keeps the authored quantity when servings is omitted', async () => {
    const { db, inserted } = makeDb({ lines: [LINE('rice', '200', 'g')] });
    await post(db, {});
    expect(Number(inserted[0]!.quantity)).toBeCloseTo(200, 5);
  });

  it('accepts the requested location, quality and expiry', async () => {
    const { db, inserted } = makeDb({ lines: [LINE('milk', '1', 'l')] });
    await post(db, { location: 'fridge', quality: 'use_soon', expiryDays: 7 });
    expect(inserted[0]!.location).toBe('fridge');
    expect(inserted[0]!.quality).toBe('use_soon');
    expect(inserted[0]!.expiryDate).toBeTruthy();
  });
});

describe('POST /pantry/items/from-recipe — skips what cannot become stock', () => {
  it('skips a unit-less ingredient ("salt to taste") and says why', async () => {
    const { db, inserted } = makeDb({ lines: [LINE('salt', null, null), LINE('rice', '200', 'g')] });
    const res = await post(db, {});
    const body = (await res.json()) as { skipped: Array<{ name: string; reason: string }> };
    expect(inserted).toHaveLength(1);
    expect(body.skipped).toEqual([{ name: 'salt', reason: 'no_unit' }]);
  });
});

describe('POST /pantry/items/from-recipe — plan cap', () => {
  it('stops at pantryItemsMax instead of inserting past the limit', async () => {
    // Free plan cap is 40; start at 39 and offer 3 ingredients.
    const lines = [LINE('a', '1', 'g'), LINE('b', '1', 'g'), LINE('c', '1', 'g')];
    const { db, inserted } = makeDb({ lines, pantryCount: 39, tier: 'free' });
    const res = await post(db, {});
    const body = (await res.json()) as { addedCount: number; limitReached: boolean; skipped: Array<{ reason: string }> };
    expect(inserted).toHaveLength(1);
    expect(body.addedCount).toBe(1);
    expect(body.limitReached).toBe(true);
    expect(body.skipped.filter((x) => x.reason === 'plan_limit')).toHaveLength(2);
  });

  it('unlimited plans never report the limit', async () => {
    const { db } = makeDb({ lines: [LINE('a', '1', 'g')], tier: 'ai_pro_plus' });
    const res = await post(db, {});
    expect(((await res.json()) as { limitReached: boolean }).limitReached).toBe(false);
  });
});

describe('POST /pantry/items/from-recipe — guards', () => {
  it('404s for a recipe the caller does not own', async () => {
    const { db } = makeDb({ recipe: null, lines: [LINE('a', '1', 'g')] });
    const res = await post(db, {});
    expect(res.status).toBe(404);
  });

  it('400s when the body is not schema-valid', async () => {
    const { db } = makeDb({ lines: [] });
    const res = await post(db, { location: 'garage' });
    expect(res.status).toBe(400);
  });

  it('400s for a recipe with no ingredients', async () => {
    const { db } = makeDb({ lines: [] });
    const res = await post(db, {});
    expect(res.status).toBe(400);
  });
});

describe('the route is reachable and validated', () => {
  it('zod-coverage gate sees it as a validated route', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../routes/pantry.ts', import.meta.url), 'utf8');
    // Without `validate(...)` the zod gate would fail CI.
    expect(src).toMatch(/pantryRoutes\.post\('\/items\/from-recipe', validate\(pantryFromRecipeSchema\)/);
  });
});
