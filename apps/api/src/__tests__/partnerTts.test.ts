// POST /partner/tts — Sarvam Bulbul synthesis with the session language gate.
import { describe, it, expect, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { vi } from 'vitest';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { partnerRoutes } from '../routes/partner';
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

function makeDb(tier: string | null = null): DbClient {
  return {
    query: {
      subscriptions: { findFirst: async () => (tier ? { planTier: tier, status: 'active' } : null) },
      usageCounters: { findFirst: async () => null },
    },
  } as unknown as DbClient;
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: 'u1', role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    c.set('workspaceId' as never, null as never);
    await next();
  });
  app.route('/partner', partnerRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv(extra: Record<string, unknown> = {}) {
  return {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_JWT_SECRET: 'secret',
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
    SARVAM_API_KEY: 'test-sarvam-key',
    ...extra,
  } as unknown as Env;
}

describe('POST /partner/tts', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('returns audio bytes for EN on free tier', async () => {
    const app = buildApp(makeDb());
    const bytes = new Uint8Array([1, 2, 3, 4]);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(bytes as unknown as BodyInit, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }),
    );
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello', language: 'en-IN' }) }, baseEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('audio/');
    expect((await res.arrayBuffer()).byteLength).toBe(4);
  });

  it('defaults language to hi-IN', async () => {
    const app = buildApp(makeDb());
    let sent: Record<string, unknown> = {};
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      sent = JSON.parse((init as { body: string }).body);
      return new Response(new Uint8Array([9]) as unknown as BodyInit, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    });
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Namaste' }) }, baseEnv());
    expect(res.status).toBe(200);
    expect(sent.language).toBe('hi-IN');
  });

  it('decodes Bulbul JSON base64 envelopes', async () => {
    const app = buildApp(makeDb());
    const b64 = Buffer.from([10, 20, 30]).toString('base64');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ audioContent: b64 }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hi' }) }, baseEnv());
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(3);
  });

  it('rejects free-tier ta-IN with 402 (EN+HI only)', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Vanakkam', language: 'ta-IN' }) }, baseEnv());
    expect(res.status).toBe(402);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('allows ta-IN on pro', async () => {
    const app = buildApp(makeDb('pro'));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(new Uint8Array([1]) as unknown as BodyInit, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }),
    );
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Vanakkam', language: 'ta-IN' }) }, baseEnv());
    expect(res.status).toBe(200);
  });

  it('fails closed with 502 when SARVAM_API_KEY is missing', async () => {
    const app = buildApp(makeDb());
    const env = baseEnv();
    delete (env as unknown as Record<string, unknown>).SARVAM_API_KEY;
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hi' }) }, env);
    expect(res.status).toBe(502);
  });

  it('rejects >500 chars with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/partner/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(501) }) }, baseEnv());
    expect(res.status).toBe(400);
  });
});
