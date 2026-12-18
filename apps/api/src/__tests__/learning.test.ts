// Learning layer (Phase 6): courses, lessons, progress, events, leaderboard
// and directory. Real learningRoutes + stubbed DB.
//
// The properties that matter: content routes respect the channel (and the
// paid gate), only channel staff write learning content, drafts are invisible
// to non-staff, and progress can only be recorded for the caller.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { learningRoutes } from '../routes/learning';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const COURSE_ID = '223e4567-e89b-42d3-a456-426614174000';
const LESSON_ID = '323e4567-e89b-42d3-a456-426614174000';
const CREATOR_ID = '423e4567-e89b-42d3-a456-426614174000';
const EVENT_ID = '523e4567-e89b-42d3-a456-426614174000';

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[]; execute?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
    insert: (_t: any) => ({ values: (_v: any) => whereResult(rows.insert) }),
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update) }) }),
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => rows.execute ?? [],
  } as unknown as DbClient;
}

function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

function buildApp(db: DbClient, userId = USER) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: userId, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', learningRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const env = () => ({ RATE_LIMIT_KV: undefined } as unknown as Env);

const course = { id: COURSE_ID, channelId: CHANNEL_ID, creatorId: CREATOR_ID, title: 'Knife skills', published: true };

describe('courses', () => {
  it('refuses course creation for a non-staff member (403)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: OTHER }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/courses`, json({ title: 'Knife skills' }), env());
    expect(res.status).toBe(403);
  });

  it('refuses a course without an approved creator profile (403)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: USER }),
      creatorProfiles: q(null),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/courses`, json({ title: 'Knife skills' }), env());
    expect(res.status).toBe(403);
  });

  it('creates a course for the owner who is an approved creator (201)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: USER }),
      creatorProfiles: q({ id: CREATOR_ID }),
    }, { insert: [{ id: COURSE_ID, title: 'Knife skills', published: false }] }));
    const res = await app.request(`/channels/${CHANNEL_ID}/courses`, json({ title: 'Knife skills' }), env());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe(COURSE_ID);
  });

  it('lists only published courses for a plain member', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
      courses: q(null, [
        { id: COURSE_ID, title: 'A', published: true, channelId: CHANNEL_ID, createdAt: new Date() },
        { id: LESSON_ID, title: 'draft', published: false, channelId: CHANNEL_ID, createdAt: new Date() },
      ]),
      lessons: q(null, []),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/courses`, {}, env());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data.map((c: { id: string }) => c.id)).toEqual([COURSE_ID]);
  });

  it('a non-subscriber of a paid channel sees no courses (402)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null, paid: true }),
      channelMembers: q({ role: 'member' }),
      channelSubscriptions: q(null),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/courses`, {}, env());
    expect(res.status).toBe(402);
  });

  it('a draft course 404s for a non-staff reader', async () => {
    const app = buildApp(makeDb({
      courses: q({ ...course, published: false }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/courses/${COURSE_ID}`, {}, env());
    expect(res.status).toBe(404);
  });
});

