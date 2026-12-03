// Contract tests for the middleware chain (docs/06 §1.4/§1.9/§5.1):
// error envelope, request-id correlation, Clerk JWT authn, zod validation
// flattening, and edge rate-limit token buckets. No DB/network required.
//
// Clerk JWTs are RS256 verified against the issuer's JWKS. These tests keep
// the REAL crypto path — an in-test RSA keypair stands in for Clerk's — and
// mock only the network hop (createRemoteJWKSet resolves the test public key
// instead of fetching it over HTTP). There is no HS256 acceptance gate in the
// middleware any more, so nothing here can mint a token the prod path would
// accept.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { SignJWT, generateKeyPair } from 'jose';
import { z } from 'zod';
import type { Env } from '../env';
import { requestId } from '../middleware/requestId';
import { rateLimit } from '../middleware/rateLimit';
import { auth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { sendError, ApiError, err } from '../middleware/errors';

const CLERK_ISSUER = 'https://clerk.test.choply.app';

type JwkPublicKey = Awaited<ReturnType<typeof generateKeyPair>>['publicKey'];
type JwkPrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

// The mocked JWKS resolver hands jwtVerify this key at call time (set in
// beforeAll — vi.mock factories are hoisted above module scope).
const jwks = vi.hoisted(() => ({ publicKey: null as unknown as Awaited<ReturnType<typeof import('jose')['generateKeyPair']>>['publicKey'] | null }));

vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();
  return {
    ...actual,
    createRemoteJWKSet: () => async () => jwks.publicKey!,
  };
});

class MemKV {
  private m = new Map<string, { v: string; exp: number }>();
  async get(k: string) {
    const e = this.m.get(k);
    if (!e) return null;
    if (e.exp && e.exp <= Math.floor(Date.now() / 1000)) {
      this.m.delete(k);
      return null;
    }
    return e.v;
  }
  async put(k: string, v: string, o?: { expiration?: number }) {
    this.m.set(k, { v, exp: o?.expiration ?? 0 });
  }
}

function makeEnv() {
  return {
    RATE_LIMIT_KV: new MemKV(),
    CLERK_ISSUER,
  } as unknown as Env;
}

let privateKey: JwkPrivateKey = null as unknown as JwkPrivateKey;
let foreignPrivateKey: JwkPrivateKey = null as unknown as JwkPrivateKey;

beforeAll(async () => {
  const trusted = await generateKeyPair('RS256', { extractable: true });
  jwks.publicKey = trusted.publicKey;
  privateKey = trusted.privateKey;
  const foreign = await generateKeyPair('RS256', { extractable: true });
  foreignPrivateKey = foreign.privateKey;
});

async function sign(payload: Record<string, unknown>, opts: { subject?: string; iat?: number; exp?: string; issuer?: string } = {}) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'RS256' })
    .setSubject(opts.subject ?? 'user-123')
    .setIssuedAt(opts.iat ?? Math.floor(Date.now() / 1000))
    .setIssuer(opts.issuer ?? CLERK_ISSUER)
    .setExpirationTime(opts.exp ?? '1h')
    .sign(privateKey);
}

// Chain under test — order mirrors index.ts §5.1
function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', secureHeaders({
    crossOriginEmbedderPolicy: 'require-corp',
    crossOriginResourcePolicy: 'cross-origin',
    contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"] },
    permissionsPolicy: { camera: [], microphone: [], geolocation: [], payment: [], usb: [] },
    referrerPolicy: 'no-referrer',
    strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    xFrameOptions: 'DENY',
    xContentTypeOptions: 'nosniff',
  }));
  app.use('*', requestId);
  app.use('*', rateLimit());
  app.use('/secure/*', auth);
  app.use('/secure/*', validate(z.object({ email: z.string().email(), qty: z.number().min(1), nested: z.object({ k: z.string().min(2) }) })));
  app.post('/secure/echo', (c) =>
    c.json({ user: c.get('user')!, body: c.get('validated') }),
  );
  app.get('/ping', (c) => c.json({ ok: true }));
  app.onError((error, c) => (error instanceof ApiError ? sendError(c, error) : sendError(c, err.internal())));
  app.notFound((c) => sendError(c, new ApiError('NOT_FOUND', `No route matches ${c.req.path}`)));
  return app;
}

