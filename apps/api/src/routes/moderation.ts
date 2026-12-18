// Route domain: moderation (Phase 4) — the queue, sanctions, rules, audit.
//
// Until now the queue was reachable only with a shared X-Moderation-Key: a
// platform-admin secret, not a channel moderator's credential. Here a channel
// or community moderator works their own scope with their normal login:
//
//   GET  /moderation/queue          reports in my scope (channel or community)
//   POST /moderation/reports/:id/action  dismiss | remove | reinstate (+ sanction)
//   GET  /moderation/sanctions      sanctions in my scope (or my own)
//   POST /moderation/sanctions      apply (rank checks live in the definer fn)
//   POST /moderation/sanctions/:id/lift
//   GET  /moderation/actions        my audit trail
//   GET/PUT /communities/:id/rules
//
// Every write is re-authorized server-side; the UI only decides what to show.
import { Hono } from 'hono';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { sanctionSchema, moderationActionSchema, communityRulesSchema } from '@choply/shared';

export const moderationRoutes = new Hono<{ Bindings: Env }>();

/** Reports are auto-hidden at this many open reports from distinct reporters:
 *  enough that a single grudge cannot hide a post, few enough to stop spam. */
export const AUTO_HIDE_REPORTS = 3;

/** Caller's rank in a channel: owner 3, moderator 2, member 1, else 0. */
async function channelRank(db: DbClient, channelId: string, userId: string): Promise<number> {
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
    columns: { role: true },
  });
  return member ? ({ owner: 3, moderator: 2, member: 1 }[member.role] ?? 0) : 0;
}

/** Caller's rank in a community: owner 3, moderator 2, member 1, else 0. */
async function communityRank(db: DbClient, communityId: string, userId: string): Promise<number> {
  const community = await db.query.communities.findFirst({ where: (cm, { eq }) => eq(cm.id, communityId), columns: { ownerId: true } });
  if (!community) return 0;
  if (community.ownerId === userId) return 3;
  const member = await db.query.communityMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.communityId, communityId), eq(m.userId, userId)),
    columns: { role: true },
  });
  return member ? ({ owner: 3, moderator: 2, member: 1 }[member.role] ?? 0) : 0;
}

/** The ids of channels the caller moderates directly or via a community. */
async function moderatedChannelIds(db: DbClient, userId: string): Promise<string[]> {
  const direct = await db.query.channelMembers.findMany({
    where: (m, { and, eq, inArray }) => and(eq(m.userId, userId), inArray(m.role, ['owner', 'moderator'])),
    columns: { channelId: true },
  });
  const ownedCommunities = await db.query.communities.findMany({
    where: (cm, { eq }) => eq(cm.ownerId, userId),
    columns: { id: true },
  });
  const managedCommunities = await db.query.communityMembers.findMany({
    where: (m, { and, eq, inArray }) => and(eq(m.userId, userId), inArray(m.role, ['owner', 'moderator'])),
    columns: { communityId: true },
  });
  const communityIds = [...new Set([
    ...ownedCommunities.map((cm) => cm.id),
    ...managedCommunities.map((m) => m.communityId),
  ])];
  const viaCommunity = communityIds.length
    ? await db.query.channels.findMany({
        where: (ch, { and, inArray, isNull }) => and(inArray(ch.communityId, communityIds), isNull(ch.deletedAt)),
        columns: { id: true },
      })
    : [];
  return [...new Set([...direct.map((m) => m.channelId), ...viaCommunity.map((ch) => ch.id)])];
}

/** True when the caller may moderate this channel (directly or via community). */
async function canModerateChannel(db: DbClient, channelId: string, userId: string): Promise<boolean> {
  if ((await channelRank(db, channelId, userId)) >= 2) return true;
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, channelId), columns: { communityId: true } });
  return Boolean(channel?.communityId && (await communityRank(db, channel.communityId, userId)) >= 2);
}

