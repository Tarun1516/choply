// Inbox/devices + me profile/autobuy/keys contract tests (API spec
// §2.1, §2.11). Real inboxRoutes/meRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { inboxRoutes } from '../routes/inbox';
import { meRoutes } from '../routes/me';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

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

function buildApp(db: DbClient | null, routes: 'inbox' | 'me') {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  if (routes === 'inbox') app.route('/inbox', inboxRoutes);
  else app.route('/me', meRoutes);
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

describe('inbox', () => {
  it('lists items with 200 and filters unread', async () => {
    const item = { id: 'i1', userId: USER, type: 'ws_invite_accepted', payload: {}, readAt: null, createdAt: new Date() };
    const app = buildApp(makeDb({ inboxItems: q(null, [item]) }), 'inbox');
    const res = await app.request('/inbox', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
    const unread = await app.request('/inbox?unread=true', {}, baseEnv());
    expect(unread.status).toBe(200);
  });

  it('marks read and read-all with 204', async () => {
    const app = buildApp(makeDb(), 'inbox');
    const one = await app.request('/inbox/i1/read', { method: 'POST' }, baseEnv());
    expect(one.status).toBe(204);
    const all = await app.request('/inbox/read-all', { method: 'POST' }, baseEnv());
    expect(all.status).toBe(204);
  });

  it('merges both notification feeds, dropping the mirrored community inbox row', async () => {
    // The community definer writes a notifications row AND an inbox row for
    // the same mention; the center must show it once, from the richer row.
    const inboxRows = [
      { id: 'a1', userId: USER, type: 'import_done', payload: { recipeTitle: 'Paneer' }, readAt: null, createdAt: new Date('2026-01-02T00:00:00Z') },
      { id: 'a2', userId: USER, type: 'community_mention', payload: { channelId: 'c1', postId: 'p1' }, readAt: null, createdAt: new Date('2026-01-03T00:00:00Z') },
    ];
    const communityRows = [
      { id: 'n1', userId: USER, kind: 'mention', channelId: 'c1', postId: 'p1', actorId: 'u2', readAt: null, createdAt: new Date('2026-01-03T00:00:00Z') },
    ];
    const db = makeDb({
      inboxItems: q(null, inboxRows),
      notifications: q(null, communityRows),
      channels: q(null, [{ id: 'c1', name: 'Kitchen', kind: 'channel' }]),
      profiles: q(null, [{ id: 'u2', displayName: 'Ravi' }]),
    });
    // The merge reads the tables through select(); this stub answers each.
    (db as any).select = () => ({
      from: (table: any) => ({
        where: async () => (table === s.channels
          ? [{ id: 'c1', name: 'Kitchen', kind: 'channel' }]
          : []),
      }),
    });
    // The actor's name comes from public_cook; the message list is its own query.
    (db as any).execute = async (query: unknown) => (JSON.stringify(query).includes('select id, username, display_name')
      ? [{ id: 'u2', username: 'ravi', display_name: 'Ravi', avatar_url: null }]
      : [{ channel_id: 'c1', name: 'Kitchen', kind: 'channel', unread: 2, post_id: 'p1', author_id: 'u2', author_name: 'Ravi', ciphertext: 'QUJD', created_at: '2026-01-03T00:00:00Z' }]);
    const app = buildApp(db, 'inbox');
    const res = await app.request('/inbox/notifications', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<Record<string, any>>; unread: number };
    expect(body.data).toHaveLength(2);
    expect(body.data.map((r) => r.source).sort()).toEqual(['community', 'inbox']);
    const mention = body.data.find((r) => r.source === 'community')!;
    expect(mention.title).toBe('Ravi mentioned you');
    expect(mention.body).toBe('in #Kitchen');
    expect(mention.channelId).toBe('c1');
    // Two unread events and one conversation with unread messages.
    expect(body.unread).toBe(3);
    const messages = (body as unknown as { messages: Array<Record<string, any>> }).messages;
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ channelId: 'c1', unread: 2, last: { senderName: 'Ravi', ciphertext: 'QUJD' } });
  });

  it('counts unread across both feeds and marks a row from either read', async () => {
    const db = makeDb();
    (db as any).select = () => ({ from: () => ({ where: async () => [{ n: 3 }] }) });
    const app = buildApp(db, 'inbox');
    const count = await app.request('/inbox/notifications/unread-count', {}, baseEnv());
    expect(count.status).toBe(200);
    // 3 + 3 events; the stub database reports no conversations.
    expect(((await count.json()) as Record<string, any>).unread).toBe(6);
    const one = await app.request('/inbox/notifications/n1/read', { method: 'POST' }, baseEnv());
    expect(one.status).toBe(200);
    const all = await app.request('/inbox/notifications/read-all', { method: 'POST' }, baseEnv());
    expect(all.status).toBe(200);
  });

  it('clears read notifications by default and everything on request', async () => {
    const app = buildApp(makeDb(), 'inbox');
    const read = await app.request('/inbox/notifications', { method: 'DELETE' }, baseEnv());
    expect(read.status).toBe(200);
    expect(((await read.json()) as Record<string, any>).cleared).toBe('read');
    const all = await app.request('/inbox/notifications?section=all', { method: 'DELETE' }, baseEnv());
    expect(((await all.json()) as Record<string, any>).cleared).toBe('all');
  });
});

