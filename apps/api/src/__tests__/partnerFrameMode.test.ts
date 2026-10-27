// Capture-mode lifecycle (changes.md §3/§4/§10) + the privacy invariant that
// outranks everything else (changes.md §11): no code path ever persists camera
// frame bytes to Postgres/R2/logs.
//
// Covers: session create with each frameMode (default phase_auto, burn rate in
// the response), mid-session PATCH (in-stream, debounced 5s, telemetry with
// from/to/atMinutes), ≥5 switches per session, phase routing ticks
// (waiting/active/qa + user override wins), and a recording-DB sweep over
// every write path asserting no frame payload is ever captured.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { partnerRoutes } from '../routes/partner';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';
import { PARTNER_COST } from '@choply/shared';

const USER = 'user-1';
const RECIPE_ID = '123e4567-e89b-42d3-a456-426614174000';
const SESSION_ID = '223e4567-e89b-42d3-a456-426614174000';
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

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

/**
 * Like the lifecycle harness's makeDb, but RECORDS every insert values and
 * update set payload so tests can assert what would have reached Postgres.
 */
function recordingDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}) {
  const inserts: Array<Record<string, unknown> | Array<Record<string, unknown>>> = [];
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
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'secret',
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

const patch = (body: unknown) =>
  ({
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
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
    minutesBudget: 59,
    cameraEnabled: false,
    frameMode: 'phase_auto',
    language: 'en-IN',
    servings: '2',
    summary: null,
    substitutionsCount: 0,
    livekitRoom: 'partner-x',
    ...overrides,
  };
}

/** Standard mocks for a successful session create on Pro. */
function createDb(rows: { insert?: any[] } = {}) {
  return recordingDb(
    {
      subscriptions: q({ planTier: 'pro', status: 'active' }),
      recipes: q({ id: RECIPE_ID }),
      recipeSteps: q(null, []),
      recipeIngredients: q(null, []),
      usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
    },
    rows,
  );
}

describe('POST /partner/sessions — frameMode at the door (changes.md §3)', () => {
  const body = (frameMode?: string) => ({
    recipeId: RECIPE_ID,
    camera: false,
    language: 'en-IN',
    ...(frameMode ? { frameMode } : {}),
  });

  for (const mode of ['continuous', 'phase_auto', 'ondemand'] as const) {
    it(`creates a '${mode}' session echoing the mode and its burn rate`, async () => {
      const { db } = createDb({ insert: [{ id: SESSION_ID }] });
      const res = await buildApp(db).request('/partner/sessions', json(body(mode), true), baseEnv());
      expect(res.status).toBe(201);
      const out = (await res.json()) as Record<string, any>;
      expect(out.frameMode).toBe(mode);
      expect(out.quotaBurnRate).toBe(PARTNER_COST[mode].quotaBurn);
      // changes.md §3 acceptance — each mode must behave differently in the
      // capture loop: the server hands back the mode's quota projection.
      expect(typeof out.estimatedRealMinutesRemaining).toBe('number');
    });
  }

  it('defaults to phase_auto when the client omits frameMode', async () => {
    const { db } = createDb({ insert: [{ id: SESSION_ID }] });
    const res = await buildApp(db).request('/partner/sessions', json(body(), true), baseEnv());
    const out = (await res.json()) as Record<string, any>;
    expect(out.frameMode).toBe('phase_auto');
    expect(out.quotaBurnRate).toBe(1.0);
  });

  it('rejects an unknown mode with 400 (validated enum)', async () => {
    const { db } = createDb();
    const res = await buildApp(db).request('/partner/sessions', json(body('cinematic'), true), baseEnv());
    expect(res.status).toBe(400);
  });
});

describe('PATCH /partner/sessions/:id/frame-mode — mid-session switching (changes.md §4)', () => {
  it('switches in-stream: applied, new mode, new burn rate, no reconnect', async () => {
    const { db, inserts } = recordingDb({
      partnerSessions: q(sessionRow({ frameMode: 'phase_auto', startedAt: new Date(Date.now() - 120_000) })),
      subscriptions: q({ planTier: 'pro', status: 'active' }),
      usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
      sessionEvents: q(null),
    });
    const res = await buildApp(db).request(
      `/partner/sessions/${SESSION_ID}/frame-mode`,
      patch({ frameMode: 'continuous' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const out = (await res.json()) as Record<string, any>;
    expect(out.applied).toBe(true);
    expect(out.frameMode).toBe('continuous');
    expect(out.from).toBe('phase_auto');
    expect(out.quotaBurnRate).toBe(1.6);
    // Projected remaining minutes ride the response so the HUD updates
    // immediately without a reconnect.
    expect(typeof out.estimatedRealMinutesRemaining).toBe('number');

    const evt = inserts.find((i) => (i as Record<string, unknown>).kind === 'frame_mode_change') as Record<string, any>;
    expect(evt).toBeDefined();
    expect(evt.payload).toMatchObject({ from: 'phase_auto', to: 'continuous' });
    expect(typeof evt.payload.atMinutes).toBe('number');
    expect(evt.payload.atMinutes).toBe(2); // started 2 min ago
  });

  it('switching to the current mode is a clean no-op (no event)', async () => {
    const { db, inserts } = recordingDb({
      partnerSessions: q(sessionRow({ frameMode: 'phase_auto' })),
      subscriptions: q({ planTier: 'pro', status: 'active' }),
      usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
      sessionEvents: q(null),
    });
    const res = await buildApp(db).request(
      `/partner/sessions/${SESSION_ID}/frame-mode`,
      patch({ frameMode: 'phase_auto' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const out = (await res.json()) as Record<string, any>;
    expect(out.applied).toBe(false);
    expect(out.debounced).toBe(false);
    expect(inserts).toHaveLength(0);
  });

  it('debounces a second switch inside 5s: applied:false with retryAfterMs', async () => {
    let eventLookups = 0;
    const { db } = recordingDb({
      partnerSessions: q(sessionRow({ frameMode: 'phase_auto' })),
      subscriptions: q({ planTier: 'pro', status: 'active' }),
      usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
      sessionEvents: {
        // 1st PATCH: no prior switch → applied. 2nd PATCH: a switch 1s ago → debounce.
        findFirst: async () => {
          eventLookups += 1;
          return eventLookups > 1 ? { kind: 'frame_mode_change', createdAt: new Date(Date.now() - 1_000) } : null;
        },
      },
    });
    const app = buildApp(db);
    const first = await app.request(
      `/partner/sessions/${SESSION_ID}/frame-mode`,
      patch({ frameMode: 'ondemand' }),
      baseEnv(),
    );
    expect(((await first.json()) as Record<string, any>).applied).toBe(true);
    const second = await app.request(
      `/partner/sessions/${SESSION_ID}/frame-mode`,
      patch({ frameMode: 'continuous' }),
      baseEnv(),
    );
    expect(second.status).toBe(200);
    const out = (await second.json()) as Record<string, any>;
    expect(out.applied).toBe(false);
    expect(out.debounced).toBe(true);
    expect(out.retryAfterMs).toBeGreaterThan(0);
    expect(out.retryAfterMs).toBeLessThanOrEqual(5_000);
  });

  it('accepts ≥5 switches in one session (each older than the 5s window)', async () => {
    const { db, inserts } = recordingDb({
      partnerSessions: q(sessionRow({ frameMode: 'phase_auto' })),
      subscriptions: q({ planTier: 'pro', status: 'active' }),
      usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
      // Every lookup sees the last switch as 6s old — outside the window.
      sessionEvents: q({ kind: 'frame_mode_change', createdAt: new Date(Date.now() - 6_000) }),
    });
    const app = buildApp(db);
    // The mock's session row is static (from = phase_auto on every read), so
    // the cycle avoids phase_auto itself — the route treats to === from as a
    // clean no-op, which the previous test asserts separately.
    const modes = ['ondemand', 'continuous', 'ondemand', 'continuous', 'ondemand', 'continuous'];
    for (const [i, mode] of modes.entries()) {
      const res = await app.request(`/partner/sessions/${SESSION_ID}/frame-mode`, patch({ frameMode: mode }), baseEnv());
      expect(res.status).toBe(200);
      expect(((await res.json()) as Record<string, any>).applied).toBe(true);
      void i;
    }
    const switches = inserts.filter((i) => (i as Record<string, unknown>).kind === 'frame_mode_change');
    expect(switches).toHaveLength(modes.length);
  });

  it('400s an invalid mode and 409s an ended session', async () => {
    const invalid = buildApp(
      recordingDb({ partnerSessions: q(sessionRow()) }).db,
    );
    expect((await invalid.request(`/partner/sessions/${SESSION_ID}/frame-mode`, patch({ frameMode: 'nope' }), baseEnv())).status).toBe(400);

    const ended = buildApp(
      recordingDb({ partnerSessions: q(sessionRow({ state: 'ended' })) }).db,
    );
    const res = await ended.request(`/partner/sessions/${SESSION_ID}/frame-mode`, patch({ frameMode: 'ondemand' }), baseEnv());
    expect(res.status).toBe(409);
  });
});

describe('POST /partner/sessions/:id/phase — phase_auto routing (changes.md §10)', () => {
  const NOW = Date.now();

  function phaseDb(session: Record<string, unknown>, over: Record<string, any> = {}) {
    return recordingDb({
      partnerSessions: q(sessionRow(session)),
      sessionTasks: q(null, []),
      sessionTimers: q(null, []),
      sessionEvents: q(null),
      ...over,
    });
  }

  it('a long running timer with no active task routes to waiting: 1 frame / 10s', async () => {
    const { db, inserts } = phaseDb(
      { frameMode: 'phase_auto' },
      {
        sessionTimers: q(null, [{ firesAt: new Date(NOW + 600_000), durationS: 720 }]),
      },
    );
    const res = await buildApp(db).request(`/partner/sessions/${SESSION_ID}/phase`, json({}), baseEnv());
    expect(res.status).toBe(200);
    const out = (await res.json()) as Record<string, any>;
    expect(out).toMatchObject({ phase: 'waiting', changed: true, routed: true, frameIntervalMs: 10_000, frameMode: 'phase_auto' });
    const evt = inserts.find((i) => (i as Record<string, unknown>).kind === 'phase_change') as Record<string, any>;
    expect(evt).toBeDefined();
    expect(evt.payload).toMatchObject({ from: null, to: 'waiting', taskId: null });
  });

  it('an active task routes to active at 1 FPS and attributes the taskId', async () => {
    const { db, inserts } = phaseDb(
      { frameMode: 'phase_auto' },
      {
        sessionTasks: q(null, [{ taskOrder: 3, status: 'active', kind: 'ingredient_addition' }]),
      },
    );
    const res = await buildApp(db).request(`/partner/sessions/${SESSION_ID}/phase`, json({}), baseEnv());
    const out = (await res.json()) as Record<string, any>;
    expect(out).toMatchObject({ phase: 'active', changed: true, frameIntervalMs: 1_000 });
    const evt = inserts.find((i) => (i as Record<string, unknown>).kind === 'phase_change') as Record<string, any>;
    expect(evt.payload.taskId).toBe(3);
  });

  it('a fresh question with no task movement routes to qa: no frames', async () => {
    // Promise.all issues two findFirst calls: [phase_change, question].
    let eventLookups = 0;
    const { db } = phaseDb({ frameMode: 'phase_auto' }, {
      sessionEvents: {
        findFirst: async () => {
          eventLookups += 1;
          return eventLookups === 2 ? { kind: 'question', createdAt: new Date(NOW - 10_000) } : null;
        },
      },
    });
    const res = await buildApp(db).request(`/partner/sessions/${SESSION_ID}/phase`, json({}), baseEnv());
    const out = (await res.json()) as Record<string, any>;
    expect(out.phase).toBe('qa');
    expect(out.frameIntervalMs).toBeNull();
  });

  it('user override wins: a continuous session is never auto-downgraded', async () => {
    const { db, inserts } = phaseDb(
      { frameMode: 'continuous' },
      {
        sessionTimers: q(null, [{ firesAt: new Date(NOW + 600_000), durationS: 3_600 }]),
      },
    );
    const res = await buildApp(db).request(`/partner/sessions/${SESSION_ID}/phase`, json({}), baseEnv());
    const out = (await res.json()) as Record<string, any>;
    expect(out.routed).toBe(false);
    expect(out.changed).toBe(false);
    expect(out.frameIntervalMs).toBe(1_000); // keeps its own cadence
    expect(inserts).toHaveLength(0); // no phase_change ever written
  });

  it('409s an ended session', async () => {
    const { db } = phaseDb({ state: 'ended' });
    const res = await buildApp(db).request(`/partner/sessions/${SESSION_ID}/phase`, json({}), baseEnv());
    expect(res.status).toBe(409);
  });
});

describe('PRIVACY INVARIANT — no code path persists camera frame bytes (changes.md §11)', () => {
  it('create + heartbeat + mode switch + phase + events + frame-check capture zero frame data', async () => {
    const app = buildApp(createDb({ insert: [{ id: SESSION_ID }] }).db);
    const started = await app.request(
      '/partner/sessions',
      json({ recipeId: RECIPE_ID, camera: true, language: 'en-IN', frameMode: 'continuous' }, true),
      baseEnv(),
    );
    expect(started.status).toBe(201);

    // Every downstream write path runs against a recording DB seeded with the
    // same session row; the marker frame must never appear in any payload.
    const MARKER = 'DEADBEEFFRAMEBYTES';
    const frame = MARKER + 'x'.repeat(256);
    const paths: Array<[string, RequestInit]> = [
      [`/partner/sessions/${SESSION_ID}/heartbeat`, json({ type: 'heartbeat' })],
      [`/partner/sessions/${SESSION_ID}/frame-mode`, patch({ frameMode: 'ondemand' })],
      [`/partner/sessions/${SESSION_ID}/phase`, json({})],
      [`/partner/sessions/${SESSION_ID}/events`, json({ type: 'safety_warning', payload: { text: 'hot!' } })],
      [`/partner/sessions/${SESSION_ID}/frame-check`, json({ frameBase64: frame })],
    ];
    const writePath = (over: Record<string, any>) =>
      recordingDb({
        partnerSessions: q(sessionRow({ cameraEnabled: true })),
        subscriptions: q({ planTier: 'pro', status: 'active' }),
        usageCounters: q({ partnerMinutesUsed: '0', addonMinutesBalance: '0' }),
        sessionEvents: q(null),
        sessionTasks: q(null, []),
        sessionTimers: q(null, []),
        ...over,
      });

    for (const [path, init] of paths) {
      const rec = writePath({});
      const res = await buildApp(rec.db).request(path, init, baseEnv());
      // frame-check legitimately fails closed (no Gemini key in tests) — the
      // invariant holds regardless of status.
      expect([200, 201, 502]).toContain(res.status);
      const allWrites = JSON.stringify({ inserts: rec.inserts, updates: rec.updates });
      expect(allWrites.includes(MARKER)).toBe(false);
      expect(allWrites.includes('frameBase64')).toBe(false);
      expect(allWrites.includes('frameBytes')).toBe(false);
    }

    // And across the create path itself: the session row persists the mode
    // ENUM only — never pixels.
    const created = createDb({ insert: [{ id: SESSION_ID }] });
    await buildApp(created.db).request(
      '/partner/sessions',
      json({ recipeId: RECIPE_ID, camera: true, language: 'en-IN' }, true),
      baseEnv(),
    );
    const sessionRowWrite = created.inserts.find((i) => typeof (i as Record<string, unknown>).frameMode === 'string') as Record<string, unknown> | undefined;
    expect(sessionRowWrite).toBeDefined();
    expect(['continuous', 'ondemand', 'phase_auto']).toContain(sessionRowWrite!.frameMode);
    expect(JSON.stringify(created.inserts).includes('frameBase64')).toBe(false);
  });
});