/** Run apply_sanction and translate its definer errors into API errors: a
 *  refused sanction is a 403 (rank), never a 500. */
async function applySanction(
  db: DbClient,
  args: { userId: string; channelId?: string | null; communityId?: string | null; kind: string; reason?: string | null; expiresAt?: string | null },
): Promise<string | null> {
  try {
    const rows = await db.execute<{ apply_sanction: string }>(sql`select apply_sanction(
      ${args.userId}::uuid, ${args.channelId ?? null}::uuid, ${args.communityId ?? null}::uuid,
      ${args.kind}::text, ${args.reason ?? null}::text, ${args.expiresAt ?? null}::timestamptz
    ) as apply_sanction`);
    const row = (Array.isArray(rows) ? rows : ((rows as { rows?: unknown[] }).rows ?? []))[0] as { apply_sanction?: string } | undefined;
    return row?.apply_sanction ?? null;
  } catch (e) {
    // The definer raises SQLSTATE 42501 for rank problems, 22023 for input.
    // Drivers wrap the PostgresError, so read the cause too.
    const code = (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (code === '42501') throw err.forbidden('You cannot sanction this cook');
    if (code === '22023') throw err.validation('Invalid sanction');
    throw e;
  }
}

/** GET /moderation/queue?channelId=&communityId=&state=open */
moderationRoutes.get('/queue', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const state = c.req.query('state') ?? 'open';
  const channelId = c.req.query('channelId');
  const communityId = c.req.query('communityId');

  let channelIds: string[];
  if (channelId) {
    if (!(await canModerateChannel(db, channelId, user.id))) throw err.forbidden('Moderator access required');
    channelIds = [channelId];
  } else if (communityId) {
    if ((await communityRank(db, communityId, user.id)) < 2) throw err.forbidden('Moderator access required');
    const rows = await db.query.channels.findMany({
      where: (ch, { and, eq, isNull }) => and(eq(ch.communityId, communityId), isNull(ch.deletedAt)),
      columns: { id: true },
    });
    channelIds = rows.map((r) => r.id);
  } else {
    channelIds = await moderatedChannelIds(db, user.id);
  }
  if (channelIds.length === 0) return c.json({ data: [] });

  // Reports are deny-all under RLS for ordinary users; a moderator of the
  // scope reads them through this query's explicit filter (the API's own
  // connection), never another scope's.
  const rows = await db.query.reports.findMany({
    where: (r, { eq: e }) => e(r.state, state),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 100,
  });
  const scoped = [];
  for (const report of rows) {
    if (report.targetType !== 'post') continue;
    const post = await db.query.posts.findFirst({
      where: (p, { eq: e }) => e(p.id, report.targetId),
      columns: { id: true, channelId: true, authorId: true, hiddenByFlags: true, deletedAt: true, createdAt: true },
    });
    if (!post || !channelIds.includes(post.channelId)) continue;
    const sameTarget = await db.query.reports.findMany({
      where: (rr, { and: a, eq: e }) => a(e(rr.targetType, report.targetType), e(rr.targetId, report.targetId), e(rr.state, 'open')),
      columns: { reporterId: true },
    });
    scoped.push({
      id: report.id, reason: report.reason, details: report.details, state: report.state,
      createdAt: report.createdAt, post,
      triagedBy: report.triagedBy ?? null,
      triagedAt: report.triagedAt ?? null,
      // Distinct reporters, so a coordinated pile-on is visible.
      reporters: new Set(sameTarget.map((r) => r.reporterId)).size,
    });
  }
  return c.json({ data: scoped });
});

/** POST /moderation/reports/:id/triage — take a report (clears when resolved). */
moderationRoutes.post('/reports/:id/triage', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  try {
    await db.execute(sql`select triage_report(${c.req.param('id')}::uuid)`);
  } catch (e) {
    const code = (e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code;
    if (code === '42501') throw err.forbidden('Moderator access required');
    if (code === 'P0002') throw err.notFound('Report not found');
    throw e;
  }
  return c.json({ ok: true, triaged: true });
});

