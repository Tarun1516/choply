// Cross-cutting contract tests — idempotency replay semantics (§1.5) and
// per-plan rate buckets (§5.3). Mounts the real middleware on scratch
// routes, mirroring contract.test.ts style.
import { describe, it, expect, vi } from 'vitest';
import { createLocalKv } from '../../../../scripts/local-kv';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { PlanTier } from '@choply/shared';
import { requestId } from '../middleware/requestId';
import { rateLimit } from '../middleware/rateLimit';
import { idempotency } from '../middleware/idempotency';
import { sendError, ApiError, err } from '../middleware/errors';

const IDEM_A = '123e4567-e89b-42d3-a456-426614174000';
const IDEM_B = '223e4567-e89b-42d3-a456-426614174000';

class MemKV {
  private m = new Map<string, { v: string; exp: number }>();
  async get(k: string, fmt?: string) {
    const e = this.m.get(k);
    if (!e) return null;
    if (e.exp && e.exp <= Math.floor(Date.now() / 1000)) {
      this.m.delete(k);
      return null;
    }
    if (fmt === 'json') return JSON.parse(e.v);
    return e.v;
  }
  async put(k: string, v: string, o?: { expiration?: number; expirationTtl?: number }) {
    const ttl = o?.expirationTtl ?? (o?.expiration ? o.expiration - Math.floor(Date.now() / 1000) : 0);
    this.m.set(k, { v, exp: ttl > 0 ? Math.floor(Date.now() / 1000) + ttl : 0 });
  }
  keys() {
    return [...this.m.keys()];
  }
}

function makeEnv() {
  return { RATE_LIMIT_KV: new MemKV(), IDEMPOTENCY_KV: new MemKV() } as unknown as Env;
}

function idemApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: 'user-1', role: 'authenticated', email: 'u1@x' });
    await next();
  });
  let calls = 0;
  app.post('/jobs', idempotency(), (c) => {
    calls++;
    return c.json({ ok: true, calls }, 201);
  });
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return { app, calls: () => calls };
}

const postJob = (app: ReturnType<typeof idemApp>['app'], env: Env, key: string | null, body: unknown) =>
  app.request('/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(body),
  }, env);

