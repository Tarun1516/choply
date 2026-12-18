// Route domain: the learning layer (Phase 6) — courses, lessons, progress,
// events, leaderboard and the member directory.
//
//   POST /channels/:id/courses            create a course (channel owner)
//   GET  /channels/:id/courses           published courses (staff see drafts)
//   GET  /courses/:id                    one course + its lessons + my progress
//   PATCH /courses/:id                   publish, rename, re-describe (owner)
//   POST /courses/:id/lessons            add a lesson (owner); body is E2E
//   PATCH /lessons/:id                   edit/reorder/publish (owner)
//   POST /lessons/:id/complete          mark done (definer: self only)
//   POST /channels/:id/events            schedule an event (owner/moderator)
//   GET  /channels/:id/events            list them
//   POST /events/:id/join               LiveKit token for a member
//   GET  /channels/:id/leaderboard        activity ranking of members
//   GET  /channels/:id/directory         members with karma, badges, role
//
// Content stays E2E: a lesson body is a ciphertext envelope the server stores
// and never opens (the same AAD scheme as posts, kind 'lesson'). Access is the
// channel's: can_view_channel already carries the paid gate, and the paid
// check is repeated here for the routes that return content.
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import {
  createCourseSchema, createLessonSchema, updateLessonSchema, createEventSchema, updateCourseSchema, eventRsvpSchema,
} from '@choply/shared';
import { assertPaidAccess } from '../services/subscriptions';
import { publicCook } from './communitySpaces';

export const learningRoutes = new Hono<{ Bindings: Env }>();

/** `(?::uuid, ?, …)` for `x in ${inArraySql(ids)}`: one bound parameter per id,
 *  never string interpolation. Cast to uuid so the comparison uses the index. */