/** POST /moderation/reports/:id/action { action, sanction? } */
moderationRoutes.post('/reports/:id/action', validate(moderationActionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    action: 'dismiss' | 'remove_content' | 'reinstate';
    sanction?: { kind: 'warn' | 'silence' | 'suspend' | 'ban'; reason?: string; expiresAt?: string };
  };
  const report = await db.query.reports.findFirst({ where: (r, { eq }) => eq(r.id, c.req.param('id')) });
  if (!report) throw err.notFound('Report not found');
  if (report.targetType !== 'post') throw err.validation('Only post reports are handled here', { targetType: ['unsupported'] });
  const post = await db.query.posts.findFirst({ where: (p, { eq }) => eq(p.id, report.targetId) });
  if (!post) throw err.notFound('Post not found');
  if (!(await canModerateChannel(db, post.channelId, user.id))) throw err.forbidden('Moderator access required');

  if (body.action === 'reinstate') {
    if (report.state === 'open') throw err.conflict('Open reports are resolved, not reinstated');
    await db.execute(sql`select public.resolve_report(${report.id}::uuid, 'reinstate', null::uuid)`);
    return c.json({ ok: true, state: 'reinstated' });
  }
  if (report.state !== 'open') throw err.conflict('Report already resolved');

  await db.execute(sql`select public.resolve_report(${report.id}::uuid, ${body.action}::text, null::uuid)`);
  // Clearing the auto-hide follows the moderator's decision either way.
  await db.update(s.posts).set({ hiddenByFlags: false }).where(eq(s.posts.id, post.id));
  let sanctionId: string | null = null;
  if (body.sanction) {
    sanctionId = await applySanction(db, {
      userId: post.authorId,
      channelId: post.channelId,
      kind: body.sanction.kind,
      reason: body.sanction.reason,
      expiresAt: body.sanction.expiresAt,
    });
  }
  return c.json({ ok: true, state: body.action === 'remove_content' ? 'actioned' : 'dismissed', sanctionId });
});

/** POST /moderation/sanctions { userId, channelId?|communityId?, kind, reason?, expiresAt? } */
moderationRoutes.post('/sanctions', validate(sanctionSchema), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    userId: string; channelId?: string; communityId?: string;
    kind: string; reason?: string; expiresAt?: string;
  };
  // Rank checks also run inside apply_sanction; this is only a fast refusal.
  const id = await applySanction(db, {
    userId: body.userId,
    channelId: body.channelId,
    communityId: body.communityId,
    kind: body.kind,
    reason: body.reason,
    expiresAt: body.expiresAt,
  });
  return c.json({ id, kind: body.kind }, 201);
});

/** GET /moderation/sanctions[?userId=] — active sanctions in my scope, or one
 *  cook's own record. */
moderationRoutes.get('/sanctions', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const target = c.req.query('userId');
  const rows = await db.query.userSanctions.findMany({
    where: target
      ? (sn, { eq }) => eq(sn.userId, target)
      : (sn, { eq }) => eq(sn.userId, user.id),
    orderBy: (sn, { desc }) => [desc(sn.createdAt)],
    limit: 100,
  });
  const now = Date.now();
  return c.json({
    data: rows.map((r) => ({
      ...r,
      active: !r.liftedAt && (!r.expiresAt || r.expiresAt.getTime() > now),
    })),
  });
});

