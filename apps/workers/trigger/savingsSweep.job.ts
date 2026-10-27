// NF3 savings receipt + B2 dish costing — monthly rollup sweep (new_features.md).
// Cron: 1st of each month at 03:10 IST-ish (03:40 UTC) over the PREVIOUS month.
//  - savings_snapshots: per-user food-saved / waste / meals / vs-ordering, from
//    priced pantry transactions + ended partner sessions (same math as the
//    API's POST /savings/refresh — kept in sync via the shared constant).
//  - dish_cost_snapshots: per-workspace × per-recipe cost from session-driven
//    pantry decrements (pantry_transactions.ref_id = session id, reason
//    'cooked'); items without a price are excluded and counted, never zeroed.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import {
  pantryItems,
  pantryTransactions,
  partnerSessions,
  savingsSnapshots,
  dishCostSnapshots,
} from '@choply/db';
import { db } from './_db';

/** Per-meal delivery baseline (₹) — MUST match apps/api savings route. */
const DEFAULT_MEAL_ORDERING_INR = 180;

function monthWindow(now: Date, monthsAgo: number) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo + 1, 1));
  return { start, end, periodStart: start.toISOString().slice(0, 10) };
}

export const savingsSweep = schedules.task({
  id: 'savings-sweep',
  machine: 'small-1x',
  cron: '40 3 1 * *',
  run: async () => {
    const d = db();
    const now = new Date();
    const { start, end, periodStart } = monthWindow(now, 1); // previous month

    // Distinct users with any activity in the window (pantry consumption or a
    // cook) — the sweep never snapshots dormant accounts.
    const active = await d
      .select({ userId: pantryTransactions.actorId })
      .from(pantryTransactions)
      .where(and(gte(pantryTransactions.createdAt, start), lt(pantryTransactions.createdAt, end)))
      .groupBy(pantryTransactions.actorId);
    const cooks = await d
      .select({ userId: partnerSessions.ownerId })
      .from(partnerSessions)
      .where(and(
        eq(partnerSessions.state, 'ended'),
        gte(partnerSessions.endedAt, start),
        lt(partnerSessions.endedAt, end),
      ))
      .groupBy(partnerSessions.ownerId);

    const userIds = [...new Set([...active, ...cooks].map((r) => r.userId).filter((x): x is string => Boolean(x)))];

    let snapshots = 0;
    for (const userId of userIds) {
      const tx = await d
        .select({
          delta: pantryTransactions.delta,
          reason: pantryTransactions.reason,
          priceMinor: pantryItems.purchasePriceMinor,
          itemQty: pantryItems.quantity,
        })
        .from(pantryTransactions)
        .innerJoin(pantryItems, eq(pantryItems.id, pantryTransactions.pantryItemId))
        .where(and(
          eq(pantryItems.ownerId, userId),
          gte(pantryTransactions.createdAt, start),
          lt(pantryTransactions.createdAt, end),
          lt(pantryTransactions.delta, '0'),
        ));

      let foodSavedMinor = 0;
      let wasteLostMinor = 0;
      let unpricedCount = 0;
      for (const t of tx) {
        const price = t.priceMinor ?? null;
        if (price == null || price <= 0) { unpricedCount += 1; continue; }
        const itemQty = Number(t.itemQty) || 0;
        const frac = itemQty > 0 ? Math.min(1, Math.abs(Number(t.delta)) / itemQty) : 1;
        const value = Math.round(price * frac);
        if (t.reason === 'expired_discard') wasteLostMinor += value;
        else foodSavedMinor += value;
      }

      const [cooks_] = await d
        .select({ count: sql<number>`count(*)::int` })
        .from(partnerSessions)
        .where(and(
          eq(partnerSessions.ownerId, userId),
          eq(partnerSessions.state, 'ended'),
          gte(partnerSessions.endedAt, start),
          lt(partnerSessions.endedAt, end),
        ));
      const mealsCooked = cooks_?.count ?? 0;

      await d.insert(savingsSnapshots).values({
        userId,
        periodStart,
        periodKind: 'monthly',
        foodSavedMinor,
        wasteLostMinor,
        mealsCooked,
        orderingBaselineMinor: mealsCooked * DEFAULT_MEAL_ORDERING_INR * 100,
        streakWeeks: 0, // streaks are computed on read by the API (week-window dependent)
        breakdown: { unpricedCount, source: 'savings-sweep' },
      }).onConflictDoUpdate({
        target: [savingsSnapshots.userId, savingsSnapshots.periodStart, savingsSnapshots.periodKind],
        set: {
          foodSavedMinor,
          wasteLostMinor,
          mealsCooked,
          orderingBaselineMinor: mealsCooked * DEFAULT_MEAL_ORDERING_INR * 100,
          breakdown: { unpricedCount, source: 'savings-sweep' },
          computedAt: new Date(),
        },
      });
      snapshots += 1;
    }

    // ── B2 dish costs: workspace sessions with session-driven decrements ──
    const sessionTx = await d
      .select({
        sessionId: pantryTransactions.refId,
        delta: pantryTransactions.delta,
        priceMinor: pantryItems.purchasePriceMinor,
        itemQty: pantryItems.quantity,
      })
      .from(pantryTransactions)
      .innerJoin(pantryItems, eq(pantryItems.id, pantryTransactions.pantryItemId))
      .where(and(
        eq(pantryTransactions.reason, 'cooked'),
        gte(pantryTransactions.createdAt, start),
        lt(pantryTransactions.createdAt, end),
      ));

    // Resolve each touched session's (workspaceId, recipeId) once.
    const sessionIds = [...new Set(sessionTx.map((t) => t.sessionId).filter((x): x is string => Boolean(x)))];
    const sessionMeta = new Map<string, { workspaceId: string | null; recipeId: string }>();
    for (const sid of sessionIds) {
      const [row] = await d
        .select({ workspaceId: partnerSessions.workspaceId, recipeId: partnerSessions.recipeId })
        .from(partnerSessions)
        .where(eq(partnerSessions.id, sid));
      if (row?.workspaceId) sessionMeta.set(sid, { workspaceId: row.workspaceId, recipeId: row.recipeId });
    }

    const agg = new Map<string, { costMinor: number; wasteMinor: number; unpriced: number; sessions: Set<string> }>();
    for (const t of sessionTx) {
      if (!t.sessionId) continue;
      const meta = sessionMeta.get(t.sessionId);
      if (!meta) continue;
      const key = `${meta.workspaceId}:${meta.recipeId}`;
      const bucket = agg.get(key) ?? { costMinor: 0, wasteMinor: 0, unpriced: 0, sessions: new Set<string>() };
      if (t.priceMinor != null && t.priceMinor > 0) {
        const itemQty = Number(t.itemQty) || 0;
        const frac = itemQty > 0 ? Math.min(1, Math.abs(Number(t.delta)) / itemQty) : 1;
        bucket.costMinor += Math.round(t.priceMinor * frac);
      } else {
        bucket.unpriced += 1;
      }
      bucket.sessions.add(t.sessionId);
      agg.set(key, bucket);
    }

    let dishRows = 0;
    for (const [key, bucket] of agg) {
      const [workspaceId, recipeId] = key.split(':') as [string, string];
      await d.insert(dishCostSnapshots).values({
        workspaceId,
        recipeId,
        periodStart,
        costMinor: bucket.costMinor,
        servings: 0, // servings live per-calendar-entry; cost is consumption-derived
        wasteMinor: bucket.wasteMinor,
        unpricedCount: bucket.unpriced,
        sessionCount: bucket.sessions.size,
      }).onConflictDoUpdate({
        target: [dishCostSnapshots.workspaceId, dishCostSnapshots.recipeId, dishCostSnapshots.periodStart],
        set: {
          costMinor: bucket.costMinor,
          unpricedCount: bucket.unpriced,
          sessionCount: bucket.sessions.size,
          computedAt: new Date(),
        },
      });
      dishRows += 1;
    }

    return { users: userIds.length, savingsSnapshots: snapshots, dishCostRows: dishRows, periodStart };
  },
});