describe('security headers', () => {
  it('sets the API hardening headers on every response', async () => {
    const res = await buildApp().request('/ping', {}, makeEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(res.headers.get('Permissions-Policy')).toContain('camera=()');
    expect(res.headers.get('Cross-Origin-Embedder-Policy')).toBe('require-corp');
  });
});

describe('§1.9 error envelope', () => {
  const app = buildApp();

  it('404 → RFC 9457 shape with code/message/requestId', async () => {
    const res = await app.request('/nope', {}, makeEnv());
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('NOT_FOUND');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('unhandled throw → 500 INTERNAL without leaking internals', async () => {
    const app2 = new Hono<{ Bindings: Env }>();
    app2.use('*', requestId);
    app2.get('/boom', () => {
      throw new Error('secret-detail');
    });
    app2.onError((error, c) =>
      error instanceof ApiError ? sendError(c, error) : sendError(c, err.internal()),
    );
    const res = await app2.request('/boom', {}, makeEnv());
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, any>;
    expect(body.error.code).toBe('INTERNAL');
    expect(body.error.message).not.toContain('secret-detail');
  });

  it('ApiError carries status from ERROR_HTTP_STATUS', () => {
    expect(err.notFound().status).toBe(404);
    expect(err.conflict('x').status).toBe(409);
    expect(err.rateLimited(5).status).toBe(429);
    expect(err.authInvalid().status).toBe(401);
    expect(err.validation('bad').status).toBe(400);
    expect(err.clerkNotConfigured().status).toBe(500);
  });
});

describe('§1.4 request id', () => {
  const app = buildApp();

  it('accepts valid X-Client-Request-Id and echoes it', async () => {
    const clientId = '123e4567-e89b-42d3-a456-426614174000';
    const res = await app.request('/ping', { headers: { 'X-Client-Request-Id': clientId } }, makeEnv());
    expect(res.headers.get('X-Request-Id')).toBe(clientId);
  });

  it('ignores malformed client id, generates server uuid', async () => {
    const res = await app.request('/ping', { headers: { 'X-Client-Request-Id': 'not-a-uuid' } }, makeEnv());
    const id = res.headers.get('X-Request-Id')!;
    expect(id).not.toBe('not-a-uuid');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });
});

describe('§1.2 Clerk JWT authn', () => {
  const app = buildApp();

  it('valid Clerk token (RS256, JWKS-resolved) → user context', async () => {
    const token = await sign({ email: 'chef@choply.app', role: 'authenticated' }, { subject: 'user-abc' });
    const res = await app.request('/secure/echo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email: 'chef@choply.app', qty: 2, nested: { k: 'ok' } }),
    }, makeEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.user).toEqual({ id: 'user-abc', email: 'chef@choply.app', emailVerified: false, role: 'authenticated', clerkSub: 'user-abc' });
  });

  it('missing Clerk issuer → 500 CLERK_NOT_CONFIGURED (fail-closed)', async () => {
    const token = await sign({});
    const env = makeEnv() as unknown as Record<string, unknown>;
    delete env.CLERK_ISSUER;
    const res = await app.request('/secure/echo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    }, env as unknown as Env);
    expect(res.status).toBe(500);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('CLERK_NOT_CONFIGURED');
  });

  it('missing header → 401 AUTH_REQUIRED', async () => {
    const res = await app.request('/secure/echo', { method: 'POST', body: '{}' }, makeEnv());
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('AUTH_REQUIRED');
  });

  it('token signed by a key outside the JWKS → 401 AUTH_INVALID_TOKEN', async () => {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'RS256' })
      .setSubject('u1')
      .setIssuedAt()
      .setIssuer(CLERK_ISSUER)
      .setExpirationTime('1h')
      .sign(foreignPrivateKey);
    const res = await app.request('/secure/echo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    }, makeEnv());
    expect(res.status).toBe(401);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('AUTH_INVALID_TOKEN');
  });

  it('expired token → 401 AUTH_INVALID_TOKEN', async () => {
    const token = await sign({}, { iat: Math.floor(Date.now() / 1000) - 7200, exp: '-1h' });
    const res = await app.request('/secure/echo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: '{}',
    }, makeEnv());
    expect(res.status).toBe(401);
  });
});

describe('Clerk sub → internal uuid JIT provisioning', () => {
  // The SQL resolver and transaction are separate boundaries. The real-DB
  // local-stack journey verifies SQL permissions and profile persistence.
  function stubDb(rows: Map<string, { id: string }>, opts: { failReads?: boolean; failWrites?: boolean; bound: string[] } = { bound: [] }) {
    return {
      execute: async () => {
        if (opts.failReads || opts.failWrites) throw new Error('db down');
        const row = rows.get('user_jit') ?? { id: crypto.randomUUID() };
        rows.set('user_jit', row);
        return [row];
      },
      transaction: async (work: (tx: unknown) => Promise<void>) => work({
        execute: async () => { opts.bound.push('app.user_id'); return []; },
      }),
    };
  }

  function buildProvisionApp(db: unknown) {
    const provisionApp = new Hono<{ Bindings: Env }>();
    provisionApp.use('*', requestId);
    provisionApp.use('/secure/*', async (c, next) => {
      c.set('db', db as never);
      await next();
    });
    provisionApp.use('/secure/*', auth);
    provisionApp.post('/secure/whoami', (c) => c.json({ user: c.get('user')! }));
    provisionApp.onError((error, c) =>
      error instanceof ApiError ? sendError(c, error) : sendError(c, err.internal()),
    );
    return provisionApp;
  }

  it('first sight provisions a profile uuid and binds RLS to it', async () => {
    const rows = new Map<string, { id: string }>();
    const bound: string[] = [];
    const provisionApp = buildProvisionApp(stubDb(rows, { bound }));
    const token = await sign({ email: 'new@choply.app' }, { subject: 'user_jit' });
    const res = await provisionApp.request('/secure/whoami', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }, makeEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.user.id).not.toBe('user_jit');
    expect(body.user.clerkSub).toBe('user_jit');
    expect(rows.get('user_jit')?.id).toBe(body.user.id);
    expect(bound).toEqual(['app.user_id']);
  });

  it('DB failure stops authentication without exposing a raw-sub identity', async () => {
    const provisionApp = buildProvisionApp(stubDb(new Map(), { failReads: true, failWrites: true, bound: [] }));
    const token = await sign({ email: 'x@choply.app' }, { subject: 'user_down' });
    const res = await provisionApp.request('/secure/whoami', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }, makeEnv());
    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('PROVIDER_ERROR');
  });
});