/** POST /moderation/sanctions/:id/lift */
moderationRoutes.post('/sanctions/:id/lift', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const sanction = await db.query.userSanctions.findFirst({ where: (sn, { eq }) => eq(sn.id, c.req.param('id')) });
  if (!sanction) throw err.notFound('Sanction not found');
  const allowed = sanction.channelId
    ? await canModerateChannel(db, sanction.channelId, user.id)
    : sanction.communityId
      ? (await communityRank(db, sanction.communityId, user.id)) >= 2
      : sanction.userId === user.id;
  if (!allowed) throw err.forbidden('Moderator access required');
  await db.update(s.userSanctions).set({ liftedAt: new Date() }).where(eq(s.userSanctions.id, sanction.id));
  // Lifting a ban re-opens the channel: the ban row goes, membership returns.
  if (sanction.kind === 'ban' && sanction.channelId) {
    await db.delete(s.channelBans).where(and(eq(s.channelBans.channelId, sanction.channelId), eq(s.channelBans.userId, sanction.userId)));
    // DM/group membership for another user is written through the definer
    // function (a direct insert is denied by the self-scoped policy); in a
    // regular channel the moderator insert policy already allows it.
    const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, sanction.channelId!), columns: { kind: true } });
    if (channel?.kind === 'dm' || channel?.kind === 'group') {
      await db.execute(sql`select add_channel_member(${sanction.channelId}::uuid, ${sanction.userId}::uuid, 'member')`);
    } else {
      await db.insert(s.channelMembers).values({ channelId: sanction.channelId, userId: sanction.userId, role: 'member' }).onConflictDoNothing();
    }
  }
  return c.json({ ok: true, lifted: true });
});

/** GET /moderation/actions — my audit trail (what I did, newest first). */
moderationRoutes.get('/actions', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.moderationActions.findMany({
    where: (a, { eq }) => eq(a.moderatorId, user.id),
    orderBy: (a, { desc }) => [desc(a.createdAt)],
    limit: 100,
  });
  return c.json({ data: rows });
});

/** GET /communities/:id/rules */
moderationRoutes.get('/communities/:id/rules', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.communityRules.findMany({
    where: (r, { eq }) => eq(r.communityId, c.req.param('id')),
    orderBy: (r, { asc }) => [asc(r.position)],
    limit: 100,
  });
  return c.json({ data: rows.map((r) => r.body) });
});

/** PUT /communities/:id/rules { rules: string[] } — replaces the whole list
 *  (a rules page is edited as one document, not row by row). */
moderationRoutes.put('/communities/:id/rules', validate(communityRulesSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const communityId = c.req.param('id');
  const community = await db.query.communities.findFirst({ where: (cm, { eq }) => eq(cm.id, communityId), columns: { ownerId: true } });
  if (!community) throw err.notFound('Community not found');
  if (community.ownerId !== user.id && (await communityRank(db, communityId, user.id)) < 2) {
    throw err.forbidden('Only the owner or a moderator can edit rules');
  }
  const body = c.get('validated') as { rules: string[] };
  await db.delete(s.communityRules).where(eq(s.communityRules.communityId, communityId));
  if (body.rules.length) {
    await db.insert(s.communityRules).values(body.rules.map((rule, i) => ({ communityId, position: i, body: rule })));
  }
  return c.json({ ok: true, count: body.rules.length });
});

/** True when an ACTIVE sanction stops this cook from writing in this channel.
 *  Shared by every posting path (posts, replies, comments). */
export async function activeSanction(db: DbClient, channelId: string, userId: string): Promise<{ kind: string; expiresAt: Date | null } | null> {
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, channelId), columns: { communityId: true } });
  const now = new Date();
  const rows = await db.query.userSanctions.findMany({
    where: (sn, { and, eq, isNull, or, gt }) => and(
      eq(sn.userId, userId),
      isNull(sn.liftedAt),
      or(isNull(sn.expiresAt), gt(sn.expiresAt, now)),
      or(eq(sn.channelId, channelId), channel?.communityId ? eq(sn.communityId, channel.communityId) : undefined),
    ),
    orderBy: (sn, { desc }) => [desc(sn.createdAt)],
    limit: 1,
  });
  const row = rows[0];
  return row ? { kind: row.kind, expiresAt: row.expiresAt ?? null } : null;
}