describe('lessons', () => {
  it('refuses a lesson from a non-staff member (403)', async () => {
    const app = buildApp(makeDb({
      courses: q(course),
      channels: q({ id: CHANNEL_ID, ownerId: OTHER }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/courses/${COURSE_ID}/lessons`, json({ title: 'Grip' }), env());
    expect(res.status).toBe(403);
  });

  it('adds a lesson with the author stored (the AAD sender) and the next order', async () => {
    const writes: unknown[] = [];
    const db = {
      query: new Proxy({
        courses: q(course),
        channels: q({ id: CHANNEL_ID, ownerId: USER }),
        lessons: { findFirst: async () => ({ orderIndex: 2 }), findMany: async () => [] },
      }, { get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }) }),
      insert: () => ({ values: (v: unknown) => { writes.push(v); const p = Promise.resolve([{ id: LESSON_ID, title: 'Grip', orderIndex: 3 }]) as unknown as Record<string, unknown>; (p as Record<string, unknown>).returning = async () => [{ id: LESSON_ID, title: 'Grip', orderIndex: 3 }]; return p; } }),
    } as unknown as DbClient;
    const app = buildApp(db);
    const res = await app.request(`/courses/${COURSE_ID}/lessons`, json({ title: 'Grip', bodyCiphertext: 'abc' }), env());
    expect(res.status).toBe(201);
    expect(writes[0]).toMatchObject({ createdBy: USER, orderIndex: 3, bodyCiphertext: 'abc' });
  });

  it('marks a lesson complete through the definer, for the caller', async () => {
    const executed: string[] = [];
    const db = {
      query: new Proxy({
        lessons: q({ id: LESSON_ID, courseId: COURSE_ID, published: true }),
        courses: q(course),
        channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
        channelMembers: q({ role: 'member' }),
      }, { get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }) }),
      execute: async (query: unknown) => {
        executed.push(JSON.stringify(query));
        return [{ mark_lesson_complete: new Date().toISOString() }];
      },
    } as unknown as DbClient;
    const app = buildApp(db);
    const res = await app.request(`/lessons/${LESSON_ID}/complete`, { method: 'POST' }, env());
    expect(res.status).toBe(200);
    expect(executed[0]).toContain('mark_lesson_complete');
  });
});

describe('events', () => {
  it('refuses scheduling by a plain member (403)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: OTHER }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/events`, json({ title: 'Knife night', startsAt: '2026-12-20T18:00:00Z' }), env());
    expect(res.status).toBe(403);
  });

  it('rejects an end before the start (400)', async () => {
    const app = buildApp(makeDb({
      channels: q({ id: CHANNEL_ID, ownerId: USER }),
    }));
    const res = await app.request(`/channels/${CHANNEL_ID}/events`, json({
      title: 'Knife night', startsAt: '2026-12-20T18:00:00Z', endsAt: '2026-12-20T17:00:00Z',
    }), env());
    expect(res.status).toBe(400);
  });

  it('an RSVP is stored for the caller with a reminder before the start', async () => {
    const writes: unknown[] = [];
    const startsAt = new Date(Date.now() + 2 * 86_400_000);
    const db = {
      query: new Proxy({
        communityEvents: q({ id: EVENT_ID, channelId: CHANNEL_ID, startsAt }),
        channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
        channelMembers: q({ role: 'member' }),
      }, { get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }) }),
      insert: () => ({ values: (v: unknown) => { writes.push(v); return { onConflictDoUpdate: async () => [] }; } }),
    } as unknown as DbClient;
    const app = buildApp(db);
    const res = await app.request(`/events/${EVENT_ID}/rsvp`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'going', remindMinutes: 60 }),
    }, env());
    expect(res.status).toBe(200);
    const w = writes[0] as Record<string, unknown>;
    expect(w.status).toBe('going');
    expect(Math.abs((w.remindAt as Date).getTime() - (startsAt.getTime() - 3_600_000))).toBeLessThan(5_000);
  });

  it('rejects a reminder that would already be in the past (400)', async () => {
    const app = buildApp(makeDb({
      communityEvents: q({ id: EVENT_ID, channelId: CHANNEL_ID, startsAt: new Date(Date.now() + 10 * 60_000) }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }));
    const res = await app.request(`/events/${EVENT_ID}/rsvp`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'going', remindMinutes: 60 }),
    }, env());
    expect(res.status).toBe(400);
  });

  it('joining without LiveKit configured says so instead of faking a token', async () => {
    const app = buildApp(makeDb({
      communityEvents: q({ id: EVENT_ID, channelId: CHANNEL_ID }),
      channels: q({ id: CHANNEL_ID, visibility: 'public', ownerId: OTHER, deletedAt: null }),
      channelMembers: q({ role: 'member' }),
    }, { execute: [{ event_join_room: `event-${EVENT_ID}` }] }));
    const res = await app.request(`/events/${EVENT_ID}/join`, { method: 'POST' }, env());
    expect(res.status).toBe(502);
  });
});
