// Partner metering — quota-burn accounting and team pooling (changes.md §2, §6).
//
// Two different numbers live here and must never be conflated:
//   • quota UNITS   — what the plan counts; charged as realMinutes × burnRate
//   • real minutes  — wall-clock cooking time
// A continuous session burns 1.6 quota units per real minute, ondemand 0.7.
// That is what keeps the margin ceiling identical across capture modes.
import { and, eq, sql } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import {
  PLANS,
  FREE_VISION_TRIAL_MINUTES,
  PARTNER_COST,
  periodStart,
  quotaBurnFor,
  type FrameMode,
  type PlanTier,
} from '@choply/shared';
import { err } from '../middleware/errors';
import { consumePartnerMinutes } from './billingService';

export interface PartnerBudget {
  tier: PlanTier;
  /** Total quota units available this period, -1 = unlimited*. */
  quotaCap: number;
  /** Quota units already consumed this period (pooled for Team). */
  quotaUsed: number;
  /** Quota units left, -1 = unlimited*. */
  quotaRemaining: number;
  /** Add-on minutes credited this period. */
  addonMinutes: number;
  /** True when the cap is pooled across workspace seats. */
  pooled: boolean;
  /** Seats included in the pool (Team only). */
  seats: number;
  unlimited: boolean;
}

/** Add-on minute balance for the current month (quota units). */
export async function addonMinutesFor(db: DbClient, userId: string): Promise<number> {
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, userId), eq(u.periodKind, 'monthly')),
    columns: { addonMinutesBalance: true },
  });
  return Number(row?.addonMinutesBalance ?? 0);
}

/**
 * Resolve the caller's partner-minute budget.
 *
 * Team pooling (changes.md §2): the cap is `per-seat × seats`, and usage is
 * summed across every member of the workspace — so a family or kitchen shares
 * one pool instead of each seat getting a silo. Personal scope uses the
 * caller's own counter.
 */
export async function resolvePartnerBudget(
  db: DbClient,
  userId: string,
  tier: PlanTier,
  workspaceId?: string | null,
): Promise<PartnerBudget> {
  const perSeat = PLANS[tier].partnerMinutesPerMonth;
  const addon = await addonMinutesFor(db, userId);

  if (tier === 'team' && workspaceId) {
    const ws = await db.query.workspaces.findFirst({
      where: (w, { eq }) => eq(w.id, workspaceId),
      columns: { seatsIncluded: true },
    });
    const seats = Math.max(1, ws?.seatsIncluded ?? 1);
    const cap = perSeat * seats;
    const used = await pooledMinutesUsed(db, workspaceId);
    return {
      tier,
      quotaCap: cap + addon,
      quotaUsed: used,
      quotaRemaining: Math.max(0, cap + addon - used),
      addonMinutes: addon,
      pooled: true,
      seats,
      unlimited: false,
    };
  }

  const unlimited = perSeat === -1;
  const used = await minutesUsedFor(db, userId);
  return {
    tier,
    quotaCap: unlimited ? -1 : perSeat + addon,
    quotaUsed: used,
    quotaRemaining: unlimited ? -1 : Math.max(0, perSeat + addon - used),
    addonMinutes: addon,
    pooled: false,
    seats: 0,
    unlimited,
  };
}

async function minutesUsedFor(db: DbClient, userId: string): Promise<number> {
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, userId), eq(u.periodKind, 'monthly')),
    columns: { partnerMinutesUsed: true },
  });
  return Number(row?.partnerMinutesUsed ?? 0);
}

/** Sum of partnerMinutesUsed across every member of a workspace this month. */
async function pooledMinutesUsed(db: DbClient, workspaceId: string): Promise<number> {
  const members = await db.query.workspaceMembers.findMany({
    where: (m, { eq }) => eq(m.workspaceId, workspaceId),
    columns: { userId: true },
  });
  if (members.length === 0) return 0;
  const rows = await db.query.usageCounters.findMany({
    where: (u, { and, inArray, eq }) =>
      and(inArray(u.userId, members.map((m) => m.userId)), eq(u.periodKind, 'monthly')),
    columns: { partnerMinutesUsed: true },
  });
  return rows.reduce((sum, r) => sum + Number(r.partnerMinutesUsed ?? 0), 0);
}

/**
 * Charge quota for `realMinutes` of cooking in `mode`.
 *
 * The plan counter stores QUOTA UNITS. Because a Team pool is shared, the
 * caller's own counter can be below the pooled total; the effective per-user
 * ceiling is therefore `poolCap − (pooledUsed − myUsed)`, which keeps the
 * existing atomic per-user gate intact while honouring the pool.
 */
