// FR-4.4 daily budget sweep (06:00 IST-friendly UTC cron): computes each
// user's month-to-date grocery spend from budget_entries against their
// budget_settings cap and inserts ONE inbox_items row (type 'budget_alert')
// when spend crosses the user's alert threshold. Deduped: if an unread/open
// budget_alert for the same month already exists, no new row is written —
// alerts fire at most once per month per user. Read-only on money movement:
// this job only ever notifies (docs/09 §7.3 guardrails).
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, gte, lt } from 'drizzle-orm';
import { budgetEntries, budgetSettings, inboxItems } from '@choply/db';
import { db } from './_db';
import { enqueueNotification } from '../bullmq/queues';

export const budgetSweep = schedules.task({
  id: 'budget-sweep',
  machine: 'small-1x',
  cron: '0 6 * * *',
  run: async () => {
    const d = db();
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const nextMonthStart = new Date(monthStart);
    nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1);

    // Every user who has ever configured a budget — no settings, no alert.
    const settingsRows = await d.select().from(budgetSettings);

    let alerted = 0;
    let deduped = 0;
    const inboxIds: string[] = [];

    for (const settings of settingsRows) {
      const capMinor = settings.monthlyCapMinor != null ? Number(settings.monthlyCapMinor) : null;
      // A sweep without a cap has nothing to compare against; skip silently.
      if (!capMinor || capMinor <= 0) continue;

      // Month-to-date spend across ALL sources (cart checkouts land here via
      // POST /shopping/carts/:id/checkout; manual entries via /budget/entries).
      const spendRows = await d
        .select({ amountMinor: budgetEntries.amountMinor })
        .from(budgetEntries)
        .where(
          and(
            eq(budgetEntries.ownerId, settings.userId),
            gte(budgetEntries.spentAt, monthStart),
            lt(budgetEntries.spentAt, nextMonthStart),
          ),
        );
      const spentMinor = spendRows.reduce((a, r) => a + Number(r.amountMinor), 0);
      const pct = Math.round((spentMinor / capMinor) * 100);
      if (pct < settings.alertPct) continue;

      // Dedupe: one open (unread) budget_alert per user per month — read or
      // actioned alerts don't block a fresh crossing later in the same month.
      const existing = await d.select({ id: inboxItems.id }).from(inboxItems).where(and(
        eq(inboxItems.userId, settings.userId),
        eq(inboxItems.type, 'budget_alert'),
        gte(inboxItems.createdAt, monthStart),
        lt(inboxItems.createdAt, nextMonthStart),
        eq(inboxItems.actionState, 'pending'),
      ));
      if (existing.length > 0) {
        deduped++;
        continue;
      }

      const [row] = await d
        .insert(inboxItems)
        .values({
          userId: settings.userId,
          type: 'budget_alert',
          payload: {
            kind: 'budget_alert',
            month: monthStart.toISOString().slice(0, 7),
            spentMinor,
            monthlyCapMinor: capMinor,
            pct,
            alertPct: settings.alertPct,
          },
          actionState: 'pending',
        })
        .returning({ id: inboxItems.id });
      if (row) {
        inboxIds.push(row.id);
        alerted++;
      }
    }

    if (inboxIds.length > 0) {
      await enqueueNotification({ event: 'budget_alert', inboxIds });
    }
    return { usersChecked: settingsRows.length, alerts: alerted, deduped };
  },
});
