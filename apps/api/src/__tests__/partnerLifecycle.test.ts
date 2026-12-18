// Partner lifecycle contract tests — sessions, heartbeat, end, tasks,
// timers, messages, replan, frame-check, next-step, events, minutes-balance
// (API spec §2.4, F3). Real partnerRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { partnerRoutes } from '../routes/partner';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const RECIPE_ID = '123e4567-e89b-42d3-a456-426614174000';
const SESSION_ID = '223e4567-e89b-42d3-a456-426614174000';
const TIMER_ID = '323e4567-e89b-42d3-a456-426614174000';
const IDEM = '423e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string, fmt?: string) => {
      const v = store.get(k) ?? null;
      if (fmt === 'json' && v) return JSON.parse(v);
      return v;
    },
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

 
function valuesResult(rows: any[] = [{ id: 'row-1', used: '1' }]): any {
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
  return {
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
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/partner', partnerRoutes);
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

const json = (body: unknown, idem = false) =>
  ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': IDEM } : {}) },
    body: JSON.stringify(body),
  }) as RequestInit;

function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SESSION_ID,
    ownerId: USER,
    recipeId: RECIPE_ID,
    state: 'active',
    startedAt: new Date(),
    endedAt: null,
    minutesConsumed: '0',
    minutesBudget: 29,
    cameraEnabled: false,
    language: 'en-IN',
    servings: '2',
    summary: null,
    substitutionsCount: 0,
    livekitRoom: 'partner-x',
    ...overrides,
  };
}

describe('POST /partner/sessions', () => {
  const validBody = { recipeId: RECIPE_ID, camera: false, language: 'en-IN' };

  it('requires an Idempotency-Key (400 without)', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/partner/sessions', json(validBody), baseEnv());
    expect(res.status).toBe(400);
  });

  it('rejects malformed bodies with 400', async () => {
    const app = buildApp(makeDb());
    const noCamera = await app.request('/partner/sessions', json({ recipeId: RECIPE_ID, language: 'en' }, true), baseEnv());
    expect(noCamera.status).toBe(400);
    const badUuid = await app.request('/partner/sessions', json({ recipeId: 'nope', camera: false, language: 'en' }, true), baseEnv());
    expect(badUuid.status).toBe(400);
  });

  it('404s when the recipe is missing or foreign', async () => {
    const app = buildApp(
      makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }), recipes: q(null) }),
    );
    const res = await app.request('/partner/sessions', json(validBody, true), baseEnv());
    expect(res.status).toBe(404);
  });

  it('refuses with 402 when minutes are exhausted', async () => {
    const app = buildApp(
      makeDb({
        subscriptions: q(null),
        recipes: q({ id: RECIPE_ID }),
        usageCounters: q({ partnerMinutesUsed: '30', addonMinutesBalance: '0' }),
      }),
    );
    const res = await app.request('/partner/sessions', json(validBody, true), baseEnv());
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('SESSION_MINUTES_EXHAUSTED');
  });

  it('free tier cannot request uncovered voice locales (402)', async () => {
    const app = buildApp(
      makeDb({
        subscriptions: q(null),
        recipes: q({ id: RECIPE_ID }),
        usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
      }),
    );
    const res = await app.request('/partner/sessions', json({ ...validBody, language: 'fr-FR' }, true), baseEnv());
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('creates a session with 201 and live transport payload (null when LiveKit unconfigured)', async () => {
    const app = buildApp(
      makeDb(
        {
          subscriptions: q({ planTier: 'pro', status: 'active' }),
          recipes: q({ id: RECIPE_ID }),
          recipeSteps: q(null, []),
          recipeIngredients: q(null, []),
          usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
        },
        { insert: [{ id: SESSION_ID }] },
      ),
    );
    const res = await app.request('/partner/sessions', json(validBody, true), baseEnv());
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.sessionId).toBe(SESSION_ID);
    expect(body.livekit === null || body.livekit.roomName.includes(SESSION_ID)).toBe(true);
    expect(typeof body.minutesRemaining).toBe('number');
  });
});

