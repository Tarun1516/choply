// Calendar contract tests — entries CRUD, move, recurrence exceptions,
// reminders, inventory-check, cooked (API spec §2.8, F5). Mounts the real
// calendarRoutes with a stubbed DB: validation + auth (ownership) boundaries
// + happy paths. No live Postgres.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { calendarRoutes } from '../routes/calendar';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const RECIPE_ID = '223e4567-e89b-42d3-a456-426614174000';
const ENTRY_ID = '323e4567-e89b-42d3-a456-426614174000';
const USER = 'user-1';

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

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}): DbClient {
  const db = {
     
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
     
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
  return db;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function entryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ENTRY_ID,
    recipeId: RECIPE_ID,
    date: '2099-02-10',
    slot: 'dinner',
    servings: '2',
    note: null,
    inventoryFlags: [],
    ownerId: USER,
    cooked: false,
    cookedSessionId: null,
    ...overrides,
  };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/calendar', calendarRoutes);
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

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

function recipeStubs() {
  return {
    // title/thumbnailUrl are what decorateEntry copies onto the entry view.
    recipes: q({ id: RECIPE_ID, title: 'Smoke Paneer', thumbnailUrl: null, servings: '2', workspaceId: null }),
    recipeIngredients: q(null, []),
    recipeSteps: q(null, []),
    pantryItems: q(null, []),
    userSettings: q(null, []),
  };
}

describe('POST /calendar/entries', () => {
  it('rejects missing recipeId with 400 VALIDATION_FAILED', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/calendar/entries', json({ date: '2099-02-10', slot: 'dinner', servings: 2 }), baseEnv());
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects bad slot and non-positive servings with 400', async () => {
    const app = buildApp(makeDb());
    const badSlot = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'brunch', servings: 2 }),
      baseEnv(),
    );
    expect(badSlot.status).toBe(400);
    const badServ = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'dinner', servings: 0 }),
      baseEnv(),
    );
    expect(badServ.status).toBe(400);
  });

  it('returns 404 when the recipe does not exist', async () => {
    const app = buildApp(makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), recipes: q(null) }));
    const res = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'dinner', servings: 2 }),
      baseEnv(),
    );
    expect(res.status).toBe(404);
  });

  it('books an entry with 201 and computes inventory flags', async () => {
    const row = entryRow();
    const app = buildApp(
      makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), ...recipeStubs() }, { insert: [row] }),
    );
    const res = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'dinner', servings: 2 }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.id).toBe(ENTRY_ID);
    expect(body.slot).toBe('dinner');
    expect(Array.isArray(body.inventoryFlags)).toBe(true);
    // The slot card names the dish it was booked for, not a hardcoded null.
    expect(body.title).toBe('Smoke Paneer');
  });

  it('persists a recurrence rule on the series anchor (FR-5.1)', async () => {
    // The booking sheet's "repeat weekly" switch sent a rule the API accepted
    // and then dropped: `recurrenceRule` was missing from the insert, so every
    // recurring plan was silently one meal.
    const inserted: Array<Record<string, unknown>> = [];
    const db = makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), ...recipeStubs() }, { insert: [entryRow()] });
    (db as Record<string, any>).insert = () => ({
      values: (v: Record<string, unknown>) => { inserted.push(v); return valuesResult([entryRow()]); },
    });
    const app = buildApp(db);
    const res = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'dinner', servings: 2, recurrence: { rule: 'FREQ=WEEKLY;BYDAY=TU;COUNT=4' } }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const entryInsert = inserted.find((v) => 'date' in v);
    expect(entryInsert?.recurrenceRule).toBe('FREQ=WEEKLY;BYDAY=TU;COUNT=4');
  });

  it('rejects a malformed recurrence rule before writing (400)', async () => {
    const app = buildApp(makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), ...recipeStubs() }, { insert: [entryRow()] }));
    const res = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2099-02-10', slot: 'dinner', servings: 2, recurrence: { rule: 'FREQ=YEARLY' } }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });

  it('free tier cannot book outside the rolling window (402)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null), ...recipeStubs() }));
    const res = await app.request(
      '/calendar/entries',
      json({ recipeId: RECIPE_ID, date: '2020-01-01', slot: 'dinner', servings: 2 }),
      baseEnv(),
    );
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });
});