function inArraySql(ids: string[]) {
  return sql`(${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
}

/** Caller's channel role, or null. */
async function myRole(db: DbClient, channelId: string, userId: string): Promise<string | null> {
  const m = await db.query.channelMembers.findFirst({
    where: (x, { and, eq }) => and(eq(x.channelId, channelId), eq(x.userId, userId)),
    columns: { role: true },
  });
  return m?.role ?? null;
}

/** Can the caller see this channel at all (member, public, or owner)? */
async function canSeeChannel(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({
    where: (x, { eq }) => eq(x.id, channelId),
    columns: { visibility: true, ownerId: true, deletedAt: true },
  });
  if (!ch || ch.deletedAt) return false;
  if (ch.visibility === 'public' || ch.ownerId === userId) return true;
  const role = await myRole(db, channelId, userId);
  return Boolean(role && role !== 'pending');
}

/** Staff = owner or moderator (can write the channel's learning content). */
async function isStaff(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  const ch = await db.query.channels.findFirst({ where: (x, { eq }) => eq(x.id, channelId), columns: { ownerId: true } });
  if (ch?.ownerId === userId) return true;
  return (await myRole(db, channelId, userId)) === 'moderator';
}

/** The channel a course lives in, plus the course itself. */
async function courseChannel(db: DbClient, courseId: string): Promise<{ course: typeof s.courses.$inferSelect; channelId: string } | null> {
  const course = await db.query.courses.findFirst({ where: (c, { eq }) => eq(c.id, courseId) });
  if (!course) return null;
  return { course, channelId: course.channelId };
}

async function lessonCourse(db: DbClient, lessonId: string): Promise<{ lesson: typeof s.lessons.$inferSelect; course: typeof s.courses.$inferSelect } | null> {
  const lesson = await db.query.lessons.findFirst({ where: (l, { eq }) => eq(l.id, lessonId) });
  if (!lesson) return null;
  const course = await db.query.courses.findFirst({ where: (c, { eq }) => eq(c.id, lesson.courseId) });
  return course ? { lesson, course } : null;
}

// ── Courses ───────────────────────────────────────────────────────────────

/** POST /channels/:id/courses */
learningRoutes.post('/channels/:id/courses', validate(createCourseSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await isStaff(db, channelId, user.id))) throw err.forbidden('Only the channel owner can add a course');
  const creator = await db.query.creatorProfiles.findFirst({
    where: (cp, { and, eq }) => and(eq(cp.userId, user.id), eq(cp.status, 'approved')),
    columns: { id: true },
  });
  if (!creator) throw err.forbidden('An approved creator profile is required');
  const body = c.get('validated') as { title: string; description?: string; coverUrl?: string };
  const [row] = await db.insert(s.courses).values({
    channelId,
    creatorId: creator.id,
    title: body.title.trim(),
    description: body.description?.trim() || null,
    coverUrl: body.coverUrl ?? null,
  }).returning();
  return c.json({ id: row!.id, title: row!.title, published: row!.published }, 201);
});

/** GET /channels/:id/courses */
learningRoutes.get('/channels/:id/courses', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await canSeeChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  const staff = await isStaff(db, channelId, user.id);
  const rows = await db.query.courses.findMany({
    where: (co, { and, eq }) => staff
      ? and(eq(co.channelId, channelId))
      : and(eq(co.channelId, channelId), eq(co.published, true)),
    orderBy: (co, { desc: d }) => [d(co.createdAt)],
    limit: 50,
  });
  // Belt-and-braces (same guard as the community feed): the DB already
  // filtered, but a draft must never reach a non-staff reader even if a query
  // layer or collation does something unexpected.
  const visible = staff ? rows : rows.filter((r) => r.published);
  const data = await Promise.all(visible.map(async (co) => {
    const lessons = await db.query.lessons.findMany({ where: (l, { eq }) => eq(l.courseId, co.id), columns: { id: true, published: true } });
    return {
      id: co.id,
      title: co.title,
      description: co.description,
      coverUrl: co.coverUrl,
      published: co.published,
      lessonCount: staff ? lessons.length : lessons.filter((l) => l.published).length,
    };
  }));
  return c.json({ data });
});

/** GET /courses/:id */
learningRoutes.get('/courses/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const found = await courseChannel(db, c.req.param('id'));
  if (!found) throw err.notFound('Course not found');
  if (!(await canSeeChannel(db, found.channelId, user.id))) throw err.notFound('Course not found');
  await assertPaidAccess(db, found.channelId, user.id);
  const staff = await isStaff(db, found.channelId, user.id);
  if (!found.course.published && !staff) throw err.notFound('Course not found');

  const lessons = await db.query.lessons.findMany({
    where: (l, { eq }) => eq(l.courseId, found.course.id),
    orderBy: (l, { asc }) => [asc(l.orderIndex)],
  });
  const visible = staff ? lessons : lessons.filter((l) => l.published);
  const done = await db.query.lessonProgress.findMany({
    where: (p, { eq, and, inArray }) => and(
      eq(p.userId, user.id),
      inArray(p.lessonId, visible.length ? visible.map((l) => l.id) : ['00000000-0000-0000-0000-000000000000']),
    ),
    columns: { lessonId: true, completedAt: true },
  });
  const doneById = new Map(done.map((d) => [d.lessonId, d.completedAt]));
  return c.json({
    id: found.course.id,
    title: found.course.title,
    description: found.course.description,
    coverUrl: found.course.coverUrl,
    published: found.course.published,
    canManage: staff,
    lessons: visible.map((l) => ({
      id: l.id,
      title: l.title,
      // The body stays an envelope; the client decrypts it with the channel key.
      bodyCiphertext: l.bodyCiphertext,
      encryptionMeta: l.encryptionMeta,
      // The AAD's sender id: the client must know it to decrypt.
      createdBy: l.createdBy,
      orderIndex: l.orderIndex,
      published: l.published,
      estimatedMinutes: l.estimatedMinutes,
      completedAt: doneById.get(l.id)?.toISOString() ?? null,
    })),
  });
});

/** PATCH /courses/:id */
learningRoutes.patch('/courses/:id', validate(updateCourseSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const found = await courseChannel(db, c.req.param('id'));
  if (!found) throw err.notFound('Course not found');
  if (!(await isStaff(db, found.channelId, user.id))) throw err.forbidden('Only the channel owner can change a course');
  const body = c.get('validated') as { title?: string; description?: string; published?: boolean };
  await db.update(s.courses)
    .set({
      ...(body.title !== undefined ? { title: body.title.trim() } : {}),
      ...(body.description !== undefined ? { description: body.description.trim() || null } : {}),
      ...(body.published !== undefined ? { published: body.published } : {}),
      updatedAt: new Date(),
    })
    .where(sql`id = ${found.course.id}::uuid`);
  return c.json({ ok: true });
});

// ── Lessons ───────────────────────────────────────────────────────────────

/** POST /courses/:id/lessons */
learningRoutes.post('/courses/:id/lessons', validate(createLessonSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const found = await courseChannel(db, c.req.param('id'));
  if (!found) throw err.notFound('Course not found');
  if (!(await isStaff(db, found.channelId, user.id))) throw err.forbidden('Only the channel owner can add lessons');
  const body = c.get('validated') as { id?: string; title: string; bodyCiphertext?: string; encryptionMeta?: string; estimatedMinutes?: number; orderIndex?: number };
  const last = await db.query.lessons.findFirst({
    where: (l, { eq }) => eq(l.courseId, found.course.id),
    orderBy: (l, { desc }) => [desc(l.orderIndex)],
    columns: { orderIndex: true },
  });
  const [row] = await db.insert(s.lessons).values({
    // The author's chosen id when given: their ciphertext's AAD binds it.
    ...(body.id ? { id: body.id } : {}),
    courseId: found.course.id,
    title: body.title.trim(),
    bodyCiphertext: body.bodyCiphertext ?? null,
    encryptionMeta: body.encryptionMeta ?? null,
    estimatedMinutes: body.estimatedMinutes ?? null,
    orderIndex: body.orderIndex ?? (last?.orderIndex ?? -1) + 1,
    // Part of the E2E AAD: the reader rebuilds the binding from this.
    createdBy: user.id,
  }).returning();
  return c.json({ id: row!.id, title: row!.title, orderIndex: row!.orderIndex }, 201);
});

/** PATCH /lessons/:id */
learningRoutes.patch('/lessons/:id', validate(updateLessonSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const found = await lessonCourse(db, c.req.param('id'));
  if (!found) throw err.notFound('Lesson not found');
  if (!(await isStaff(db, found.course.channelId, user.id))) throw err.forbidden('Only the channel owner can change a lesson');
  const body = c.get('validated') as {
    title?: string; bodyCiphertext?: string; encryptionMeta?: string;
    orderIndex?: number; published?: boolean; estimatedMinutes?: number;
  };
  await db.update(s.lessons)
    .set({
      ...(body.title !== undefined ? { title: body.title.trim() } : {}),
      ...(body.bodyCiphertext !== undefined ? { bodyCiphertext: body.bodyCiphertext } : {}),
      ...(body.encryptionMeta !== undefined ? { encryptionMeta: body.encryptionMeta } : {}),
      ...(body.orderIndex !== undefined ? { orderIndex: body.orderIndex } : {}),
      ...(body.published !== undefined ? { published: body.published } : {}),
      ...(body.estimatedMinutes !== undefined ? { estimatedMinutes: body.estimatedMinutes } : {}),
    })
    .where(sql`id = ${found.lesson.id}::uuid`);
  return c.json({ ok: true });
});

/** POST /lessons/:id/complete */
learningRoutes.post('/lessons/:id/complete', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const found = await lessonCourse(db, c.req.param('id'));
  if (!found) throw err.notFound('Lesson not found');
  if (!(await canSeeChannel(db, found.course.channelId, user.id))) throw err.notFound('Lesson not found');
  await assertPaidAccess(db, found.course.channelId, user.id);
  if (!found.lesson.published && !(await isStaff(db, found.course.channelId, user.id))) throw err.notFound('Lesson not found');
  // The definer records it for the caller only; a client cannot mark another
  // cook's progress.
  const rows = await db.execute<{ mark_lesson_complete: string }>(sql`select mark_lesson_complete(${found.lesson.id}::uuid, ${user.id}::uuid)`);
  const row = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as { mark_lesson_complete?: string } | undefined;
  return c.json({ ok: true, completedAt: row?.mark_lesson_complete ?? null });
});

// ── Events ────────────────────────────────────────────────────────────────

/** POST /channels/:id/events */
learningRoutes.post('/channels/:id/events', validate(createEventSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await isStaff(db, channelId, user.id))) throw err.forbidden('Only the channel owner can schedule events');
  const body = c.get('validated') as { title: string; description?: string; startsAt: string; endsAt?: string };
  const startsAt = new Date(body.startsAt);
  if (Number.isNaN(startsAt.getTime())) throw err.validation('startsAt must be an ISO date', { startsAt: ['invalid'] });
  const endsAt = body.endsAt ? new Date(body.endsAt) : null;
  if (endsAt && (Number.isNaN(endsAt.getTime()) || endsAt <= startsAt)) throw err.validation('endsAt must be after startsAt', { endsAt: ['invalid'] });
  const [row] = await db.insert(s.communityEvents).values({
    channelId, title: body.title.trim(), description: body.description?.trim() || null,
    startsAt, endsAt, createdBy: user.id,
  }).returning();
  return c.json({ id: row!.id, title: row!.title, startsAt: row!.startsAt.toISOString() }, 201);
});

/** GET /channels/:id/events */
learningRoutes.get('/channels/:id/events', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await canSeeChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  const rows = await db.query.communityEvents.findMany({
    where: (e, { eq }) => eq(e.channelId, channelId),
    orderBy: (e, { asc }) => [asc(e.startsAt)],
    limit: 50,
  });
  const mine = await db.query.eventRsvps.findMany({
    where: (r, { and, eq, inArray }) => and(
      eq(r.userId, user.id),
      inArray(r.eventId, rows.length ? rows.map((e) => e.id) : ['00000000-0000-0000-0000-000000000000']),
    ),
    columns: { eventId: true, status: true, remindAt: true },
  });
  const eventIds = rows.length ? rows.map((e) => e.id) : ['00000000-0000-0000-0000-000000000000'];
  const goingCounts = await db.execute<{ event_id: string; going: number }>(sql`
    select event_id, count(*)::int as going from event_rsvps
    where status = 'going' and event_id in ${inArraySql(eventIds)}
    group by event_id
  `);
  const counts = new Map(((Array.isArray(goingCounts) ? goingCounts : ((goingCounts as { rows?: unknown[] }).rows ?? [])) as Array<{ event_id: string; going: number }>).map((r) => [r.event_id, Number(r.going)]));
  const myByEvent = new Map(mine.map((r) => [r.eventId, r]));
  return c.json({
    data: rows.map((e) => ({
      id: e.id, title: e.title, description: e.description,
      startsAt: e.startsAt.toISOString(), endsAt: e.endsAt?.toISOString() ?? null,
      goingCount: counts.get(e.id) ?? 0,
      myStatus: myByEvent.get(e.id)?.status ?? null,
      myRemindAt: myByEvent.get(e.id)?.remindAt?.toISOString() ?? null,
    })),
  });
});

/** PUT /events/:id/rsvp { status, remindMinutes? } */
learningRoutes.put('/events/:id/rsvp', validate(eventRsvpSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const event = await db.query.communityEvents.findFirst({ where: (e, { eq }) => eq(e.id, c.req.param('id')) });
  if (!event) throw err.notFound('Event not found');
  if (!(await canSeeChannel(db, event.channelId, user.id))) throw err.notFound('Event not found');
  await assertPaidAccess(db, event.channelId, user.id);
  const body = c.get('validated') as { status: 'going' | 'maybe' | 'not_going'; remindMinutes?: number | null };
  // The reminder is relative to the start and only for an event still ahead.
  const remindAt = body.status !== 'not_going' && body.remindMinutes != null
    ? new Date(event.startsAt.getTime() - body.remindMinutes * 60_000)
    : null;
  if (remindAt && remindAt.getTime() <= Date.now()) {
    throw err.validation('That reminder time has already passed', { remindMinutes: ['past'] });
  }
  await db.insert(s.eventRsvps)
    .values({ eventId: event.id, userId: user.id, status: body.status, remindAt })
    .onConflictDoUpdate({
      target: [s.eventRsvps.eventId, s.eventRsvps.userId],
      set: { status: body.status, remindAt, remindedAt: null },
    });
  return c.json({ ok: true, status: body.status, remindAt: remindAt?.toISOString() ?? null });
});

/**
 * The reminder sweep: RSVPs whose reminder time passed and that were not yet
 * reminded get an inbox item, then are stamped so a retry cannot send twice.
 * Runs lazily on the events list (like the subscription expiry sweep) and is
 * safe to call from a cron: it is idempotent per RSVP.
 */
learningRoutes.post('/events/reminders/run', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const due = await db.query.eventRsvps.findMany({
    where: (r, { and, eq, isNull, lte }) => and(eq(r.userId, user.id), lte(r.remindAt, new Date()), isNull(r.remindedAt)),
    columns: { eventId: true, remindAt: true },
    limit: 50,
  });
  let sent = 0;
  for (const rsvp of due) {
    const event = await db.query.communityEvents.findFirst({ where: (e, { eq }) => eq(e.id, rsvp.eventId), columns: { title: true, startsAt: true, channelId: true } });
    if (!event) continue;
    await db.insert(s.inboxItems).values({
      userId: user.id,
      type: 'community_event_reminder',
      payload: { eventId: rsvp.eventId, channelId: event.channelId, title: event.title, startsAt: event.startsAt.toISOString() },
    });
    await db.update(s.eventRsvps)
      .set({ remindedAt: new Date() })
      .where(sql`event_id = ${rsvp.eventId}::uuid and user_id = ${user.id}::uuid`);
    sent += 1;
  }
  return c.json({ ok: true, sent });
});

/** POST /events/:id/join — a short-lived LiveKit token for a member. */
learningRoutes.post('/events/:id/join', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const eventId = c.req.param('id');
  const event = await db.query.communityEvents.findFirst({ where: (e, { eq }) => eq(e.id, eventId) });
  if (!event) throw err.notFound('Event not found');
  if (!(await canSeeChannel(db, event.channelId, user.id))) throw err.notFound('Event not found');
  await assertPaidAccess(db, event.channelId, user.id);
  // The room is assigned by the definer (only for someone who can see it).
  const rows = await db.execute<{ event_join_room: string | null }>(sql`select event_join_room(${eventId}::uuid)`);
  const row = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as { event_join_room?: string | null } | undefined;
  const room = row?.event_join_room;
  if (!room) throw err.notFound('Event not found');
  try {
    const { mintLiveKitToken } = await import('../lib/livekit');
    const minted = await mintLiveKitToken(c.env, { identity: user.id, room, ttlSeconds: 15 * 60 });
    return c.json({ url: minted.url, roomName: room, participantToken: minted.token, expiresIn: minted.expiresIn });
  } catch {
    // No LiveKit deployment: say so instead of handing out a fake credential.
    throw err.provider('Calls are not configured on this deployment');
  }
});

// ── Leaderboard + member directory ───────────────────────────────────────

/**
 * GET /channels/:id/leaderboard
 *
 * Ranked from activity the server already stores (posts, likes received,
 * lessons completed); no content is read, only counts. Members only.
 */
learningRoutes.get('/channels/:id/leaderboard', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await canSeeChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  const rows = await db.execute<{ user_id: string; posts: number; likes: number; lessons: number; score: number }>(sql`
    with members as (
      select user_id from channel_members where channel_id = ${channelId}::uuid and role <> 'pending'
    ),
    activity as (
      select m.user_id,
        (select count(*) from posts p where p.channel_id = ${channelId}::uuid and p.author_id = m.user_id and p.deleted_at is null)::int as posts,
        (select count(*) from posts p join likes l on l.post_id = p.id where p.channel_id = ${channelId}::uuid and p.author_id = m.user_id and p.deleted_at is null)::int as likes,
        (select count(*) from lesson_progress lp
           join lessons le on le.id = lp.lesson_id
           join courses co on co.id = le.course_id
          where co.channel_id = ${channelId}::uuid and lp.user_id = m.user_id)::int as lessons
      from members m
    )
    select user_id, posts, likes, lessons, (posts * 2 + likes + lessons * 5) as score
    from activity
    order by score desc, user_id
    limit 25
  `);
  const list = Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []);
  // Names come through public_cook (the same projection the member list uses).
  const data = await Promise.all((list as Array<Record<string, unknown>>).map(async (r, i) => {
    const cook = await publicCook(db, String(r.user_id));
    return {
      rank: i + 1,
      userId: String(r.user_id),
      displayName: cook?.displayName ?? 'Cook',
      avatarUrl: cook?.avatarUrl ?? null,
      score: Number(r.score ?? 0),
      posts: Number(r.posts ?? 0),
      likes: Number(r.likes ?? 0),
      lessons: Number(r.lessons ?? 0),
    };
  }));
  return c.json({ data });
});

/**
 * GET /channels/:id/directory
 *
 * Every member with their role, karma (net votes on their posts in this
 * channel) and the cooked-count badge the profile already uses. Member-scoped:
 * it lists people, not content.
 */
learningRoutes.get('/channels/:id/directory', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('id');
  if (!(await canSeeChannel(db, channelId, user.id))) throw err.notFound('Channel not found');
  await assertPaidAccess(db, channelId, user.id);
  const members = await db.query.channelMembers.findMany({
    where: (m, { and, eq, ne }) => and(eq(m.channelId, channelId), ne(m.role, 'pending')),
    limit: 200,
  });
  // Aggregated in ONE query per fact, not one per member (the old loop ran two
  // queries per member: 200 members meant 400 round trips).
  const memberIds = members.map((m) => m.userId);
  const ids = memberIds.length ? memberIds : ['00000000-0000-0000-0000-000000000000'];
  const [karmaRows, cookRows] = await Promise.all([
    db.execute<{ author_id: string; karma: number }>(sql`
      select p.author_id, coalesce(sum(p.score), 0)::int as karma
      from posts p
      where p.channel_id = ${channelId}::uuid and p.deleted_at is null and p.author_id in ${inArraySql(ids)}
      group by p.author_id
    `),
    db.query.memories.findMany({
      // Same cooked-count definition as the creator badge on the feed/profile:
      // cook_event memories, not a stored counter.
      where: (x, { and, eq, inArray }) => and(inArray(x.ownerId, ids), eq(x.kind, 'cook_event')),
      columns: { ownerId: true },
    }),
  ]);
  const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as T[];
  const karmaBy = new Map(rowsOf<{ author_id: string; karma: number }>(karmaRows).map((r) => [r.author_id, Number(r.karma ?? 0)]));
  const cookedBy = new Map<string, number>();
  for (const m of cookRows) cookedBy.set(m.ownerId, (cookedBy.get(m.ownerId) ?? 0) + 1);
  // Names go through public_cook (the same projection the member list uses).
  const cooksById = new Map<string, { displayName: string; avatarUrl: string | null }>();
  await Promise.all(memberIds.map(async (mid) => {
    const cook = await publicCook(db, mid);
    if (cook) cooksById.set(mid, { displayName: cook.displayName, avatarUrl: cook.avatarUrl });
  }));
  const data = members.map((m) => {
    const n = cookedBy.get(m.userId) ?? 0;
    const badges = n >= 500 ? ['master_chef'] : n >= 100 ? ['prolific'] : n >= 10 ? ['home_chef'] : [];
    return {
      userId: m.userId,
      displayName: cooksById.get(m.userId)?.displayName ?? 'Cook',
      avatarUrl: cooksById.get(m.userId)?.avatarUrl ?? null,
      role: m.role,
      karma: karmaBy.get(m.userId) ?? 0,
      badges,
    };
  });
  data.sort((a, b) => b.karma - a.karma);
  return c.json({ data });
});