export async function consumePartnerQuota(
  db: DbClient,
  userId: string,
  budget: PartnerBudget,
  realMinutes: number,
  mode: FrameMode,
  upgradePlan?: PlanTier,
): Promise<{ quotaUsed: number; quotaCharged: number; exhausted: boolean; burnRate: number }> {
  const burnRate = quotaBurnFor(mode);
  const charge = Number((Math.max(0, realMinutes) * burnRate).toFixed(2));

  if (budget.unlimited) {
    // Unlimited* tiers: still record consumption for fair-use reporting, but
    // never refuse the door.
    await bumpUncapped(db, userId, charge);
    const used = (await minutesUsedFor(db, userId)) + charge;
    return { quotaUsed: used, quotaCharged: charge, exhausted: false, burnRate };
  }

  let effectiveCap = budget.quotaCap;
  if (budget.pooled) {
    const mine = await minutesUsedFor(db, userId);
    const others = Math.max(0, budget.quotaUsed - mine);
    effectiveCap = Math.max(0, budget.quotaCap - others);
  }

  const res = await consumePartnerMinutes(db, userId, effectiveCap, charge, upgradePlan);
  return { quotaUsed: res.used, quotaCharged: charge, exhausted: res.exhausted, burnRate };
}

/**
 * Settle the 1-unit reserve taken at session create.
 *
 * Session create charges one quota unit up-front so a zero-balance caller
 * cannot connect (fail-closed at the door). Heartbeats charge real elapsed
 * minutes separately and accumulate them in `partner_sessions.minutes_consumed`
 * (which starts at 0, after the reserve). On end, whatever part of the reserve
 * the heartbeats did not already cover is returned to the counter:
 *
 *   refund = max(0, 1 - minutesConsumed)
 *
 * A zero-length session gets its minute back (it used to burn one of a Free
 * cook's five minutes forever); a session that ran even a few seconds keeps
 * paying for the reserve. The refund is a single guarded decrement, so it can
 * never take the counter below zero.
 */
export async function settlePartnerSessionReserve(
  db: DbClient,
  userId: string,
  minutesConsumed: number,
): Promise<number> {
  const refund = Math.max(0, Math.min(1, 1 - minutesConsumed));
  if (refund <= 0) return 0;
  const key = s.usageCounters.partnerMinutesUsed;
  const start = periodStart('monthly');
  await db
    .update(s.usageCounters)
    .set({ partnerMinutesUsed: sql`greatest(0, ${key} - ${refund.toFixed(2)})` } as never)
    .where(
      and(
        eq(s.usageCounters.userId, userId),
        eq(s.usageCounters.periodStart, start),
        eq(s.usageCounters.periodKind, 'monthly'),
      ),
    );
  return refund;
}

/** Unconditional counter bump (unlimited tiers). */
async function bumpUncapped(db: DbClient, userId: string, amount: number): Promise<void> {  const start = periodStart('monthly');
  const key = s.usageCounters.partnerMinutesUsed;
  await db
    .insert(s.usageCounters)
    .values({ userId, periodKind: 'monthly', periodStart: start, partnerMinutesUsed: amount.toFixed(2) } as never)
    .onConflictDoUpdate({
      target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
      set: { partnerMinutesUsed: sql`${key} + ${amount.toFixed(2)}` },
    });
}

/**
 * Free-tier vision trial gate (changes.md §2).
 *
 * Free's `visionMode` stays `trial`, but the trial is the FIRST 2 of its 5
 * minutes — one cap, not a separate allowance. Returns true when camera
 * features are still permitted.
 */
export async function visionTrialAvailable(db: DbClient, userId: string, tier: PlanTier): Promise<boolean> {
  const mode = PLANS[tier].visionMode;
  if (mode === 'none') return false;
  if (mode !== 'trial') return true;
  const used = await minutesUsedFor(db, userId);
  return used < FREE_VISION_TRIAL_MINUTES;
}

/** Throw the standard entitlement error when a Free cook's vision trial is spent. */
export async function assertVisionEntitled(db: DbClient, userId: string, tier: PlanTier): Promise<void> {
  const mode = PLANS[tier].visionMode;
  if (mode === 'none') {
    throw err.entitlementPlan('Camera (vision) is not available on this plan');
  }
  if (mode === 'trial' && !(await visionTrialAvailable(db, userId, tier))) {
    throw err.entitlementPlan(
      `Your camera trial is the first ${FREE_VISION_TRIAL_MINUTES} minutes of partner time — ` +
        'upgrade to Pro for camera guidance on every cook',
    );
  }
}

/** User-facing projection of what a mode buys from the remaining quota. */
export function quotaProjection(budget: PartnerBudget, mode: FrameMode) {
  const burnRate = quotaBurnFor(mode);
  if (budget.unlimited) {
    return { quotaRemaining: -1, quotaBurnRate: burnRate, estimatedRealMinutesRemaining: -1 };
  }
  return {
    quotaRemaining: budget.quotaRemaining,
    quotaBurnRate: burnRate,
    estimatedRealMinutesRemaining: Math.max(0, Math.floor(budget.quotaRemaining / burnRate)),
  };
}

/** Cost in INR of `realMinutes` in `mode` — for the session costUsd audit. */
export function inrCostOf(realMinutes: number, mode: FrameMode): number {
  return Number((Math.max(0, realMinutes) * PARTNER_COST[mode].inrPerMin).toFixed(2));
}
