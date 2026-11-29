// FR-5.2: push fallback for meal reminders (calendar_reminders state
// scheduled → sent) and local-notification hand-off.
// Single entry point (the cron sweep) shares dispatchOne():
//   • task('reminder-dispatch', {reminderId}) — targeted, from API routes
//   • schedules.task('reminder-dispatch-sweep') — cron every 5 min sweeps due
import { schedules } from '@trigger.dev/sdk/v3';
import { eq, lte, and } from 'drizzle-orm';
import { calendarReminders, calendarEntries, inboxItems } from '@choply/db';
import { db } from './_db';
import { trackEvent, ANALYTICS_EVENTS } from '@choply/shared';

async function dispatchOne(d: ReturnType<typeof db>, reminderId: string): Promise<boolean> {
  // Claim exactly once: the targeted task and the 5-min cron can both see the
  // same due row. A conditional UPDATE scheduled→sent is the atomic claim —
  // only the caller that flips the row proceeds to the inbox write.
  const [claimed] = await d
    .update(calendarReminders)
    .set({ state: 'sent' })
    .where(and(eq(calendarReminders.id, reminderId), eq(calendarReminders.state, 'scheduled')))
    .returning({ id: calendarReminders.id, entryId: calendarReminders.entryId });
  if (!claimed) return false;

  try {
    const [entry] = await d
      .select({ ownerId: calendarEntries.ownerId })
      .from(calendarEntries)
      .where(eq(calendarEntries.id, claimed.entryId));

    if (entry?.ownerId) {
      // Inbox row (pushSent=false) — the push-dispatch cron fans out to devices.
      await d.insert(inboxItems).values({
        userId: entry.ownerId,
        type: 'meal_reminder',
        payload: { reminderId: claimed.id },
        actionState: 'pending',
      });
      // PRD §11 reminder_fired — the durable "the reminder actually fired" signal.
      trackEvent(process.env, entry.ownerId, ANALYTICS_EVENTS.reminderFired, {
        entryId: claimed.entryId,
        kind: 'meal_reminder',
      });
    }
    return true;
  } catch (e) {
    // The notification never landed — hand the row back so the next sweep
    // retries instead of silently losing the reminder.
    await d.update(calendarReminders).set({ state: 'scheduled' }).where(eq(calendarReminders.id, claimed.id));
    console.error('[reminderDispatch] send failed, requeued', claimed.id, e);
    return false;
  }
}

export const reminderDispatchSweep = schedules.task({
  id: 'reminder-dispatch-sweep',
  machine: 'small-1x',
  cron: '*/5 * * * *',
  run: async (_payload) => {
    const d = db();
    // Cron sweep: everything due now still marked scheduled. dispatchOne
    // flips state → sent, so the next pass never double-sends.
    const due = await d
      .select({ id: calendarReminders.id })
      .from(calendarReminders)
      .where(and(eq(calendarReminders.state, 'scheduled'), lte(calendarReminders.firesAt, new Date())))
      .limit(200);

    let dispatched = 0;
    for (const r of due) {
      if (await dispatchOne(d, r.id)) dispatched++;
    }
    return { scanned: due.length, dispatched };
  },
});
