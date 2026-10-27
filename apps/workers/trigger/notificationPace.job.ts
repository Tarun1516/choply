// Notification pace — runs every 10 minutes. Scans calendar_reminders
// whose fires_at is in the past and state='scheduled', marks them fired,
// and writes a one-shot inbox item. The actual push delivery still flows
// through pushDispatch.job.ts (which reads inboxItems and hits Expo).

import { schedules, task, logger } from '@trigger.dev/sdk/v3';
import { and, eq, lte } from 'drizzle-orm';
import { calendarReminders, calendarEntries, inboxItems } from '@choply/db';
import { db } from './_db';

export interface NotificationPaceOutput {
  fired: number;
  finishedAt: string;
}

export const notificationPace = schedules.task({
  id: 'notification-pace',
  cron: '*/10 * * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<NotificationPaceOutput> => {
    const d = db();
    const now = new Date();
    const due = await d
      .select({ id: calendarReminders.id, entryId: calendarReminders.entryId, kind: calendarReminders.kind })
      .from(calendarReminders)
      .where(and(lte(calendarReminders.firesAt, now), eq(calendarReminders.state, 'scheduled')))
      .limit(100);
    for (const r of due) {
      const [entry] = await d
        .select({ id: calendarEntries.id, ownerId: calendarEntries.ownerId, recipeId: calendarEntries.recipeId, date: calendarEntries.date, slot: calendarEntries.slot })
        .from(calendarEntries)
        .where(eq(calendarEntries.id, r.entryId));
      if (!entry) continue;
      await d
        .update(calendarReminders)
        .set({ state: 'fired' })
        .where(eq(calendarReminders.id, r.id));
      await d.insert(inboxItems).values({
        userId: entry.ownerId!,
        type: r.kind === 'meal_reminder' ? 'meal_reminder' : r.kind,
        payload: { entryId: entry.id, recipeId: entry.recipeId, date: entry.date, slot: entry.slot } as never,
      });
    }
    logger.info('notification-pace: fired', { fired: due.length });
    return { fired: due.length, finishedAt: now.toISOString() };
  },
});

export default notificationPace;