describe('devices', () => {
  it('requires expoPushToken with 400', async () => {
    const app = buildApp(makeDb(), 'inbox');
    const res = await app.request('/inbox/devices', json({ platform: 'ios' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('registers with 201, dedupes with 200, deletes with 204', async () => {
    const fresh = buildApp(makeDb({ devices: q(null) }, { insert: [{ id: 'd1' }] }), 'inbox');
    const created = await fresh.request('/inbox/devices', json({ expoPushToken: 'ExponentPushToken[abc]' }), baseEnv());
    expect(created.status).toBe(201);
    expect(((await created.json()) as Record<string, any>).deviceId).toBe('d1');
    const existing = buildApp(makeDb({ devices: q({ id: 'd1' }) }), 'inbox');
    const dup = await existing.request('/inbox/devices', json({ expoPushToken: 'ExponentPushToken[abc]' }), baseEnv());
    expect(dup.status).toBe(200);
    const gone = await existing.request('/inbox/devices/d1', { method: 'DELETE' }, baseEnv());
    expect(gone.status).toBe(204);
  });
});

describe('me profile + settings', () => {
  const profile = { id: USER, email: 'u1@x', displayName: 'Cook', avatarUrl: null, createdAt: new Date() };

  it('reads the profile with 200 and 404s when missing', async () => {
    const app = buildApp(
      makeDb({ profiles: q(profile), subscriptions: q(null), userSettings: q(null), workspaceMembers: q(null, []), workspaces: q(null) }),
      'me',
    );
    const res = await app.request('/me', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).plan).toBe('free');
    const missing = buildApp(makeDb({ profiles: q(null) }), 'me');
    const nf = await missing.request('/me', {}, baseEnv());
    expect(nf.status).toBe(404);
  });

  it('patch validates avatar URLs with 400 and updates with 200', async () => {
    const app = buildApp(makeDb({ profiles: q(profile) }), 'me');
    const bad = await app.request(
      '/me',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatarUrl: 'not-a-url' }) },
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const res = await app.request(
      '/me',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Chef' }) },
      baseEnv(),
    );
    expect(res.status).toBe(200);
  });

  it('settings validate units and persist with 200', async () => {
    const app = buildApp(makeDb({ userSettings: q({ userId: USER }) }), 'me');
    const bad = await app.request(
      '/me/settings',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ units: 'furlongs' }) },
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const res = await app.request(
      '/me/settings',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ units: 'metric' }) },
      baseEnv(),
    );
    expect(res.status).toBe(200);
  });

  it('delete requires the account name, then erases the account (204)', async () => {
    const db = makeDb({ profiles: q({ ...profile, displayName: 'Asha Rao' }) });
    const calls: unknown[] = [];
    (db as any).execute = async (query: unknown) => { calls.push(query); return [{ keys: [] }]; };
    const app = buildApp(db, 'me');
    const bad = await app.request('/me', { ...json({ confirm: 'asha rao' }), method: 'DELETE' }, baseEnv());
    expect(bad.status).toBe(400);
    expect(calls).toHaveLength(0);
    const ok = await app.request('/me', { ...json({ confirm: ' Asha Rao ' }), method: 'DELETE' }, baseEnv());
    expect(ok.status).toBe(204);
    expect(calls).toHaveLength(1);
  });

  it('delete is refused while an owned workspace still has members (409)', async () => {
    const db = makeDb({ profiles: q({ ...profile, displayName: 'Asha' }) });
    (db as any).execute = async () => { throw Object.assign(new Error('owned workspace still has members'), { code: 'P0001' }); };
    const res = await buildApp(db, 'me').request('/me', { ...json({ confirm: 'Asha' }), method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(409);
  });

  it('export downloads the data document with 200', async () => {
    const app = buildApp(
      makeDb({ profiles: q(profile), userSettings: q(null), recipes: q(null, []), pantryItems: q(null, []), calendarEntries: q(null, []), memories: q(null, []), partnerSessions: q(null, []), aiChats: q(null, []) }),
      'me',
    );
    const res = await app.request('/me/export', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Disposition')).toContain('attachment');
  });
});

describe('me autobuy', () => {
  it('reads defaults with 200', async () => {
    const app = buildApp(makeDb({ autobuySettings: q(null) }), 'me');
    const res = await app.request('/me/autobuy', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.enabled).toBe(false);
    expect(body.requireConfirmation).toBe(true);
  });

  it('free/pro cannot enable autobuy (402)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null) }), 'me');
    const res = await app.request(
      '/me/autobuy',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) },
      baseEnv(),
    );
    expect(res.status).toBe(402);
  });

  it('rejects caps over the UPI Autopay max with 400', async () => {
    const app = buildApp(makeDb({ subscriptions: q({ planTier: 'ai_pro_plus', status: 'active' }) }), 'me');
    const res = await app.request(
      '/me/autobuy',
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ perTransactionCapInr: 20000 }) },
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });

  it('mandates are entitlement-gated (402 for free)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null) }), 'me');
    const res = await app.request('/me/autobuy/mandate', { method: 'POST' }, baseEnv());
    expect(res.status).toBe(402);
  });
});

