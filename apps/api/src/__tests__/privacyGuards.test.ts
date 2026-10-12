// Channel privacy (P0-8) and cook-together authorization (P0-9).
//
// Both were authorization holes that no test covered:
//
//  P0-8  `posts_select` used `using (true)` and the feed route applied no
//        membership check, so every PRIVATE channel was world-readable to any
//        authenticated caller.
//  P0-9  `GET /cook-together/:id/state` and `/events` skipped
//        `assertCookTogetherMember` (which /messages already called), leaking
//        live task/timer/step state to anyone who guessed a session id.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { communityRoutes } from '../routes/community';
import { sharingRoutes } from '../routes/sharing';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const ME = 'user-me';
const OTHER = 'user-other';
const CH = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const POST = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
const CT = 'cccccccc-3333-4333-8333-cccccccccccc';

const env = { SUPABASE_URL: 'x', SUPABASE_ANON_KEY: 'y', SUPABASE_JWT_SECRET: 'z' } as unknown as Env;

 
type Row = Record<string, any>;

function communityDb(o: {
  channel: Row;
  membership: Row | null;
}): DbClient {
  return {
    query: {
      channels: { findFirst: async () => o.channel },
      channelMembers: { findFirst: async () => o.membership, findMany: async () => [] },
      posts: {
        findFirst: async () => ({ channelId: CH }),
        findMany: async () => [],
      },
      comments: { findMany: async () => [] },
    },
  } as unknown as DbClient;
}

function buildCommunityApp(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: ME, email: 'me@choply.app', role: 'authenticated' });
    c.set('db', db);
    await next();
  });
  app.route("/", communityRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

describe('P0-8 — private channels are not world-readable', () => {
  const PRIVATE = { id: CH, visibility: 'private', ownerId: OTHER, deletedAt: null };

  it('403s the feed when the caller is not a member of a private channel', async () => {
    const app = buildCommunityApp(communityDb({ channel: PRIVATE, membership: null }));
    const res = await app.request(`/channels/${CH}/posts`, {}, env);
    expect(res.status).toBe(404);
    const body = (await res.json()) as Row;
    expect(body.error.code).toBe('NOT_FOUND');
  });

  it('allows the private channel owner', async () => {
    const app = buildCommunityApp(
      communityDb({ channel: { ...PRIVATE, ownerId: ME }, membership: null }),
    );
    const res = await app.request(`/channels/${CH}/posts`, {}, env);
    expect(res.status).toBe(200);
  });

  it('allows a member of the private channel', async () => {
    const app = buildCommunityApp(communityDb({ channel: PRIVATE, membership: { userId: ME } }));
    const res = await app.request(`/channels/${CH}/posts`, {}, env);
    expect(res.status).toBe(200);
  });

  it('allows anyone for a public channel', async () => {
    const app = buildCommunityApp(
      communityDb({ channel: { ...PRIVATE, visibility: 'public' }, membership: null }),
    );
    const res = await app.request(`/channels/${CH}/posts`, {}, env);
    expect(res.status).toBe(200);
  });

  it('treats a soft-deleted channel as gone for everyone', async () => {
    const app = buildCommunityApp(
      communityDb({ channel: { ...PRIVATE, ownerId: ME, deletedAt: new Date() }, membership: { userId: ME } }),
    );
    const res = await app.request(`/channels/${CH}/posts`, {}, env);
    expect(res.status).toBe(404);
  });

  it('404s comments on a post in a private channel the caller cannot see', async () => {
    const app = buildCommunityApp(communityDb({ channel: PRIVATE, membership: null }));
    const res = await app.request(`/posts/${POST}/comments`, {}, env);
    expect(res.status).toBe(404);
  });
});

// ── P0-9 ────────────────────────────────────────────────────────────────────

function cookDb(o: { ct: Row | null; participant: Row | null }): DbClient {
  return {
    query: {
      cookTogetherSessions: { findFirst: async () => o.ct },
      cookTogetherParticipants: { findFirst: async () => o.participant },
      sessionTasks: { findMany: async () => [] },
      sessionTimers: { findMany: async () => [] },
    },
  } as unknown as DbClient;
}

function buildSharingApp(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: ME, email: 'me@choply.app', role: 'authenticated' });
    c.set('db', db);
    await next();
  });
  app.route('', sharingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const LIVE_CT = { id: CT, hostUserId: OTHER, partnerSessionId: 'sess-1', state: 'active' };

describe('P0-9 — cook-together state requires membership', () => {
  it('403s /state for a non-participant', async () => {
    const app = buildSharingApp(cookDb({ ct: LIVE_CT, participant: null }));
    const res = await app.request(`/cook-together/${CT}/state`, {}, env);
    expect(res.status).toBe(403);
    expect(((await res.json()) as Row).error.code).toBe('AUTH_FORBIDDEN');
  });

  it('allows /state for the host', async () => {
    const app = buildSharingApp(cookDb({ ct: { ...LIVE_CT, hostUserId: ME }, participant: null }));
    const res = await app.request(`/cook-together/${CT}/state`, {}, env);
    expect(res.status).toBe(200);
  });

  it('allows /state for a registered participant', async () => {
    const app = buildSharingApp(cookDb({ ct: LIVE_CT, participant: { userId: ME } }));
    const res = await app.request(`/cook-together/${CT}/state`, {}, env);
    expect(res.status).toBe(200);
  });

  it('403s the /events SSE stream for a non-participant', async () => {
    const app = buildSharingApp(cookDb({ ct: LIVE_CT, participant: null }));
    const res = await app.request(`/cook-together/${CT}/events`, {}, env);
    expect(res.status).toBe(403);
  });

  it('allows /events for a participant', async () => {
    const app = buildSharingApp(cookDb({ ct: LIVE_CT, participant: { userId: ME } }));
    const res = await app.request(`/cook-together/${CT}/events`, {}, env);
    expect(res.status).toBe(200);
  });

  it('an ended session is gone for everyone', async () => {
    const app = buildSharingApp(cookDb({ ct: { ...LIVE_CT, state: 'ended' }, participant: { userId: ME } }));
    const res = await app.request(`/cook-together/${CT}/state`, {}, env);
    expect(res.status).toBe(404);
  });
});