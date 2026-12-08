// FR-8.2: nightly expiry/expiring-soon sweep → pantry status transitions +
// alerts (inbox) + push via BullMQ fan-out queue.
//   • past-expiry in_stock items → status 'expired'
//   • entering the warning window (default 48h, per-user setting respected by
//     the views layer) → status 'expiring_soon' + ONE alert (deduped: items
//     already 'expiring_soon' don't re-alert on consecutive sweeps)
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, gte, isNull, lt } from 'drizzle-orm';
import { pantryItems, inboxItems, agentSchedules } from '@choply/db';
import { db } from './_db';
import { enqueueNotification } from '../bullmq/queues';

export const expirySweep = schedules.task({
  id: 'expiry-sweep',
  machine: 'small-1x',
  cron: '0 2 * * *',
  run: async () => {
    const d = db();
    const today = new Date().toISOString().slice(0, 10);
    const soon = new Date(Date.now() + 48 * 3600 * 1000).toISOString().slice(0, 10);

    // 1) Expired: any non-deleted item with a past expiry date flips to
    //    'expired' regardless of current status (run_out stays run_out).
    const expired = await d
      .update(pantryItems)
      .set({ status: 'expired', updatedAt: new Date() })
      .where(and(isNull(pantryItems.deletedAt), lt(pantryItems.expiryDate, today)))
      .returning({ id: pantryItems.id });

    // 2) Expiring soon: in_stock items entering the window. Only rows still
    //    marked 'in_stock' alert — the status flip itself dedupes repeats.
    const expiring = await d
      .select({ id: pantryItems.id, ownerId: pantryItems.ownerId, customName: pantryItems.customName, expiryDate: pantryItems.expiryDate })
      .from(pantryItems)
      .where(and(isNull(pantryItems.deletedAt), eq(pantryItems.status, 'in_stock'), gte(pantryItems.expiryDate, today), lt(pantryItems.expiryDate, soon)));

    await d
      .update(pantryItems)
      .set({ status: 'expiring_soon', updatedAt: new Date() })
      .where(and(
        isNull(pantryItems.deletedAt),
        eq(pantryItems.status, 'in_stock'),
        gte(pantryItems.expiryDate, today),
        lt(pantryItems.expiryDate, soon),
      ));

    // NF16 — the expiry alerts are one of the scheduled agents, so a cook who
    // turned them off in agent_schedules does not get the push. The status
    // flip above still happens: the pantry stays honest either way.
    const silenced = await d
      .select({ userId: agentSchedules.userId })
      .from(agentSchedules)
      .where(eq(agentSchedules.expiryAlerts, false));
    const silencedIds = new Set(silenced.map((r) => r.userId));

    const enqueued: string[] = [];
    for (const item of expiring) {
      if (!item.ownerId || silencedIds.has(item.ownerId)) continue;
      const [row] = await d
        .insert(inboxItems)
        .values({
          userId: item.ownerId,
          type: 'pantry_expiring',
          payload: { pantryItemId: item.id, name: item.customName, expiryDate: item.expiryDate },
          actionState: 'pending',
        })
        .returning({ id: inboxItems.id });
      if (row) enqueued.push(row.id);
    }

    if (enqueued.length > 0) {
      await enqueueNotification({ event: 'pantry_expiring', inboxIds: enqueued });
    }
    return { expiredFlipped: expired.length, scanned: expiring.length, alerts: enqueued.length };
  },
});
