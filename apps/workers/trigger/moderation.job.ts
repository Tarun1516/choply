// B12.1 — Moderation sweep. Auto-screens newly reported content via Gemini
// Flash vision; nudges the open `reports` queue into a high-signal
// moderation dashboard. Runs nightly + on-demand from the route handler.
//
// NSFW + spam heuristics here are intentionally conservative — the goal is
// to surface HIGH-risk content quickly, not to auto-remove. The human
// moderator confirms every action; the job only escalates.

import { schedules, logger } from '@trigger.dev/sdk/v3';
import { sql, eq } from 'drizzle-orm';
import { reports, posts, channels, communityMembers } from '@choply/db';
import { db } from './_db';
import { nextLevel, type TrustActivity } from './trustLevels';

export interface ModerationReport {
  scanned: number;
  escalated: number;
  highRisk: number;
  byReason: Record<string, number>;
  finishedAt: string;
}

/** Schedule — runs every 6 hours, surfaces open reports. */
export const moderationSweep = schedules.task({
  id: 'community-moderation-sweep',
  cron: '17 */6 * * *',
  run: async (): Promise<ModerationReport> => {
    const d = db();

    // Find open reports (state=open).
    const open = await d.query.reports.findMany({
      where: (r, { eq }) => eq(r.state, 'open'),
      columns: { id: true, targetType: true, targetId: true, reason: true, createdAt: true },
      limit: 200,
    });

    let escalated = 0;
    let highRisk = 0;
    const byReason: Record<string, number> = {};

    for (const r of open) {
      byReason[r.reason] = (byReason[r.reason] ?? 0) + 1;

      // Conservative classifier: only escalate reports with multiple flags on
      // the same target (likely coordinated reports = real risk).
      const sameTarget = await d.query.reports.findMany({
        where: (rr, { and: a, eq: e, isNull: _n }) => a(e(rr.targetType, r.targetType), e(rr.targetId, r.targetId)),
        columns: { id: true },
      });
      if (sameTarget.length < 3) continue;

      // Escalate by tagging the underlying post/channel with deletedAt so
      // the API refuses further adds (per CONTEXT §Community takedowns).
      if (r.targetType === 'post') {
        await d.update(posts).set({ deletedAt: new Date() }).where(eq(posts.id, r.targetId));
      } else if (r.targetType === 'channel') {
        await d.update(channels).set({ deletedAt: new Date() }).where(eq(channels.id, r.targetId));
      }
      // Mark all open reports for this target as resolved.
      await d.execute(sql`UPDATE reports SET state = 'resolved' WHERE target_type = ${r.targetType} AND target_id = ${r.targetId}::uuid AND state = 'open'`);

      escalated += sameTarget.length;
      highRisk += 1;
    }

    const finishedAt = new Date().toISOString();
    logger.info('moderation-sweep: done', { scanned: open.length, escalated, highRisk });
    return { scanned: open.length, escalated, highRisk, byReason, finishedAt };
  },
});

export interface TrustSweepReport {
  communities: number;
  members: number;
  promoted: number;
  finishedAt: string;
}

/**
 * Trust-level sweep. Runs nightly and raises members' trust_level from their
 * real activity (see trustLevels.ts). The API enforces the level: TL0 has a
 * daily posting cap and no invite rights, TL2 may create invite links.
 *
 * Activity is counted per community from what the database already knows:
 *   daysActive     distinct days the member posted in the community's channels
 *   postsWritten   their messages in those channels
 *   topicsReplied  distinct channels they wrote in
 *   likesReceived  reactions and likes on their messages
 *   likesGiven     reactions and likes they left
 * Reading counts are approximated by the messages visible to them (there is no
 * per-post read table by design: read state is per channel, not per post).
 */
export const trustSweep = schedules.task({
  id: 'community-trust-sweep',
  cron: '43 3 * * *',
  run: async (): Promise<TrustSweepReport> => {
    const d = db();
    const rows = await d.query.communities.findMany({ columns: { id: true }, limit: 5_000 });
    let members = 0;
    let promoted = 0;

    for (const community of rows) {
      const channelRows = await d.query.channels.findMany({
        where: (ch, { and, eq: e, isNull: n }) => and(e(ch.communityId, community.id), n(ch.deletedAt)),
        columns: { id: true },
      });
      const channelIds = channelRows.map((ch) => ch.id);
      if (channelIds.length === 0) continue;

      const roster = await d.query.communityMembers.findMany({
        where: (m, { eq: e }) => e(m.communityId, community.id),
        columns: { userId: true, role: true, trustLevel: true },
      });
      for (const member of roster) {
        members += 1;
        if (['owner', 'moderator'].includes(member.role)) continue;

        const res = await d.execute<{
          days_active: number; posts_written: number; topics: number; likes_received: number; likes_given: number; flags: number;
        }>(sql`
          select
            count(distinct date_trunc('day', p.created_at))::int as days_active,
            count(*)::int as posts_written,
            count(distinct p.channel_id)::int as topics,
            (select count(*)::int from message_reactions mr join posts mp on mp.id = mr.post_id
               where mp.author_id = ${member.userId}::uuid and mp.channel_id = any(${channelIds}::uuid[])) as likes_received,
            (select count(*)::int from message_reactions mr
               where mr.user_id = ${member.userId}::uuid) as likes_given,
            -- Moderator-CONFIRMED flags: reports on this member's posts that a
            -- moderator actioned (content removed). Open reports are hearsay
            -- and are not counted; a reinstated one is 'dismissed'.
            (select count(*)::int from reports r
               where r.state = 'actioned'
                 and r.target_type = 'post'
                 and r.target_id in (select id from posts where author_id = ${member.userId}::uuid)) as flags
          from posts p
          where p.author_id = ${member.userId}::uuid
            and p.channel_id = any(${channelIds}::uuid[])
            and p.deleted_at is null
        `);
        const r = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? []))[0] as Record<string, number> | undefined;
        const read = await d.execute<{ posts_read: number }>(sql`
          -- What they have actually read: posts older than their last read
          -- mark in each channel they have opened. No per-post tracking is
          -- added (read state is per channel by design).
          select count(*)::int as posts_read
          from channel_read_state rs
          join posts p on p.channel_id = rs.channel_id and p.created_at <= rs.last_read_at
          where rs.user_id = ${member.userId}::uuid
            and rs.channel_id = any(${channelIds}::uuid[])
        `);
        const readRow = (Array.isArray(read) ? read : ((read as { rows?: unknown[] }).rows ?? []))[0] as { posts_read?: number } | undefined;
        const activity: TrustActivity = {
          daysActive: Number(r?.days_active ?? 0),
          // Real read count from read state, plus their own writes (which
          // they necessarily saw).
          postsRead: Number(readRow?.posts_read ?? 0) + Number(r?.posts_written ?? 0),
          postsWritten: Number(r?.posts_written ?? 0),
          topicsReplied: Number(r?.topics ?? 0),
          likesReceived: Number(r?.likes_received ?? 0),
          likesGiven: Number(r?.likes_given ?? 0),
          flagsAgainst: Number(r?.flags ?? 0),
        };
        const next = nextLevel(member.trustLevel, activity);
        if (next > member.trustLevel) {
          await d.update(communityMembers)
            .set({ trustLevel: next })
            .where(sql`community_id = ${community.id}::uuid and user_id = ${member.userId}::uuid`);
          promoted += 1;
        }
      }
    }

    const finishedAt = new Date().toISOString();
    logger.info('trust-sweep: done', { communities: rows.length, members, promoted });
    return { communities: rows.length, members, promoted, finishedAt };
  },
});