describe('§1.9 validation flattening', () => {
  const app = buildApp();
  const post = (token: string, body: string) =>
    app.request('/secure/echo', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    }, makeEnv());

  it('malformed JSON → 400 VALIDATION_FAILED', async () => {
    const token = await sign({});
    const res = await post(token, '{not json');
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });

  it('zod failures → flat fields map with dotted paths', async () => {
    const token = await sign({});
    const res = await post(token, JSON.stringify({ email: 'nope', qty: 0, nested: { k: 'x' } }));
    expect(res.status).toBe(400);
    const details = ((await res.json()) as Record<string, any>).error.details.fields;
    expect(details.email).toBeTruthy();
    expect(details.qty).toBeTruthy();
    expect(details['nested.k']).toBeTruthy();
  });

  it('passing body reaches the handler untouched', async () => {
    const token = await sign({});
    const res = await post(token, JSON.stringify({ email: 'a@b.co', qty: 3, nested: { k: 'fine' } }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).body.qty).toBe(3);
  });
});

describe('§5.3 edge rate limiting', () => {
  const app = buildApp();

  it('sets X-RateLimit-* headers and counts tokens', async () => {
    const env = makeEnv();
    const res = await app.request('/ping', {}, env);
    expect(res.status).toBe(200);
    expect(Number(res.headers.get('X-RateLimit-Limit'))).toBe(300);
    expect(Number(res.headers.get('X-RateLimit-Remaining'))).toBe(300);
    const res2 = await app.request('/ping', {}, env);
    expect(Number(res2.headers.get('X-RateLimit-Remaining'))).toBe(299);
  });

  it('exhausted bucket → 429 RATE_LIMITED with Retry-After', async () => {
    const env = makeEnv();
    const kv = env.RATE_LIMIT_KV as unknown as MemKV;
    const now = Math.floor(Date.now() / 1000);
    const slot = Math.floor(now / 60);
    await kv.put(`rl:general:pre:anon:${slot}`, '300', { expiration: (slot + 1) * 60 });
    const res = await app.request('/ping', {}, env);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('RATE_LIMITED');
  });

  it('keys the bucket by client IP pre-auth (chain order §5.1)', async () => {
    const env = makeEnv();
    const kv = env.RATE_LIMIT_KV as unknown as MemKV;
    await app.request('/ping', { headers: { 'CF-Connecting-IP': '203.0.113.7' } }, env);
    const seen = [...(kv as unknown as { m: Map<string, unknown> }).m.keys()].find((k) => k.includes('203.0.113.7'));
    expect(seen).toBeTruthy();
  });
});
