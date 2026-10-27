// Route domain: savings receipt (NF3, new_features.md §9.8) — what the Choply
// loop saved the user in real money, from pantry transactions + cook history.
// The monthly rollup is computed by the savings-sweep worker; POST /refresh
// recomputes the current month on demand (paywall + Home card read-through).
// All money is integer paise-minor, mirroring budget_entries.
import { Hono } from 'hono';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { trackEvent } from '../lib/metrics';
import { renderSavingsPdf } from '../services/pdf';
import { PLANS, ANALYTICS_EVENTS } from '@choply/shared';

export const savingsRoutes = new Hono<{ Bindings: Env }>();

/** Fallback per-meal delivery baseline (₹) for the "vs ordering in" number.
 *  Deliberately conservative; editable per deployment without a release. */
export const DEFAULT_MEAL_ORDERING_INR = 180;

export interface SavingsResult {
  periodStart: string;
  foodSavedMinor: number;
  wasteLostMinor: number;
  mealsCooked: number;
  orderingBaselineMinor: number;
  streakWeeks: number;
  breakdown: Record<string, unknown>;
}

function monthWindow(now: Date, monthsAgo = 0) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsAgo + 1, 1));
  return { start, end, periodStart: start.toISOString().slice(0, 10) };
}

/**
 * Compute one month's savings for a user from ground truth:
 *  - foodSaved: pantry consumption (delta<0, not expiry discards) where the
 *    item was priced — value = price × (|delta| / item quantity), capped at
 *    the item's full price so a consumed fraction can never exceed purchase.
 *  - wasteLost: 'expired_discard' transactions on priced items (the honest
 *    counter-number — never counted as savings).
 *  - mealsCooked: partner sessions that ended in the window.
 * Items without a price are excluded from money totals (counted in breakdown).
 */
export async function computeSavings(
  db: DbClient,
  userId: string,
  now = new Date(),
  monthsAgo = 0,
): Promise<SavingsResult> {
  const { start, end, periodStart } = monthWindow(now, monthsAgo);

  const consumed = await db
    .select({
      delta: s.pantryTransactions.delta,
      reason: s.pantryTransactions.reason,
      priceMinor: s.pantryItems.purchasePriceMinor,
      itemQty: s.pantryItems.quantity,
    })
    .from(s.pantryTransactions)
    .innerJoin(s.pantryItems, eq(s.pantryItems.id, s.pantryTransactions.pantryItemId))
    .where(and(
      eq(s.pantryItems.ownerId, userId),
      gte(s.pantryTransactions.createdAt, start),
      lt(s.pantryTransactions.createdAt, end),
      lt(s.pantryTransactions.delta, '0'),
    ));

  let foodSavedMinor = 0;
  let wasteLostMinor = 0;
  let unpricedCount = 0;
  for (const t of consumed) {
    const price = t.priceMinor ?? null;
    if (price == null || price <= 0) {
      unpricedCount += 1;
      continue;
    }
    const itemQty = Number(t.itemQty) || 0;
    const frac = itemQty > 0 ? Math.min(1, Math.abs(Number(t.delta)) / itemQty) : 1;
    const value = Math.round(price * frac);
    if (t.reason === 'expired_discard') wasteLostMinor += value;
    else foodSavedMinor += value;
  }

  const [cooks] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(s.partnerSessions)
    .where(and(
      eq(s.partnerSessions.ownerId, userId),
      eq(s.partnerSessions.state, 'ended'),
      gte(s.partnerSessions.endedAt, start),
      lt(s.partnerSessions.endedAt, end),
    ));
  const mealsCooked = cooks?.count ?? 0;

  // Streak: longest run of consecutive ISO weeks (within this month) with
  // ≥1 ended session, counted back from the most recent cooked week.
  const weekRows = await db
    .select({ wk: sql<number>`distinct extract(week from ${s.partnerSessions.endedAt})::int` })
    .from(s.partnerSessions)
    .where(and(
      eq(s.partnerSessions.ownerId, userId),
      eq(s.partnerSessions.state, 'ended'),
      gte(s.partnerSessions.endedAt, start),
      lt(s.partnerSessions.endedAt, end),
    ));
  const sorted = [...new Set(weekRows.map((r) => r.wk))].sort((a, b) => b - a);
  let streakWeeks = sorted.length > 0 ? 1 : 0;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i - 1]! - sorted[i]! === 1) streakWeeks += 1;
    else break;
  }

  return {
    periodStart,
    foodSavedMinor,
    wasteLostMinor,
    mealsCooked,
    orderingBaselineMinor: mealsCooked * DEFAULT_MEAL_ORDERING_INR * 100,
    streakWeeks,
    breakdown: { unpricedCount, source: 'pantry_transactions+partner_sessions' },
  };
}

