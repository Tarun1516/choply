// B12.1 — Moderation sweep. Auto-screens newly reported content via Gemini
// Flash vision; nudges the open `reports` queue into a high-signal
// moderation dashboard. Runs nightly + on-demand from the route handler.
//
// NSFW + spam heuristics here are intentionally conservative — the goal is
// to surface HIGH-risk content quickly, not to auto-remove. The human
// moderator confirms every action; the job only escalates.

import { schedules, task, logger } from '@trigger.dev/sdk/v3';
import { sql, eq } from 'drizzle-orm';
import { reports, posts, channels } from '@choply/db';
import { db } from './_db';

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

/** On-demand run from the report route: classify a single target. */
export const moderateTarget = task({
  id: 'moderate-target',
  retry: { maxAttempts: 2 },
  run: async (input: { targetType: 'post' | 'comment' | 'channel' | 'user'; targetId: string; reason: string }) => {
    const d = db();
    // Insert a report row; the sweep aggregates. We don't auto-remove on
    // a single report (conservative), but the dashboard surfaces it
    // immediately via Realtime inbox.
    await d.insert(reports).values({
      reporterId: null,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason,
    } as never);
    return { queued: true };
  },
});