describe('GET /calendar', () => {
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  it('requires from/to with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/calendar', {}, baseEnv());
    expect(res.status).toBe(400);
  });

  it('rejects ranges over 92 days with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/calendar?from=2026-01-01&to=2026-06-01', {}, baseEnv());
    expect(res.status).toBe(400);
  });

  it('free tier cannot read outside the rolling window (402)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null) }));
    const res = await app.request('/calendar?from=2020-01-01&to=2020-01-07', {}, baseEnv());
    expect(res.status).toBe(402);
  });

  it('lists entries in range with 200', async () => {
    const app = buildApp(
      makeDb({
        subscriptions: q({ planTier: 'pro', status: 'active' }),
        calendarEntries: q(null, [entryRow({ date: day(1) })]),
        recipes: q({ deletedAt: null, flaggedContent: false }),
        recipeIngredients: q(null, []),
        recipeSteps: q(null, []),
      }),
    );
    const res = await app.request(`/calendar?from=${day(0)}&to=${day(5)}`, {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toHaveLength(1);
    expect(body.data[0].recipeAvailable).toBe(true);
  });
});

describe('POST /calendar/entries/:id/exceptions', () => {
  it('moved without movedToDate → 400', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(entryRow()) }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/exceptions`,
      json({ occurrenceDate: '2099-02-10', kind: 'moved' }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });

  it('rejects unknown kinds with 400', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(entryRow()) }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/exceptions`,
      json({ occurrenceDate: '2099-02-10', kind: 'deleted' }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });

  it('records a skip with 201', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(entryRow()) }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/exceptions`,
      json({ occurrenceDate: '2099-02-10', kind: 'skipped' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({ entryId: ENTRY_ID, kind: 'skipped' });
  });

  it('returns 404 for entries owned by someone else', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(null) }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/exceptions`,
      json({ occurrenceDate: '2099-02-10', kind: 'skipped' }),
      baseEnv(),
    );
    expect(res.status).toBe(404);
  });
});