async function upsertSnapshot(db: DbClient, userId: string, r: SavingsResult) {
  await db.insert(s.savingsSnapshots).values({
    userId,
    periodStart: r.periodStart,
    periodKind: 'monthly',
    foodSavedMinor: r.foodSavedMinor,
    wasteLostMinor: r.wasteLostMinor,
    mealsCooked: r.mealsCooked,
    orderingBaselineMinor: r.orderingBaselineMinor,
    streakWeeks: r.streakWeeks,
    breakdown: r.breakdown as never,
  }).onConflictDoUpdate({
    target: [s.savingsSnapshots.userId, s.savingsSnapshots.periodStart, s.savingsSnapshots.periodKind],
    set: {
      foodSavedMinor: r.foodSavedMinor,
      wasteLostMinor: r.wasteLostMinor,
      mealsCooked: r.mealsCooked,
      orderingBaselineMinor: r.orderingBaselineMinor,
      streakWeeks: r.streakWeeks,
      breakdown: r.breakdown as never,
      computedAt: new Date(),
    },
  });
}

function toView(row: typeof s.savingsSnapshots.$inferSelect) {
  return {
    periodStart: row.periodStart,
    foodSavedMinor: row.foodSavedMinor,
    wasteLostMinor: row.wasteLostMinor,
    mealsCooked: row.mealsCooked,
    orderingBaselineMinor: row.orderingBaselineMinor,
    streakWeeks: row.streakWeeks,
    netSavedMinor: row.foodSavedMinor,
    vsOrderingSavedMinor: Math.max(0, row.orderingBaselineMinor - row.foodSavedMinor),
    computedAt: row.computedAt,
  };
}

/** GET /savings?months=N — current month (+ history). History beyond 3 months
 *  and the PDF are Pro-gated; the current-month card is free (the ROI number
 *  sits ON the paywall, so it must be readable there). */
savingsRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const requested = Math.max(1, Math.min(24, Number(c.req.query('months') ?? 1)));
  const months = PLANS[tier].savingsPdfExport ? requested : Math.min(requested, 3);

  const rows = await db.query.savingsSnapshots.findMany({
    where: (ss, { eq }) => eq(ss.userId, user.id),
    orderBy: (ss, { desc }) => [desc(ss.periodStart)],
    limit: months,
  });

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.savingsCardViewed, { months });
  return c.json({ data: rows.map(toView), monthsUnlocked: PLANS[tier].savingsPdfExport ? 24 : 3 });
});

/** POST /savings/refresh — recompute the current month now (idempotent). */
savingsRoutes.post('/refresh', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const result = await computeSavings(db, user.id);
  await upsertSnapshot(db, user.id, result);
  return c.json({ periodStart: result.periodStart, refreshed: true }, 200);
});

/** GET /savings/pdf — Pro-gated receipt PDF (paywall renewal screen CTA). */
savingsRoutes.get('/pdf', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].savingsPdfExport) {
    throw err.entitlementPlan('The savings receipt PDF requires Pro or higher');
  }
  const rows = await db.query.savingsSnapshots.findMany({
    where: (ss, { eq }) => eq(ss.userId, user.id),
    orderBy: (ss, { desc }) => [desc(ss.periodStart)],
    limit: 12,
  });
  if (rows.length === 0) throw err.notFound('No savings history yet — cook a meal first');

  const pdf = renderSavingsPdf(rows.map((r) => ({
    periodStart: r.periodStart,
    foodSavedMinor: r.foodSavedMinor,
    wasteLostMinor: r.wasteLostMinor,
    mealsCooked: r.mealsCooked,
    orderingBaselineMinor: r.orderingBaselineMinor,
  })));
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.savingsPdfExported, {});
  return new Response(pdf as unknown as BodyInit, {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="choply-savings.pdf"' },
  });
});
