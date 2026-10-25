// Priority 3: billing lifecycle sweep.
//   • past_due after its grace window → expired (access revoked)
//   • active/trialing past current_period_end → expired (missed webhook)
//   • past_due inside the final 24h of grace → one day-2 reminder
// Runs hourly; every transition is conditional so overlapping runs are safe.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, inArray, isNull, lte, or } from 'drizzle-orm';
import { inboxItems, subscriptions } from '@choply/db';
import { db } from './_db';
import { enqueueNotification } from '../bullmq/queues';

export const billingDunningSweep = schedules.task({
  id: 'billing-dunning-sweep',
  machine: 'small-1x',
  cron: '0 * * * *',
  run: async () => {
    const d = db();
    const now = new Date();

    const graceExpired = await d
      .update(subscriptions)
      .set({
        status: 'expired',
        gracePeriodEndsAt: null,
        graceReminderSentAt: null,
        updatedAt: now,
      })
      .where(and(
        eq(subscriptions.status, 'past_due'),
        or(isNull(subscriptions.gracePeriodEndsAt), lte(subscriptions.gracePeriodEndsAt, now)),
      ))
      .returning({ id: subscriptions.id });

    const periodExpired = await d
      .update(subscriptions)
      .set({
        status: 'expired',
        gracePeriodEndsAt: null,
        graceReminderSentAt: null,
        updatedAt: now,
      })
      .where(and(
        inArray(subscriptions.status, ['active', 'trialing']),
        lte(subscriptions.currentPeriodEnd, now),
      ))
      .returning({ id: subscriptions.id });

    const reminderWindowEnd = new Date(now.getTime() + 24 * 3600 * 1000);
    const due = await d
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(and(
        eq(subscriptions.status, 'past_due'),
        isNull(subscriptions.graceReminderSentAt),
        lte(subscriptions.gracePeriodEndsAt, reminderWindowEnd),
      ))
      .limit(200);

    const enqueued: string[] = [];
    for (const row of due) {
      const [claimed] = await d
        .update(subscriptions)
        .set({ graceReminderSentAt: now, updatedAt: now })
        .where(and(
          eq(subscriptions.id, row.id),
          eq(subscriptions.status, 'past_due'),
          isNull(subscriptions.graceReminderSentAt),
        ))
        .returning({
          userId: subscriptions.userId,
          planTier: subscriptions.planTier,
          currentPeriodEnd: subscriptions.currentPeriodEnd,
          gracePeriodEndsAt: subscriptions.gracePeriodEndsAt,
        });
      if (!claimed?.userId) continue;

      try {
        const [inbox] = await d
          .insert(inboxItems)
          .values({
            userId: claimed.userId,
            type: 'subscription_expiring',
            payload: {
              planTier: claimed.planTier,
              currentPeriodEnd: claimed.currentPeriodEnd?.toISOString() ?? null,
              gracePeriodEndsAt: claimed.gracePeriodEndsAt?.toISOString() ?? null,
              reminder: 'day_2',
            },
            actionState: 'pending',
          })
          .returning({ id: inboxItems.id });
        if (inbox) enqueued.push(inbox.id);
      } catch (e) {
        await d
          .update(subscriptions)
          .set({ graceReminderSentAt: null })
          .where(eq(subscriptions.id, row.id));
        console.error('[billingDunningSweep] reminder failed, unclaimed', row.id, e);
      }
    }

    if (enqueued.length > 0) {
      await enqueueNotification({ event: 'subscription_expiring', inboxIds: enqueued });
    }

    return {
      graceExpired: graceExpired.length,
      periodExpired: periodExpired.length,
      reminders: enqueued.length,
    };
  },
});
