// Community contract tests — channels, feeds, posts, comments, likes,
// follows, blocks, cook-alongs, moderation queue (F12). Real
// communityRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { communityRoutes } from '../routes/community';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const OTHER = 'user-2';
const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const POST_ID = '223e4567-e89b-42d3-a456-426614174000';
const RECIPE_ID = '323e4567-e89b-42d3-a456-426614174000';
const CREATOR_ID = '423e4567-e89b-42d3-a456-426614174000';
const REPORT_ID = '523e4567-e89b-42d3-a456-426614174000';
const MOD_KEY = 'test-moderation-key';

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
  (p as Record<string, unknown>).onConflictDoNothing = () => p;
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

 
function makeDb(
  over: Record<string, any> = {},
  rows: { insert?: any[]; update?: any[]; execute?: any[] } = {},
): DbClient {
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
    execute: async () => rows.execute ?? [],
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
  app.route('/channels', communityRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv(moderation = false) {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
    ...(moderation ? { MODERATION_API_KEY: MOD_KEY } : {}),
  } as unknown as Env;
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

const modHeaders = { 'X-Moderation-Key': MOD_KEY };

describe('channels', () => {
  it('rejects nameless channels with 400 and creates with 201', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request('/channels/channels', json({ name: '', visibility: 'public' }), baseEnv());
    expect(bad.status).toBe(400);
    const ok = buildApp(
      makeDb({}, { insert: [{ id: CHANNEL_ID, name: 'Dal lovers', description: null, coverUrl: null, visibility: 'public' }] }),
    );
    const res = await ok.request(
      '/channels/channels',
      json({ name: 'Dal lovers', visibility: 'public' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe(CHANNEL_ID);
  });

  it('joins public channels with 200 and queues private joins with 202', async () => {
    const pub = buildApp(
      makeDb({
        channels: q({ id: CHANNEL_ID, visibility: 'public', deletedAt: null }),
        channelMembers: q(null, []),
      }),
    );
    const joined = await pub.request(`/channels/channels/${CHANNEL_ID}/join`, { method: 'POST' }, baseEnv());
    expect(joined.status).toBe(200);
    const priv = buildApp(
      makeDb({
        channels: q({ id: CHANNEL_ID, visibility: 'private', deletedAt: null, name: 'Secret' }),
        channelMembers: q(null, []),
      }),
    );
    const pending = await priv.request(`/channels/channels/${CHANNEL_ID}/join`, { method: 'POST' }, baseEnv());
    expect(pending.status).toBe(202);
    expect(((await pending.json()) as Record<string, any>).status).toBe('pending');
  });

  it('join 404s missing channels', async () => {
    const app = buildApp(makeDb({ channels: q(null) }));
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/join`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(404);
  });

  it('join-request review requires a moderator (403 for members)', async () => {
    const member = buildApp(makeDb({ channelMembers: q({ role: 'member' }) }));
    const denied = await member.request(`/channels/channels/${CHANNEL_ID}/requests`, {}, baseEnv());
    expect(denied.status).toBe(403);
    const mod = buildApp(makeDb({ channelMembers: q({ role: 'owner' }), profiles: q(null, []) }));
    const res = await mod.request(`/channels/channels/${CHANNEL_ID}/requests`, {}, baseEnv());
    expect(res.status).toBe(200);
  });

  it('approve requires a moderator and resolves with 200', async () => {
    const member = buildApp(makeDb({ channelMembers: q({ role: 'member' }) }));
    const denied = await member.request(`/channels/channels/${CHANNEL_ID}/requests/${OTHER}/approve`, { method: 'POST' }, baseEnv());
    expect(denied.status).toBe(403);
    const mod = buildApp(makeDb({ channelMembers: q({ role: 'moderator' }) }));
    const res = await mod.request(`/channels/channels/${CHANNEL_ID}/requests/${OTHER}/approve`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
  });
});

describe('posts / comments / likes', () => {
  it('rejects bad post kinds with 400', async () => {
    const app = buildApp(makeDb());
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/posts`, json({ kind: 'essay' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('creates text posts unflagged with 201', async () => {
    const app = buildApp(makeDb({}, { insert: [{ id: POST_ID }] }));
    const res = await app.request(
      `/channels/channels/${CHANNEL_ID}/posts`,
      json({ kind: 'tip', text: 'Temper dal with ghee and cumin' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.id).toBe(POST_ID);
    expect(body.flagged).toBe(false);
  });

  it('auto-flags unsafe posts into the moderation queue', async () => {
    const app = buildApp(makeDb({}, { insert: [{ id: POST_ID }] }));
    const res = await app.request(
      `/channels/channels/${CHANNEL_ID}/posts`,
      json({ kind: 'tip', text: 'xxx casino viagra spam post' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).flagged).toBe(true);
  });

  it('refuses vault-encrypted recipes in posts (403)', async () => {
    const app = buildApp(makeDb({ recipes: q({ id: RECIPE_ID, vaultEncrypted: true }) }));
    const res = await app.request(
      `/channels/channels/${CHANNEL_ID}/posts`,
      json({ kind: 'recipe', recipeId: RECIPE_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(403);
  });

  it('comments require text (400) and post with 201', async () => {
    const app = buildApp(makeDb({}, { insert: [{ id: 'c1' }] }));
    const bad = await app.request(`/channels/posts/${POST_ID}/comments`, json({}), baseEnv());
    expect(bad.status).toBe(400);
    const res = await app.request(`/channels/posts/${POST_ID}/comments`, json({ text: 'Tried it — lovely!' }), baseEnv());
    expect(res.status).toBe(201);
  });

  it('comment delete enforces authorship (403 for others, 204 for author)', async () => {
    const other = buildApp(makeDb({ comments: q({ id: 'c1', authorId: OTHER }) }));
    const denied = await other.request('/channels/comments/c1', { method: 'DELETE' }, baseEnv());
    expect(denied.status).toBe(403);
    const mine = buildApp(makeDb({ comments: q({ id: 'c1', authorId: USER }) }));
    const res = await mine.request('/channels/comments/c1', { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
  });

  it('likes are idempotent with 200', async () => {
    const app = buildApp(makeDb({ likes: q(null, [{ userId: USER }]) }));
    const res = await app.request(`/channels/posts/${POST_ID}/like`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).likeCount).toBe(1);
    const unlike = await app.request(`/channels/posts/${POST_ID}/like`, { method: 'DELETE' }, baseEnv());
    expect(unlike.status).toBe(200);
  });

  it('pin requires a moderator (403) and toggles with 200', async () => {
    const member = buildApp(
      makeDb({ posts: q({ id: POST_ID, channelId: CHANNEL_ID, pinned: false }), channelMembers: q({ role: 'member' }) }),
    );
    const denied = await member.request(`/channels/posts/${POST_ID}/pin`, { method: 'POST' }, baseEnv());
    expect(denied.status).toBe(403);
    const mod = buildApp(
      makeDb({ posts: q({ id: POST_ID, channelId: CHANNEL_ID, pinned: false }), channelMembers: q({ role: 'owner' }) }),
    );
    const res = await mod.request(`/channels/posts/${POST_ID}/pin`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).pinned).toBe(true);
  });
});

describe('reports / follows / blocks / feeds', () => {
  it('reports reject bad reasons with 400 and file with 201', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request(
      '/channels/reports',
      json({ targetType: 'post', targetId: POST_ID, reason: 'rude' }),
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    // The write goes through public.submit_report() (SECURITY DEFINER), so the
    // double returns a row array from execute() rather than an insert result.
    const ok = buildApp(makeDb({}, { execute: [{ report_id: REPORT_ID }] }));
    const res = await ok.request(
      '/channels/reports',
      json({ targetType: 'post', targetId: POST_ID, reason: 'spam' }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).reportId).toBe(REPORT_ID);
  });

  it('follow rejects self-follow and mismatched ids with 400, follows with 201', async () => {
    const app = buildApp(makeDb());
    const self = await app.request(`/channels/creators/${USER}/follow`, json({ userId: USER }), baseEnv());
    expect(self.status).toBe(400);
    const mismatch = await app.request(`/channels/creators/${CREATOR_ID}/follow`, json({ userId: OTHER }), baseEnv());
    expect(mismatch.status).toBe(400);
    const ok = buildApp(makeDb({ follows: q(null, [{ followerId: USER }]) }));
    const res = await ok.request(`/channels/creators/${CREATOR_ID}/follow`, json({ userId: CREATOR_ID }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).following).toBe(true);
  });

  it('block rejects self-block and toggles with 200', async () => {
    const app = buildApp(makeDb());
    const self = await app.request(`/channels/users/${USER}/block`, { method: 'POST' }, baseEnv());
    expect(self.status).toBe(400);
    const blocked = await app.request(`/channels/users/${OTHER}/block`, { method: 'POST' }, baseEnv());
    expect(blocked.status).toBe(200);
    const unblocked = await app.request(`/channels/users/${OTHER}/block`, { method: 'DELETE' }, baseEnv());
    expect(unblocked.status).toBe(200);
    const list = await app.request('/channels/blocks', {}, baseEnv());
    expect(list.status).toBe(200);
  });

  it('global feed lists public posts with 200', async () => {
    const post = { id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, kind: 'tip', recipeId: null, body: 'hello', mediaUrls: [], pinned: false, createdAt: new Date() };
    const app = buildApp(
      makeDb({
        userBlocks: q(null, []),
        posts: q(null, [post]),
        channels: q({ id: CHANNEL_ID }),
        profiles: q({ displayName: 'Cook', avatarUrl: null }),
        likes: q(null, []),
        comments: q(null, []),
        recipes: q(null, []),
      }),
    );
    const res = await app.request('/channels/global-feed', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
  });
});

describe('cook-alongs + moderation queue', () => {
  it('cook-along requires a recipe post (400) and schedules with 201', async () => {
    const tip = buildApp(makeDb({ posts: q({ id: POST_ID, authorId: USER, kind: 'tip', recipeId: null, deletedAt: null }) }));
    const bad = await tip.request(`/channels/posts/${POST_ID}/cook-along`, json({ recipeId: RECIPE_ID }), baseEnv());
    expect(bad.status).toBe(400);
    const ok = buildApp(
      makeDb(
        {
          posts: q({ id: POST_ID, authorId: USER, kind: 'recipe', recipeId: RECIPE_ID, deletedAt: null }),
          recipes: q({ vaultEncrypted: false, flaggedContent: false }),
        },
        { insert: [{ id: 'ev-1', interactiveCap: 8, scheduledFor: null }] },
      ),
    );
    const res = await ok.request(`/channels/posts/${POST_ID}/cook-along`, json({ recipeId: RECIPE_ID }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).eventId).toBe('ev-1');
  });

  it('moderation queue requires the key (401) and lists with 200', async () => {
    const app = buildApp(makeDb());
    const denied = await app.request('/channels/moderation/reports', {}, baseEnv(false));
    expect(denied.status).toBe(401);
    const listed = buildApp(makeDb({ reports: q(null, [{ id: REPORT_ID, state: 'open' }]) }));
    const res = await listed.request('/channels/moderation/reports', { headers: modHeaders }, baseEnv(true));
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('resolve dismisses with 200 and 404s missing reports', async () => {
    const missing = buildApp(makeDb({ reports: q(null) }));
    const nf = await missing.request(
      `/channels/moderation/reports/${REPORT_ID}/resolve`,
      { method: 'POST', headers: { ...modHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss' }) },
      baseEnv(true),
    );
    expect(nf.status).toBe(404);
    const app = buildApp(
      makeDb({ reports: q({ id: REPORT_ID, state: 'open', targetType: 'post', targetId: POST_ID, reason: 'spam' }) }),
    );
    const res = await app.request(
      `/channels/moderation/reports/${REPORT_ID}/resolve`,
      { method: 'POST', headers: { ...modHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'dismiss' }) },
      baseEnv(true),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).state).toBe('dismissed');
  });
});

describe('creator directory + profile (FR-12.5)', () => {
  it('GET /creators ranks by aggregate cooked-count and surfaces derived badge + follow state', async () => {
    const app = buildApp(
      makeDb({
        userBlocks: q(null, []),
        follows: q({ followeeId: CREATOR_ID }, [{ followeeId: CREATOR_ID }]), // caller follows CREATOR
        recipes: q(null, [{ createdBy: CREATOR_ID, cookedCount: 120 }]),
        profiles: q({ displayName: 'Chef', avatarUrl: null }),
      }),
    );
    const res = await app.request('/channels/creators', {}, baseEnv());
    expect(res.status).toBe(200);
    const data = ((await res.json()) as Record<string, any>).data;
    expect(data).toHaveLength(1);
    expect(data[0].isFollowing).toBe(true);
    expect(data[0].badges.map((b: { id: string }) => b.id)).toContain('prolific');
  });

  it('GET /creators excludes blocked authors', async () => {
    const app = buildApp(
      makeDb({
        userBlocks: q(null, [{ blockedId: CREATOR_ID }]),
        recipes: q(null, [{ createdBy: CREATOR_ID, cookedCount: 900 }]),
        profiles: q({ displayName: 'Blocked', avatarUrl: null }),
      }),
    );
    const res = await app.request('/channels/creators', {}, baseEnv());
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(0);
  });

  it('GET /creators/:id returns counts, badges, and the caller follow flag', async () => {
    const app = buildApp(
      makeDb({
        profiles: q({ displayName: 'Chef', avatarUrl: null, bio: 'hi' }),
        recipes: q(null, [{ cookedCount: 600 }]),
        channels: q(null, [{ id: CHANNEL_ID, name: 'Baking' }]),
        follows: q({ followerId: USER }, [{ followerId: 'a' }, { followerId: 'b' }]),
      }),
    );
    const res = await app.request(`/channels/creators/${CREATOR_ID}`, {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.cookedCountBadge).toBe(600);
    expect(body.badges[0].id).toBe('master_chef');
    expect(body.followers).toBe(2);
    expect(body.isFollowing).toBe(true);
    expect(body.isSelf).toBe(false);
  });

  it('GET /creators/:id 404s an unknown creator', async () => {
    const app = buildApp(makeDb({ profiles: q(null) }));
    const res = await app.request(`/channels/creators/${CREATOR_ID}`, {}, baseEnv());
    expect(res.status).toBe(404);
  });
});

describe('phase 1: edits, deletion, reactions, threads', () => {
  const patch = (body: unknown) =>
    ({ method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;
  const ENVELOPE = { ciphertext: 'A'.repeat(64), encryptionMeta: '{"alg":"aes-256-gcm","v":1}' };

  it('lets the author edit and bumps the edit count', async () => {
    const app = buildApp(makeDb({
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: USER, editCount: 2, deletedAt: null }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/channels/posts/${POST_ID}`, patch(ENVELOPE), baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).editCount).toBe(3);
  });

  it('refuses an edit by someone else (403)', async () => {
    const app = buildApp(makeDb({
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, editCount: 0, deletedAt: null }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/channels/posts/${POST_ID}`, patch(ENVELOPE), baseEnv());
    expect(res.status).toBe(403);
  });

  it('rejects an edit without ciphertext (400)', async () => {
    const app = buildApp(makeDb());
    const res = await app.request(`/channels/posts/${POST_ID}`, patch({}), baseEnv());
    expect(res.status).toBe(400);
  });

  it('deletes for the author and for a moderator, but not a plain member', async () => {
    const asAuthor = buildApp(makeDb({ posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: USER, deletedAt: null }), channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }), channelMembers: q({ role: 'member' }) }));
    expect((await asAuthor.request(`/channels/posts/${POST_ID}`, { method: 'DELETE' }, baseEnv())).status).toBe(204);

    const asMod = buildApp(makeDb({ posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, deletedAt: null }), channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }), channelMembers: q({ role: 'moderator' }) }));
    expect((await asMod.request(`/channels/posts/${POST_ID}`, { method: 'DELETE' }, baseEnv())).status).toBe(204);

    const asMember = buildApp(makeDb({ posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, deletedAt: null }), channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }), channelMembers: q({ role: 'member' }) }));
    expect((await asMember.request(`/channels/posts/${POST_ID}`, { method: 'DELETE' }, baseEnv())).status).toBe(403);
  });

  it('reacts idempotently and removes the reaction', async () => {
    const db = makeDb({
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, deletedAt: null }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
      messageReactions: q(null, [{ userId: USER }, { userId: OTHER }]),
    });
    const app = buildApp(db);
    const res = await app.request(`/channels/posts/${POST_ID}/reactions`, json({ emojiTag: 'a1b2c3d4e5f60708', emojiCiphertext: 'B'.repeat(40) }), baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).count).toBe(2);

    const removed = await app.request(`/channels/posts/${POST_ID}/reactions/a1b2c3d4e5f60708`, { method: 'DELETE' }, baseEnv());
    expect(removed.status).toBe(200);
  });

  it('rejects a non-hex reaction tag (400)', async () => {
    const app = buildApp(makeDb());
    const res = await app.request(`/channels/posts/${POST_ID}/reactions`, json({ emojiTag: 'not-hex!', emojiCiphertext: 'B'.repeat(40) }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('refuses a thread reply whose parent is in another channel (400)', async () => {
    const app = buildApp(makeDb({
      posts: q({ id: POST_ID, channelId: 'other-channel', deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(
      `/channels/channels/${CHANNEL_ID}/posts`,
      json({ kind: 'text', ciphertext: ENVELOPE.ciphertext, parentId: POST_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });
});

describe('phase 2: read state, typing, attachments', () => {
  it('marks a channel read and returns the timestamp', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null }),
    }));
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/read`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).ok).toBe(true);
  });

  it('404s read state for a channel I cannot see', async () => {
    const app = buildApp(makeDb({ channels: q(null) }));
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/read`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(404);
  });

  it('typing is accepted for a member and lists other typers', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null }),
    }));
    const post = await app.request(`/channels/channels/${CHANNEL_ID}/typing`, { method: 'POST' }, baseEnv());
    expect(post.status).toBe(200);
    const get = await app.request(`/channels/channels/${CHANNEL_ID}/typing`, {}, baseEnv());
    expect(get.status).toBe(200);
    expect(Array.isArray(((await get.json()) as Record<string, any>).data)).toBe(true);
  });

  it('refuses attaching to someone else\'s message (403)', async () => {
    const app = buildApp(makeDb({
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: OTHER, deletedAt: null }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
    }));
    const res = await app.request(`/channels/posts/${POST_ID}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
      body: '--x\r\nContent-Disposition: form-data; name="media"; filename="a.bin"\r\n\r\nbytes\r\n--x--\r\n',
    }, baseEnv());
    expect(res.status).toBe(403);
  });

  it('404s an attachment on a post that does not exist', async () => {
    const app = buildApp(makeDb({ posts: q(null) }));
    const res = await app.request(`/channels/posts/${POST_ID}/attachments`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x' },
      body: '--x\r\nContent-Disposition: form-data; name="media"; filename="a.bin"\r\n\r\nbytes\r\n--x--\r\n',
    }, baseEnv());
    expect(res.status).toBe(404);
  });
});

describe('phase 3: votes, saved, mutes, notifications', () => {
  const visible = {
    posts: q({ id: POST_ID, channelId: CHANNEL_ID, authorId: USER, deletedAt: null }),
    channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null }),
  };

  it('votes toggle and the score is summed', async () => {
    const app = buildApp(makeDb({ ...visible, postVotes: q(null, [{ value: 1 }, { value: 1 }]) }));
    const up = await app.request(`/channels/posts/${POST_ID}/vote`, json({ value: 1 }), baseEnv());
    expect(up.status).toBe(200);
    expect(((await up.json()) as Record<string, any>).score).toBe(2);
    const bad = await app.request(`/channels/posts/${POST_ID}/vote`, json({ value: 5 }), baseEnv());
    expect(bad.status).toBe(400);
  });

  it('404s a vote on a post I cannot see', async () => {
    const app = buildApp(makeDb({ posts: q(null) }));
    const res = await app.request(`/channels/posts/${POST_ID}/vote`, json({ value: 1 }), baseEnv());
    expect(res.status).toBe(404);
  });

  it('saves and unsaves a visible message', async () => {
    const app = buildApp(makeDb(visible));
    const save = await app.request(`/channels/posts/${POST_ID}/save`, { method: 'POST' }, baseEnv());
    expect(save.status).toBe(200);
    expect(((await save.json()) as Record<string, any>).saved).toBe(true);
    const unsave = await app.request(`/channels/posts/${POST_ID}/save`, { method: 'DELETE' }, baseEnv());
    expect(((await unsave.json()) as Record<string, any>).saved).toBe(false);
  });

  it('lists saved messages', async () => {
    const app = buildApp(makeDb({
      savedPosts: q(null, [{ postId: POST_ID, createdAt: new Date() }]),
      ...visible,
    }));
    const res = await app.request('/channels/me/saved', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data.length).toBe(1);
  });

  it('mutes and unmutes a channel', async () => {
    const app = buildApp(makeDb(visible));
    const mute = await app.request(`/channels/channels/${CHANNEL_ID}/mute`, json({ until: null }), baseEnv());
    expect(mute.status).toBe(200);
    expect(((await mute.json()) as Record<string, any>).muted).toBe(true);
    const unmute = await app.request(`/channels/channels/${CHANNEL_ID}/mute`, { method: 'DELETE' }, baseEnv());
    expect(((await unmute.json()) as Record<string, any>).muted).toBe(false);
  });

  it('lists notifications with an unread count', async () => {
    const app = buildApp(makeDb({
      notifications: q(null, [
        { id: 'n1', userId: USER, readAt: null },
        { id: 'n2', userId: USER, readAt: new Date() },
      ]),
    }));
    const res = await app.request('/channels/notifications', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).unread).toBe(1);
  });

  it('marks one notification read only for its owner', async () => {
    const mine = buildApp(makeDb({ notifications: q({ id: 'n1', userId: USER, readAt: null }) }));
    expect((await mine.request('/channels/notifications/n1/read', { method: 'POST' }, baseEnv())).status).toBe(200);
    const other = buildApp(makeDb({ notifications: q({ id: 'n1', userId: OTHER, readAt: null }) }));
    expect((await other.request('/channels/notifications/n1/read', { method: 'POST' }, baseEnv())).status).toBe(404);
  });

  it('karma is the net of votes on my posts', async () => {
    const app = buildApp(makeDb({
      posts: q(null, [{ id: POST_ID }]),
      postVotes: q(null, [{ value: 1 }, { value: 1 }, { value: -1 }]),
    }));
    const res = await app.request('/channels/me/karma', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).karma).toBe(1);
  });
});

describe('phase 3: trust-level posting cap', () => {
  it('a TL0 cook who already posted today is rate limited', async () => {
    // posts.findMany answers both the cap check (many) and the parent lookup.
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null, communityId: null }),
      channelMembers: q({ role: 'member' }),
      posts: q(null, [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]),
    }, { insert: [{ id: POST_ID }] }));
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/posts`, json({ kind: 'text', text: 'fourth' }), baseEnv());
    expect(res.status).toBe(429);
  });

  it('a moderator posts freely', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null, communityId: null }),
      channelMembers: q({ role: 'moderator' }),
      posts: q(null, [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]),
    }, { insert: [{ id: POST_ID }] }));
    const res = await app.request(`/channels/channels/${CHANNEL_ID}/posts`, json({ kind: 'text', text: 'mod message' }), baseEnv());
    expect(res.status).toBe(201);
  });
});

describe('phase 3: thread replies share the channel cap', () => {
  it('a capped TL0 cook cannot post a reply either', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: USER, deletedAt: null, communityId: null }),
      channelMembers: q({ role: 'member' }),
      // The cap check runs before the parent lookup; three posts today.
      posts: q({ id: POST_ID, channelId: CHANNEL_ID, deletedAt: null }, [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }]),
    }, { insert: [{ id: POST_ID }] }));
    const res = await app.request(
      `/channels/channels/${CHANNEL_ID}/posts`,
      json({ kind: 'text', ciphertext: 'A'.repeat(64), parentId: POST_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(429);
  });
});
