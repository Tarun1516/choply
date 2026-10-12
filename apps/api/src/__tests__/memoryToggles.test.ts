// FR-11.4 — memory category toggles must be honoured, not just stored.
//
// The app could flip `preferences` / `cook_history` / `session_summaries` in
// `user_settings.memory_toggles` and read them back, but nothing consulted
// them on write. A user who turned session summaries off still got a
// `session_summary` memory for every ended session, and the manual
// POST /memory endpoint never checked the category at all.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { memoryRoutes, memoryCategoryAllowed, memoryTogglesFor } from '../routes/memory';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/memory', memoryRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app.request.bind(app);
}

const ENV = {} as unknown as Env;

function makeDb(toggles: Record<string, unknown> | null) {
  const inserted: Array<Record<string, unknown>> = [];
  const db: any = {
    query: {
      userSettings: {
        findFirst: async () => (toggles === null ? null : { memoryToggles: toggles }),
      },
      memories: {
        findFirst: async () => null,
        findMany: async () => [],
      },
      subscriptions: {
        findFirst: async () => ({ planTier: 'ai_pro_plus', status: 'active' }),
      },
    },
    insert: () => {
      const rec: any = { values: undefined };
      const b: any = {
        values(v: any) { rec.values = v; return b; },
        set() { return b; },
        where() { return b; },
        returning() { inserted.push(rec.values); return Promise.resolve([{ id: 'm1' }]); },
        then(res: any) { return Promise.resolve([]).then(res); },
      };
      return b;
    },
  };
  return { db: db as DbClient, inserted };
}

const post = (db: DbClient, body: Record<string, unknown>) =>
  buildApp(db)('/memory', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, ENV);

describe('memoryTogglesFor defaults every switch ON', () => {
  it('a missing settings row means all categories allowed', async () => {
    const { db } = makeDb(null);
    await expect(memoryTogglesFor(db, USER)).resolves.toEqual({
      preferences: true,
      cook_history: true,
      session_summaries: true,
    });
  });

  it('only an explicit false disables a category', async () => {
    const { db } = makeDb({ cook_history: false });
    const t = await memoryTogglesFor(db, USER);
    expect(t.cook_history).toBe(false);
    expect(t.preferences).toBe(true);
    expect(t.session_summaries).toBe(true);
  });
});

describe('memoryCategoryAllowed maps categories to toggles', () => {
  it.each([
    ['preference', 'preferences'],
    ['dietary', 'preferences'],
    ['cook_history', 'cook_history'],
    ['cook_event', 'cook_history'],
    ['session_summary', 'session_summaries'],
  ] as const)('%s respects the %s toggle', async (category, toggle) => {
    const off = makeDb({ [toggle]: false });
    await expect(memoryCategoryAllowed(off.db, USER, category)).resolves.toBe(false);
    const on = makeDb({ [toggle]: true });
    await expect(memoryCategoryAllowed(on.db, USER, category)).resolves.toBe(true);
  });

  it('an unknown category is allowed rather than silently dropped', async () => {
    // Refusing to store a category we do not understand would lose data.
    const { db } = makeDb({ preferences: false, cook_history: false, session_summaries: false });
    await expect(memoryCategoryAllowed(db, USER, 'future_category')).resolves.toBe(true);
  });
});

describe('POST /memory honours the toggle', () => {
  const body = { category: 'session_summary', text: 'Cooked dal well' };

  it('writes when the category is enabled', async () => {
    const { db, inserted } = makeDb({ session_summaries: true });
    const res = await post(db, body);
    expect(res.status).toBe(201);
    expect(inserted).toHaveLength(1);
  });

  it('403s with a clear message when the user switched it off', async () => {
    const { db, inserted } = makeDb({ session_summaries: false });
    const res = await post(db, body);
    expect(res.status).toBe(403);
    const payload = (await res.json()) as { error: { message: string } };
    expect(payload.error.message).toMatch(/switched off/i);
    // Crucially, nothing was written.
    expect(inserted).toHaveLength(0);
  });

  it('a false toggle for one category does not block another', async () => {
    const { db, inserted } = makeDb({ session_summaries: false });
    const res = await post(db, { category: 'preference', text: 'Prefers medium heat' });
    expect(res.status).toBe(201);
    expect(inserted).toHaveLength(1);
  });
});

describe('the session-summary worker honours the opt-out', () => {
  it('checks memory_toggles before writing a session_summary', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../../workers/trigger/sessionSummary.job.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/toggles\.session_summaries === false/);
    expect(src).toMatch(/skipped: 'opt_out'/);
  });

  it('the plan gate and the toggle gate are both present', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../../../workers/trigger/sessionSummary.job.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/PLANS\[tier\]\.sessionSummaryToMemory/);
    expect(src).toMatch(/memoryToggles/);
  });
});