describe('partner session heartbeat / detail / end', () => {
  it('heartbeat rejects bad payloads with 400', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(sessionRow()) }));
    const badType = await app.request(`/partner/sessions/${SESSION_ID}/heartbeat`, json({ type: 'ping' }), baseEnv());
    expect(badType.status).toBe(400);
    const tooMany = await app.request(
      `/partner/sessions/${SESSION_ID}/heartbeat`,
      json({ type: 'heartbeat', payload: { minutes: 99 } }),
      baseEnv(),
    );
    expect(tooMany.status).toBe(400);
  });

  it('heartbeat 404s foreign sessions and 409s ended ones', async () => {
    const foreign = buildApp(makeDb({ partnerSessions: q(null) }));
    const nf = await foreign.request(`/partner/sessions/${SESSION_ID}/heartbeat`, json({ type: 'heartbeat' }), baseEnv());
    expect(nf.status).toBe(404);
    const ended = buildApp(makeDb({ partnerSessions: q(sessionRow({ state: 'ended' })) }));
    const gone = await ended.request(`/partner/sessions/${SESSION_ID}/heartbeat`, json({ type: 'heartbeat' }), baseEnv());
    expect(gone.status).toBe(409);
  });

  it('heartbeat consumes minutes with 200', async () => {
    const app = buildApp(
      makeDb(
        {
          partnerSessions: q(sessionRow()),
          subscriptions: q(null),
          usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
        },
        { insert: [{ used: '1' }] },
      ),
    );
    const res = await app.request(`/partner/sessions/${SESSION_ID}/heartbeat`, json({ type: 'heartbeat' }), baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.minutesUsed).toBe(1);
    expect(body.minutesRemaining).toBe(4);
    expect(body.exhausted).toBe(false);
  });

  it('detail returns live minutes balance with 200', async () => {
    const app = buildApp(
      makeDb({
        partnerSessions: q(sessionRow({ minutesConsumed: '3' })),
        subscriptions: q({ planTier: 'pro', status: 'active' }),
        usageCounters: q({ partnerMinutesUsed: '3', addonMinutesBalance: '0' }),
        sessionTasks: q(null, []),
        sessionTimers: q(null, []),
      }),
    );
    const res = await app.request(`/partner/sessions/${SESSION_ID}`, {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.minutesUsed).toBe(3);
    expect(body.minutesRemaining).toBe(57);
  });

  it('end rejects bad reasons with 400 and double-end with 409', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(sessionRow()) }));
    const bad = await app.request(`/partner/sessions/${SESSION_ID}/end`, json({ reason: 'bored' }), baseEnv());
    expect(bad.status).toBe(400);
    const ended = buildApp(makeDb({ partnerSessions: q(sessionRow({ state: 'ended' })) }));
    const twice = await ended.request(`/partner/sessions/${SESSION_ID}/end`, json({ reason: 'user' }), baseEnv());
    expect(twice.status).toBe(409);
  });

  it('end composes the summary card with 200', async () => {
    const app = buildApp(
      makeDb({
        partnerSessions: q(sessionRow()),
        subscriptions: q(null),
        usageCounters: q({ partnerMinutesUsed: '2', addonMinutesBalance: '0' }),
        sessionTasks: q(null, [{ status: 'completed' }, { status: 'pending' }]),
        sessionEvents: q(null, []),
        recipeIngredients: q(null, [{ name: 'Milk', quantity: '1', unit: 'L' }]),
      }),
    );
    // recipes.findMany is used (limit 1) — serve via findMany on the recipes table
    const res = await app.request(`/partner/sessions/${SESSION_ID}/end`, json({ reason: 'user', rating: 5 }), baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.summary.tasksTotal).toBe(2);
    expect(body.summary.tasksCompleted).toBe(1);
    expect(body.pantryDecrementProposal.items).toHaveLength(1);
  });

  it('lists sessions with 200', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(null, [sessionRow()]) }));
    const res = await app.request('/partner/sessions', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('minutes-balance reports plan caps with 200', async () => {
    const app = buildApp(
      makeDb({
        subscriptions: q({ planTier: 'pro', status: 'active' }),
        usageCounters: q({ partnerMinutesUsed: '5', addonMinutesBalance: '0' }),
      }),
    );
    const res = await app.request('/partner/minutes-balance', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({ plan: 'pro', includedMinutes: 60, usedMinutes: 5, remainingMinutes: 55 });
  });
});