describe('calendar reminders / inventory / cooked / move / delete', () => {
  it('lists reminders with 200', async () => {
    const app = buildApp(
      makeDb({
        calendarEntries: q(entryRow()),
        calendarReminders: q(null, [{ id: 'r1', firesAt: new Date('2099-02-10T09:00:00Z'), kind: 'morning_of' }]),
      }),
    );
    const res = await app.request(`/calendar/entries/${ENTRY_ID}/reminders`, {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toHaveLength(1);
    expect(body.data[0].kind).toBe('morning_of');
  });

  it('free tier over the reminders cap → 402 ENTITLEMENT_LIMIT', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null), calendarEntries: q(entryRow()) }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/reminders`,
      { ...json({ reminders: [{ offsetMinutes: 0 }, { offsetMinutes: 30 }, { offsetMinutes: 60 }, { offsetMinutes: 90 }] }), method: 'PUT' },
      baseEnv(),
    );
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_LIMIT');
  });

  it('replaces reminders within cap with 200', async () => {
    const app = buildApp(
      makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), calendarEntries: q(entryRow()) }),
    );
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/reminders`,
      { ...json({ reminders: [{ offsetMinutes: 60 }] }), method: 'PUT' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
  });

  it('inventory-check flags missing pantry items', async () => {
    const app = buildApp(
      makeDb({
        calendarEntries: q(entryRow()),
        recipes: q({ id: RECIPE_ID, servings: '2', workspaceId: null }),
        recipeIngredients: q(null, [{ name: 'Milk', quantity: '1', unit: 'L', ingredientId: null }]),
        pantryItems: q(null, []),
        userSettings: q(null, []),
      }),
    );
    const res = await app.request(`/calendar/entries/${ENTRY_ID}/inventory-check`, {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.flags[0]).toMatchObject({ ingredientName: 'Milk', kind: 'missing' });
    expect(body.shoppingDraftHint.items).toHaveLength(1);
  });

  it('marks cooked and decrements pantry with 200', async () => {
    const app = buildApp(
      makeDb({
        calendarEntries: q(entryRow()),
        recipes: q({ id: RECIPE_ID, servings: '2' }),
        recipeIngredients: q(null, [{ name: 'Salt', quantity: '1', unit: 'g', ingredientId: 'ing-1' }]),
        pantryItems: q(null, [{ id: 'p1', ingredientId: 'ing-1', customName: 'Salt', quantity: '5', unit: 'g', status: 'ok' }]),
      }),
    );
    const res = await app.request(`/calendar/entries/${ENTRY_ID}/cooked`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({ cooked: true, decremented: 1 });
  });

  it('move rejects bad slot with 400 and applies with 200', async () => {
    const row = entryRow();
    const bad = buildApp(makeDb({ calendarEntries: q(row) }));
    const badRes = await app_request_move(bad);
    expect(badRes.status).toBe(400);
    const app = buildApp(makeDb({ calendarEntries: q(row) }, { update: [{ ...row, date: '2099-02-12' }] }));
    const res = await app.request(
      `/calendar/entries/${ENTRY_ID}/move`,
      { ...json({ date: '2099-02-12', slot: 'lunch' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).date).toBe('2099-02-12');
  });

  it('deletes with 204 and 404s for foreign entries', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(entryRow()) }));
    const res = await app.request(`/calendar/entries/${ENTRY_ID}`, { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
    const foreign = buildApp(makeDb({ calendarEntries: q(null) }));
    const missing = await foreign.request(`/calendar/entries/${ENTRY_ID}`, { method: 'DELETE' }, baseEnv());
    expect(missing.status).toBe(404);
  });

  it('entry detail 404s for foreign entries', async () => {
    const app = buildApp(makeDb({ calendarEntries: q(null) }));
    const res = await app.request(`/calendar/entries/${ENTRY_ID}`, {}, baseEnv());
    expect(res.status).toBe(404);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('NOT_FOUND');
  });

  async function app_request_move(app: ReturnType<typeof buildApp>) {
    return app.request(
      `/calendar/entries/${ENTRY_ID}/move`,
      { ...json({ date: '2099-02-12', slot: 'brunch' }), method: 'PATCH' },
      baseEnv(),
    );
  }
});

// A repeating booking is listed one day at a time as `<entry id>~<date>`.
describe('one day of a repeating meal', () => {
  const series = () => entryRow({ recurrenceRule: 'FREQ=DAILY;COUNT=4' });
  const DAY = `${ENTRY_ID}~2099-02-11`;
  const stubs = () => ({ ...recipeStubs(), calendarEntries: q(series()), calendarExceptions: q(null) });

  it('opens with that day, keeping the id it was listed under', async () => {
    const res = await buildApp(makeDb(stubs())).request(`/calendar/entries/${DAY}`, {}, baseEnv());
    expect(res.status).toBe(200);
    expect((await res.json()) as Record<string, any>).toMatchObject({ id: DAY, date: '2099-02-11', repeats: true, title: 'Smoke Paneer' });
  });

  it('is gone once that day was removed', async () => {
    const db = makeDb({ ...stubs(), calendarExceptions: q({ kind: 'skipped' }) });
    const res = await buildApp(db).request(`/calendar/entries/${DAY}`, {}, baseEnv());
    expect(res.status).toBe(404);
  });

  it('removing it skips the day instead of deleting the series', async () => {
    const skipped: unknown[] = [];
    let seriesDeleted = false;
    const db = makeDb(stubs()) as any;
    db.insert = () => ({ values: (v: unknown) => { skipped.push(v); return valuesResult(); } });
    db.update = () => ({ set: () => ({ where: () => { seriesDeleted = true; return whereResult(); } }) });
    const res = await buildApp(db).request(`/calendar/entries/${DAY}`, { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
    expect(skipped).toEqual([expect.objectContaining({ entryId: ENTRY_ID, occurrenceDate: '2099-02-11', kind: 'skipped' })]);
    expect(seriesDeleted).toBe(false);
  });
});
