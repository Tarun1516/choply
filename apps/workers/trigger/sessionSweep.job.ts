// FR-3.9 auto-end + crash cleanup + timer firing. Runs every minute:
//   • Sessions whose tasks are ALL done and have been idle ≥30s → ended (auto).
//   • Timers whose fires_at passed → state 'fired' + linked timer-task completes
//     with completed_by='timer' (completion confidence 0.9, docs/09 §4).
//   • Sessions stuck in 'connecting'/'active' with no heartbeat for >2h →
//     aborted (app-kill without End Recipe), so minutes and history stay sane.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { partnerSessions, sessionTimers, sessionTasks } from '@choply/db';
import { db } from './_db';

export const sessionSweep = schedules.task({
  id: 'session-sweep',
  machine: 'small-1x',
  cron: '*/1 * * * *',
  run: async (_payload) => {
    const d = db();
    const now = new Date();

    // 0) Fire due timers (FR-3.8): running timers past fires_at flip to
    //    'fired'; the matching timer-kind task auto-completes so the task
    //    engine advances without user action.
    const fired = await d
      .update(sessionTimers)
      .set({ state: 'fired' })
      .where(and(eq(sessionTimers.state, 'running'), lt(sessionTimers.firesAt, now)))
      .returning({ id: sessionTimers.id, sessionId: sessionTimers.sessionId, label: sessionTimers.label });

    let tasksCompleted = 0;
    for (const t of fired) {
      // Exact linkage first (payload.timerId, FR-3.8); the label LIKE is the
      // legacy fallback for timers created before linkage shipped.
      const byId = await d
        .update(sessionTasks)
        .set({ status: 'completed', completedBy: 'timer', completedAt: now })
        .where(and(
          eq(sessionTasks.sessionId, t.sessionId),
          eq(sessionTasks.kind, 'timer'),
          eq(sessionTasks.status, 'pending'),
          sql`${sessionTasks.payload}->>'timerId' = ${t.id}`,
        ))
        .returning({ taskOrder: sessionTasks.taskOrder });
      tasksCompleted += byId.length;
      if (byId.length > 0) continue;
      const updated = await d
        .update(sessionTasks)
        .set({ status: 'completed', completedBy: 'timer', completedAt: now })
        .where(and(
          eq(sessionTasks.sessionId, t.sessionId),
          eq(sessionTasks.kind, 'timer'),
          eq(sessionTasks.status, 'pending'),
          sql`lower(${sessionTasks.label}) like ${'%' + t.label.toLowerCase().slice(0, 40) + '%'}`,
        ))
        .returning({ taskOrder: sessionTasks.taskOrder });
      tasksCompleted += updated.length;
    }

    // 1) Auto-end: all tasks resolved + idle for the 30s window.
    const doneSessions = await d
      .select({ id: partnerSessions.id })
      .from(partnerSessions)
      .where(
        and(
          or(eq(partnerSessions.state, 'active'), eq(partnerSessions.state, 'connecting')),
          sql`not exists (select 1 from session_tasks st where st.session_id = ${partnerSessions.id} and st.status in ('pending','active'))`,
          lt(partnerSessions.updatedAt, new Date(now.getTime() - 30_000)),
        ),
      )
      .limit(50);

    // 2) Crash cleanup: no update for 2 hours.
    const stale = await d
      .select({ id: partnerSessions.id })
      .from(partnerSessions)
      .where(
        and(
          or(eq(partnerSessions.state, 'active'), eq(partnerSessions.state, 'connecting')),
          lt(partnerSessions.updatedAt, new Date(now.getTime() - 2 * 3600_000)),
        ),
      )
      .limit(50);

    let autoEnded = 0;
    for (const s of doneSessions) {
      await d
        .update(partnerSessions)
        .set({ state: 'ended', endReason: 'auto', endedAt: now, updatedAt: now })
        .where(and(eq(partnerSessions.id, s.id), isNull(partnerSessions.endedAt)));
      autoEnded++;
    }

    let aborted = 0;
    for (const s of stale) {
      await d
        .update(partnerSessions)
        .set({ state: 'ended', endReason: 'error', endedAt: now, updatedAt: now })
        .where(and(eq(partnerSessions.id, s.id), isNull(partnerSessions.endedAt)));
      aborted++;
    }

    return { timersFired: fired.length, timerTasksCompleted: tasksCompleted, autoEnded, aborted };
  },
});