describe('idempotency replay (§1.5)', () => {
  it('requires the header with 400 VALIDATION_FAILED', async () => {
    const { app } = idemApp();
    const res = await postJob(app, makeEnv(), null, { a: 1 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });

  it('rejects non-uuid keys with 400', async () => {
    const { app } = idemApp();
    const res = await postJob(app, makeEnv(), 'not-a-uuid', { a: 1 });
    expect(res.status).toBe(400);
  });

  it('first write executes with 201 and stores the record', async () => {
    const { app } = idemApp();
    const env = makeEnv();
    const res = await postJob(app, env, IDEM_A, { a: 1 });
    expect(res.status).toBe(201);
    expect(res.headers.get('Idempotency-Replayed')).toBeNull();
    expect((env.IDEMPOTENCY_KV as unknown as MemKV).keys().length).toBe(1);
  });

  it('same key + same body replays without re-executing', async () => {
    const ctx = idemApp();
    const env = makeEnv();
    const first = await postJob(ctx.app, env, IDEM_A, { a: 1 });
    expect(first.status).toBe(201);
    const replay = await postJob(ctx.app, env, IDEM_A, { a: 1 });
    expect(replay.status).toBe(201);
    expect(replay.headers.get('Idempotency-Replayed')).toBe('true');
    expect(((await replay.json()) as Record<string, any>).calls).toBe(1);
    expect(ctx.calls()).toBe(1);
  });

  it('same key + different body conflicts with 409', async () => {
    const ctx = idemApp();
    const env = makeEnv();
    await postJob(ctx.app, env, IDEM_A, { a: 1 });
    const res = await postJob(ctx.app, env, IDEM_A, { a: 2 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('CONFLICT');
  });

  it('different keys execute independently', async () => {
    const ctx = idemApp();
    const env = makeEnv();
    await postJob(ctx.app, env, IDEM_A, { a: 1 });
    const res = await postJob(ctx.app, env, IDEM_B, { a: 1 });
    expect(res.status).toBe(201);
    expect(res.headers.get('Idempotency-Replayed')).toBeNull();
    expect(ctx.calls()).toBe(2);
  });
});

describe('per-plan rate buckets (§5.3)', () => {
  function bucketApp(perPlanRpm: Record<string, number>, tier: string) {
    const app = new Hono<{ Bindings: Env }>();
    app.use('*', requestId);
    app.use('*', async (c, next) => {
      c.set('user', { id: 'user-1', role: 'authenticated', email: 'u1@x' });
      c.set('entitlement', { tier: tier as PlanTier });
      await next();
    });
    app.use('/edge/*', rateLimit({ bucket: 'edge', perPlanRpm, stage: 'post' }));
    app.get('/edge/ping', (c) => c.json({ ok: true }));
    app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
    return app;
  }

  it('free bucket exhausts at its own cap with 429 + Retry-After', async () => {
    const app = bucketApp({ free: 2, pro: 100 }, 'free');
    const env = makeEnv();
    expect((await app.request('/edge/ping', {}, env)).status).toBe(200);
    expect((await app.request('/edge/ping', {}, env)).status).toBe(200);
    const limited = await app.request('/edge/ping', {}, env);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
    expect(((await limited.json()) as Record<string, any>).error.code).toBe('RATE_LIMITED');
  });

  it('higher tiers get higher buckets on the same route', async () => {
    const freeApp = bucketApp({ free: 1, pro: 100 }, 'free');
    const proApp = bucketApp({ free: 1, pro: 100 }, 'pro');
    const freeEnv = makeEnv();
    await freeApp.request('/edge/ping', {}, freeEnv);
    expect((await freeApp.request('/edge/ping', {}, freeEnv)).status).toBe(429);
    const proEnv = makeEnv();
    await proApp.request('/edge/ping', {}, proEnv);
    const second = await proApp.request('/edge/ping', {}, proEnv);
    expect(second.status).toBe(200);
    expect(Number(second.headers.get('X-RateLimit-Limit'))).toBe(100);
  });

  it('Cloudflare native limiter rejects atomically when KV is absent', async () => {
    const app = bucketApp({ free: 100 }, 'free');
    let calls = 0;
    const env = {
      RATE_LIMITER: {
        async limit() {
          calls += 1;
          return { success: calls < 2 };
        },
      },
    } as unknown as Env;
    expect((await app.request('/edge/ping', {}, env)).status).toBe(200);
    const limited = await app.request('/edge/ping', {}, env);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBeTruthy();
    expect(calls).toBe(2);
  });

  it('buckets are namespaced per bucket prefix', async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.use('*', requestId);
    app.use('/a/*', rateLimit({ bucket: 'a', perPlanRpm: { free: 1 } }));
    app.use('/b/*', rateLimit({ bucket: 'b', perPlanRpm: { free: 1 } }));
    app.get('/a/x', (c) => c.json({ ok: true }));
    app.get('/b/x', (c) => c.json({ ok: true }));
    app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
    const env = makeEnv();
    expect((await app.request('/a/x', {}, env)).status).toBe(200);
    expect((await app.request('/a/x', {}, env)).status).toBe(429);
    expect((await app.request('/b/x', {}, env)).status).toBe(200);
  });

  it('local-stack KV enforces the bucket and recovers after the window', async () => {
    const app = bucketApp({ free: 1, pro: 100 }, 'free');
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      const env = { RATE_LIMIT_KV: createLocalKv(() => Date.now()), IDEMPOTENCY_KV: createLocalKv(() => Date.now()) } as unknown as Env;
      expect((await app.request('/edge/ping', {}, env)).status).toBe(200);
      expect((await app.request('/edge/ping', {}, env)).status).toBe(429);
      vi.setSystemTime(new Date('2026-01-01T00:01:01Z'));
      expect((await app.request('/edge/ping', {}, env)).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
