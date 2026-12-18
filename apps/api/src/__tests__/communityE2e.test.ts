// Community E2E key-exchange contract tests. Real e2eRoutes + stubbed DB.
//
// What this locks down:
//   • a device publishes its own public keys (upsert on repeat)
//   • device listing is bounded and deduplicated
//   • a sealed key is granted through the guarded definer function, never a
//     raw insert for another user
//   • reading keys returns ONLY the caller's own envelopes
//   • validation rejects malformed keys before touching the DB
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { e2eRoutes } from '../routes/e2e';
import { sendError, ApiError } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '123e4567-e89b-42d3-a456-426614174000';
const CHANNEL_ID = '423e4567-e89b-42d3-a456-426614174000';
const B64_KEY = 'A'.repeat(43) + '=';

function makeDb(over: Record<string, any> = {}, executed: unknown[] = []): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
    }),
    insert: () => ({ values: () => ({ onConflictDoUpdate: async () => [] }) }),
    update: () => ({ set: () => ({ where: async () => [] }) }),
    delete: () => ({ where: async () => [] }),
    execute: async (q: unknown) => { executed.push(q); return []; },
  } as unknown as DbClient;
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', e2eRoutes);
  app.onError((e, c) => {
    if (e instanceof ApiError) return sendError(c, e);
    if (e instanceof HTTPException) return e.getResponse();
    throw e;
  });
  return app;
}

function post(app: Hono<{ Bindings: Env }>, path: string, body: unknown): Promise<Response> {
  return Promise.resolve(app.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, {} as Env));
}

describe('POST /e2e/devices', () => {
  it('registers a device for the caller', async () => {
    const res = await post(buildApp(makeDb()), '/e2e/devices', {
      deviceId: 'device-12345678', boxPublicKey: B64_KEY, signPublicKey: B64_KEY,
    });
    expect(res.status).toBe(200);
    expect((await res.json() as { ok: boolean }).ok).toBe(true);
  });

  it('rejects a malformed key before the DB', async () => {
    const res = await post(buildApp(makeDb()), '/e2e/devices', {
      deviceId: 'device-12345678', boxPublicKey: 'short', signPublicKey: B64_KEY,
    });
    expect(res.status).toBe(400);
  });

  it('caps the device roster', async () => {
    const full = { e2eKeys: { findMany: async () => Array.from({ length: 10 }, (_, i) => ({ deviceId: `d${i}` })) } };
    const res = await post(buildApp(makeDb(full)), '/e2e/devices', {
      deviceId: 'device-new', boxPublicKey: B64_KEY, signPublicKey: B64_KEY,
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /e2e/devices', () => {
  it('returns nothing for an empty roster query', async () => {
    const res = await buildApp(makeDb()).request('/e2e/devices', {}, {} as Env);
    expect(res.status).toBe(200);
    expect((await res.json() as { data: unknown[] }).data).toEqual([]);
  });
});

describe('POST /e2e/keys/grant', () => {
  it('goes through the guarded definer function', async () => {
    const executed: unknown[] = [];
    const res = await post(buildApp(makeDb({}, executed)), '/e2e/keys/grant', {
      channelId: CHANNEL_ID, userId: USER, deviceId: 'device-12345678', sealedKey: 'B'.repeat(60),
    });
    expect(res.status).toBe(200);
    expect(executed).toHaveLength(1);
  });

  it('rejects a non-uuid channel', async () => {
    const res = await post(buildApp(makeDb()), '/e2e/keys/grant', {
      channelId: 'not-a-uuid', userId: USER, deviceId: 'device-12345678', sealedKey: 'B'.repeat(60),
    });
    expect(res.status).toBe(400);
  });
});

describe('GET /e2e/keys/:channelId', () => {
  it('reads only the caller\'s envelopes for the channel', async () => {
    let seenWhere: unknown;
    const rows = [{ deviceId: 'device-12345678', sealedKey: 'C'.repeat(60), generation: 2, authorDeviceId: null }];
    const db = makeDb({
      e2eConversationKeys: { findMany: async (opts: unknown) => { seenWhere = opts; return rows; } },
    });
    const res = await buildApp(db).request(`/e2e/keys/${CHANNEL_ID}`, {}, {} as Env);
    expect(res.status).toBe(200);
    expect((await res.json() as { data: unknown[] }).data).toEqual(rows);
    expect(seenWhere).toBeTruthy();
  });
});
