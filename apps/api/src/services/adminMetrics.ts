// Admin metrics aggregator (M6). Reads from plans + subscriptions + usage_counters
// to populate the console dashboard. The numbers must equal what a finance
// export would produce; do not invent convenience counters.
import { sql, gte } from 'drizzle-orm';
import { PLANS, PRICING, type PlanTier } from '@choply/shared';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { periodStart } from '@choply/shared';

export interface AdminMetrics {
  totalUsers: number;
  totalWorkspaces: number;
  activeSubscriptions: number;
  mrrInr: number; // monthly recurring revenue in INR
  partnerMinutes30d: number;
  agentRuns30d: number;
  plansByTier: Record<PlanTier, number>;
  generatedAt: string;
}

const WINDOW_DAYS = 30;

/** Aggregate the headline numbers in one DB round-trip family. */
export async function getAdminMetrics(db: DbClient): Promise<AdminMetrics> {
  const [usersRow] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(s.profiles)
    .where(sql`${s.profiles.purgeAt} is null`);

  const [workspacesRow] = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(s.workspaces)
    .where(sql`${s.workspaces.deletedAt} is null`);

  const subs = await db
    .select({ planTier: s.subscriptions.planTier, status: s.subscriptions.status, term: s.subscriptions.term })
    .from(s.subscriptions)
    .where(sql`${s.subscriptions.status} in ('active','trialing')`);

  const plansByTier: Record<PlanTier, number> = {
    free: 0,
    pro: 0,
    ai_pro_plus: 0,
    team: 0,
    enterprise: 0,
  };
  let mrrInr = 0;
  for (const sub of subs) {
    const tier = sub.planTier as PlanTier;
    if (tier in plansByTier) plansByTier[tier] += 1;
    if (sub.status !== 'active') continue;
    const price = PRICING[tier];
    if (!price) continue;
    const monthly = sub.term === 'yearly' ? Math.round(price.yearlyInr / 12) : price.monthlyInr;
    mrrInr += monthly;
  }

  // Past 30 days of usage. usage_counters is one row per (user, periodStart)
  // so we sum across rows whose periodStart is within the window.
  const cutoff = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
  const partnerAgg = await db
    .select({ total: sql<string>`coalesce(sum(${s.usageCounters.partnerMinutesUsed}), 0)` })
    .from(s.usageCounters)
    .where(gte(s.usageCounters.periodStart, cutoff));

  const agentRunsAgg = await db
    .select({ total: sql<string>`coalesce(sum(jsonb_array_length(jsonb_object_keys(${s.usageCounters.agentRuns})::text::jsonb)), 0)` })
    .from(s.usageCounters)
    .where(gte(s.usageCounters.periodStart, cutoff));

  return {
    totalUsers: Number(usersRow?.c ?? 0),
    totalWorkspaces: Number(workspacesRow?.c ?? 0),
    activeSubscriptions: subs.length,
    mrrInr,
    partnerMinutes30d: Math.round(Number(partnerAgg[0]?.total ?? 0)),
    agentRuns30d: Math.round(Number(agentRunsAgg[0]?.total ?? 0)),
    plansByTier,
    generatedAt: new Date().toISOString(),
  };
}

/** Tiny convenience for tests / scripts that just want the timestamp. */
export function metricsWindowStart() {
  return new Date(Date.now() - WINDOW_DAYS * 86_400_000);
}

// Keep the import live so future readers see how periodStart is used.
void periodStart;
void PLANS;