describe('me vault keys', () => {
  it('reads key presence with 200', async () => {
    const app = buildApp(makeDb({ userPublicKeys: q({ userId: USER, boxPubkey: 'ab'.repeat(32) }), userKeyBackups: q(null) }), 'me');
    const res = await app.request('/me/keys', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body).toMatchObject({ hasPublicKey: true, hasBackup: false });
  });

  it('publish rejects non-hex keys with 400 and stores with 201', async () => {
    const app = buildApp(makeDb(), 'me');
    const bad = await app.request(
      '/me/keys',
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ boxPubkey: 'zzz' }) },
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const res = await app.request(
      '/me/keys',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boxPubkey: 'ab'.repeat(32), salt: 'c2FsdA==', wrappedUmk: 'dW1r', wrappedIdentityPrivkey: 'aWRlbnRpdHk=' }),
      },
      baseEnv(),
    );
    expect(res.status).toBe(201);
  });

  it('recovery-check 404s without backup, 403s on mismatch, verifies with 200', async () => {
    const none = buildApp(makeDb({ userKeyBackups: q(null) }), 'me');
    const nf = await none.request('/me/keys/recovery-check', json({ proof: 'x' }), baseEnv());
    expect(nf.status).toBe(404);
    const backup = { userId: USER, verifyTag: 'correct-tag', salt: 'c2FsdA==', wrappedUmk: 'dW1r', wrappedIdentityPrivkey: 'aWRlbnRpdHk=', version: 1 };
    const app = buildApp(makeDb({ userKeyBackups: q(backup) }), 'me');
    const wrong = await app.request('/me/keys/recovery-check', json({ proof: 'wrong-tag!' }), baseEnv());
    expect(wrong.status).toBe(403);
    const ok = await app.request('/me/keys/recovery-check', json({ proof: 'correct-tag' }), baseEnv());
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as Record<string, any>).verified).toBe(true);
  });

  it('sso requires org + provider with 400 and redirects with 200', async () => {
    const app = buildApp(makeDb(), 'me');
    const bad = await app.request('/me/sso', json({}), baseEnv());
    expect(bad.status).toBe(400);
    const res = await app.request('/me/sso', json({ organizationId: 'o1', providerId: 'p1' }), baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).redirectTo).toContain('/auth/sso/callback');
  });
});
