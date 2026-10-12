// B6.1 — Cook-together chat endpoint tests (canonical router: sharingRoutes).
// Mirrors the sharing.ts route shape: list + post messages for an
// authenticated participant. Stubs the DB to verify validation and auth
// boundaries (we don't exercise the SQL join here — that's an integration
// test that needs a live Postgres).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { sharingRoutes } from '../routes/sharing';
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

interface FakeSessionRow {
  id: string;
  hostUserId: string;
  recipeId: string;
  partnerSessionId: null;
  shareLinkId: null;
  state: string;
  joinCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const SESSION_ID = '11111111-1111-1111-1111-111111111111';

function makeDb(opts: { hostUserId?: string; withParticipant?: { userId: string } } = {}): DbClient {
  const hostId = opts.hostUserId ?? 'host-user';
  const session: FakeSessionRow = {
    id: SESSION_ID,
    hostUserId: hostId,
    recipeId: 'r1',
    partnerSessionId: null,
    shareLinkId: null,
    state: 'lobby',
    joinCode: 'ABC123',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  return {
    query: {
      cookTogetherSessions: {
        findFirst: async () => session,
      },
      cookTogetherParticipants: {
        findFirst: async () => (opts.withParticipant ? { userId: opts.withParticipant.userId } : undefined),
      },
      cookTogetherMessages: {
        findMany: async () => [
          { id: 'm1', sessionId: SESSION_ID, senderId: hostId, senderName: 'Host', body: 'hi everyone', kind: 'text', createdAt: new Date() },
        ],
        // Not used in these tests but required by the type.
         
      } as any,
      profiles: {
        findFirst: async () => ({ id: hostId, displayName: 'Host' }),
      },
    },
  } as unknown as DbClient;
}

function buildApp(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: 'guest-user', role: 'authenticated', email: 'g@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', sharingRoutes);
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

describe('GET /cook-together/:id/messages', () => {
  it('returns 200 for the host with messages', async () => {
    const app = buildApp(makeDb({ hostUserId: 'guest-user' }));
    const res = await app.request(`/cook-together/${SESSION_ID}/messages`, {}, ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string }> };
    expect(body.data).toHaveLength(1);
  });

  it('returns 403 for a non-participant', async () => {
    const app = buildApp(makeDb({ hostUserId: 'someone-else' }));
    const res = await app.request(`/cook-together/${SESSION_ID}/messages`, {}, ENV);
    expect(res.status).toBe(403);
  });

  it('returns 404 for a missing session', async () => {
    const db = makeDb();
     
    (db.query.cookTogetherSessions.findFirst as any) = async () => null;
    const app = buildApp(db);
    const res = await app.request(`/cook-together/${SESSION_ID}/messages`, {}, ENV);
    expect(res.status).toBe(404);
  });

  it('returns 200 for an accepted participant', async () => {
    const app = buildApp(makeDb({ hostUserId: 'someone-else', withParticipant: { userId: 'guest-user' } }));
    const res = await app.request(`/cook-together/${SESSION_ID}/messages`, {}, ENV);
    expect(res.status).toBe(200);
  });
});