describe('partner tasks / timers / events / messages / replan', () => {
  it('task patch rejects bad status with 400 and 404s missing tasks', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(sessionRow()) }));
    const bad = await app.request(
      `/partner/sessions/${SESSION_ID}/tasks/${SESSION_ID}:1`,
      { ...json({ status: 'finished' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const missing = buildApp(makeDb({ partnerSessions: q(sessionRow()) }, { update: [] }));
    const nf = await missing.request(
      `/partner/sessions/${SESSION_ID}/tasks/${SESSION_ID}:9`,
      { ...json({ status: 'done' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(nf.status).toBe(404);
  });

  it('task patch completes with auto-end signal', async () => {
    const app = buildApp(
      makeDb(
        { partnerSessions: q(sessionRow()), sessionTasks: q(null, []) },
        { update: [{ sessionId: SESSION_ID, taskOrder: 1, status: 'done' }] },
      ),
    );
    const res = await app.request(
      `/partner/sessions/${SESSION_ID}/tasks/${SESSION_ID}:1`,
      { ...json({ status: 'done' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).autoEndEligible).toBe(true);
  });

  it('task patch normalises the REST `done` to canonical `completed`', async () => {
    // The worker and the session summary count `completed` (TaskStatus in
    // shared/types/enums.ts). A REST tick written verbatim as `done` used to
    // vanish from the summary; the handler must persist the canonical value.
    let written: Record<string, unknown> | undefined;
    const db = makeDb({ partnerSessions: q(sessionRow()), sessionTasks: q(null, []) });
    // The auto-end branch also updates partner_sessions afterwards; keep only
    // the session_tasks write (the one carrying a `status`).
    (db as unknown as Record<string, unknown>).update = (t: unknown) => ({
      set: (v: Record<string, unknown>) => {
        if ('status' in v) written = v;
        return {
          where: (_w: unknown) => ({
            returning: async () => [{ sessionId: SESSION_ID, taskOrder: 1, status: v.status }],
          }),
        };
      },
    });
    (db as unknown as Record<string, unknown>).transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(db);
    const app = buildApp(db);
    const res = await app.request(
      `/partner/sessions/${SESSION_ID}/tasks/${SESSION_ID}:1`,
      { ...json({ status: 'done' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(written?.status).toBe('completed');
    expect(written?.completedBy).toBe('user');
  });

  it('end settles the unused part of the create reserve', async () => {
    // Create charges 1 quota unit up-front; heartbeats add real minutes to
    // minutesConsumed. On end the unspent reserve is returned. A 0-minute
    // session must refund the full unit instead of leaking it.
    const decrements: string[] = [];
    const db = makeDb({
      partnerSessions: q(sessionRow({ minutesConsumed: '0' })),
      subscriptions: q(null),
      usageCounters: q({ partnerMinutesUsed: '1', addonMinutesBalance: '0' }),
      sessionTasks: q(null, []),
      sessionEvents: q(null, []),
      recipeIngredients: q(null, []),
    });
    (db as unknown as Record<string, unknown>).update = (_t: unknown) => ({
      set: (v: Record<string, unknown>) => {
        const v2 = v as { partnerMinutesUsed?: { queryChunks?: Array<Record<string, unknown>> } };
        if (v2.partnerMinutesUsed?.queryChunks) {
          // Literal SQL arrives as { value: [text] } chunks; the bound amount is
          // a Param chunk holding the value under numeric keys.
          decrements.push(
            v2.partnerMinutesUsed.queryChunks
              .flatMap((q) => (Array.isArray(q.value) ? q.value : Object.values(q).filter((x) => typeof x === 'string')))
              .join(''),
          );
        }
        return { where: () => whereResult([]) };
      },
    });
    (db as unknown as Record<string, unknown>).transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(db);
    const app = buildApp(db);
    const res = await app.request(`/partner/sessions/${SESSION_ID}/end`, json({ reason: 'user' }), baseEnv());
    expect(res.status).toBe(200);
    expect(decrements).toHaveLength(1);
    // greatest(0, partner_minutes_used - 1.00): the full reserve came back.
    expect(decrements[0]).toContain('greatest(0,');
    expect(decrements[0]).toContain('1.00');
  });

  it('timer create rejects short durations and creates with 201', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(sessionRow()) }));
    const bad = await app.request(`/partner/sessions/${SESSION_ID}/timers`, json({ label: 'x', durationSec: 1 }), baseEnv());
    expect(bad.status).toBe(400);
    const ok = buildApp(
      makeDb({ partnerSessions: q(sessionRow()) }, { insert: [{ id: TIMER_ID, label: 'Pasta', firesAt: new Date(), state: 'running' }] }),
    );
    const res = await ok.request(`/partner/sessions/${SESSION_ID}/timers`, json({ label: 'Pasta', durationSec: 600 }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe(TIMER_ID);
  });

  it('timer patch 404s unknown timers and updates with 200', async () => {
    const missing = buildApp(makeDb({ partnerSessions: q(sessionRow()), sessionTimers: q(null) }));
    const nf = await missing.request(
      `/partner/sessions/${SESSION_ID}/timers/${TIMER_ID}`,
      { ...json({ state: 'cancelled' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(nf.status).toBe(404);
    const timer = { id: TIMER_ID, label: 'Pasta', firesAt: new Date(), state: 'running' };
    const app = buildApp(
      makeDb({ partnerSessions: q(sessionRow()), sessionTimers: q(timer) }, { update: [{ ...timer, state: 'cancelled' }] }),
    );
    const res = await app.request(
      `/partner/sessions/${SESSION_ID}/timers/${TIMER_ID}`,
      { ...json({ state: 'cancelled' }), method: 'PATCH' },
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).status).toBe('cancelled');
  });

  it('events reject unknown types with 400 and record with 201', async () => {
    const app = buildApp(makeDb({ partnerSessions: q(sessionRow()) }, { insert: [{ id: 'ev-1' }] }));
    const bad = await app.request(`/partner/sessions/${SESSION_ID}/events`, json({ type: 'heartbeat', payload: {} }), baseEnv());
    expect(bad.status).toBe(400);
    const res = await app.request(
      `/partner/sessions/${SESSION_ID}/events`,
      json({ type: 'safety_warning', payload: { text: 'hot!' } }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe('ev-1');
  });

  it('messages validate, refuse ended sessions, and degrade without a key', async () => {
    const app = buildApp(
      makeDb({ partnerSessions: q(sessionRow()), sessionTasks: q(null, []), sessionEvents: q(null, []), userSettings: q(null) }),
    );
    const bad = await app.request(`/partner/sessions/${SESSION_ID}/messages`, json({ text: '' }), baseEnv());
    expect(bad.status).toBe(400);
    const ended = buildApp(makeDb({ partnerSessions: q(sessionRow({ state: 'ended' })) }));
    const gone = await ended.request(`/partner/sessions/${SESSION_ID}/messages`, json({ text: 'hi' }), baseEnv());
    expect(gone.status).toBe(409);
    const res = await app.request(`/partner/sessions/${SESSION_ID}/messages`, json({ text: 'what next?' }), baseEnv());
    expect(res.status).toBe(200);
    expect(typeof ((await res.json()) as Record<string, any>).reply).toBe('string');
  });

  it('replan validates and rewrites pending tasks with 200', async () => {
    // `substitutionReplan` is false on Free — the gate answers 402 before the
    // body is even validated, so the 400 case needs a plan that has the feature.
    const freeApp = buildApp(makeDb({ partnerSessions: q(sessionRow()), subscriptions: q(null) }));
    // The body must be schema-valid or `validate` answers 400 first.
    const gated = await freeApp.request(
      `/partner/sessions/${SESSION_ID}/replan`,
      json({ fromIngredient: 'milk', toIngredient: 'oat milk' }),
      baseEnv(),
    );
    expect(gated.status).toBe(402);
    const app = buildApp(
      makeDb({ partnerSessions: q(sessionRow()), subscriptions: q({ planTier: 'pro', status: 'active' }) }),
    );
    const bad = await app.request(`/partner/sessions/${SESSION_ID}/replan`, json({ fromIngredient: 'milk' }), baseEnv());
    expect(bad.status).toBe(400);
    const ok = buildApp(
      makeDb({
        partnerSessions: q(sessionRow()),
        subscriptions: q({ planTier: 'pro', status: 'active' }),
        sessionTasks: q(null, [
          { sessionId: SESSION_ID, taskOrder: 1, kind: 'ingredient_addition', label: 'Add milk', status: 'active', stepRef: null, dependsOn: [], payload: null, replanGeneration: 0 },
        ]),
      }),
    );
    const res = await ok.request(
      `/partner/sessions/${SESSION_ID}/replan`,
      json({ fromIngredient: 'milk', toIngredient: 'oat milk' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(typeof body.announcement).toBe('string');
    expect(typeof body.rewritten).toBe('number');
  });

  it('frame-check validates, requires camera, and fails closed without a key', async () => {
    const noCam = buildApp(makeDb({ partnerSessions: q(sessionRow({ cameraEnabled: false })) }));
    const camOff = await noCam.request(
      `/partner/sessions/${SESSION_ID}/frame-check`,
      json({ frameBase64: 'x'.repeat(200) }),
      baseEnv(),
    );
    expect(camOff.status).toBe(400);
    const cam = buildApp(makeDb({ partnerSessions: q(sessionRow({ cameraEnabled: true })) }));
    const short = await cam.request(`/partner/sessions/${SESSION_ID}/frame-check`, json({ frameBase64: 'tiny' }), baseEnv());
    expect(short.status).toBe(400);
    const noKey = await cam.request(`/partner/sessions/${SESSION_ID}/frame-check`, json({ frameBase64: 'x'.repeat(200) }), baseEnv());
    expect(noKey.status).toBe(502);
  });

  it('next-step is entitlement-gated and fails closed without a key', async () => {
    const free = buildApp(makeDb({ partnerSessions: q(sessionRow()), subscriptions: q(null) }));
    const gated = await free.request(`/partner/sessions/${SESSION_ID}/next-step`, json({}), baseEnv());
    expect(gated.status).toBe(402);
    expect(((await gated.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
    const pro = buildApp(
      makeDb({ partnerSessions: q(sessionRow()), subscriptions: q({ planTier: 'ai_pro_plus', status: 'active' }) }),
    );
    const noKey = await pro.request(`/partner/sessions/${SESSION_ID}/next-step`, json({}), baseEnv());
    expect(noKey.status).toBe(502);
  });
});
