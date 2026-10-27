// Admin console cron (M6 — Enterprise ops). Hourly aggregate of admin
// metrics that the admin console at /workspaces/admin reads. Computes
// total users, total workspaces, MRR (sum of plan prices), partner
// minutes 30d, agent runs 30d. Writes a single eval_history row per
// pass; the admin console reads the most recent.

import { schedules, logger } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { evalHistory } from '@choply/db';
import { db } from './_db';

const PLAN_PRICE_INR: Record<string, number> = {
  free: 0,
  pro: 349,
  ai_pro_plus: 899,
  team: 2499,
  enterprise: 0, // custom
};

export interface AdminConsoleCronOutput {
  asOf: string;
  totalUsers: number;
  totalWorkspaces: number;
  mrrInr: number;
  partnerMinutes30d: number;
  agentRuns30d: number;
}

export const adminConsoleCron = schedules.task({
  id: 'admin-console-cron',
  cron: '0 5 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<AdminConsoleCronOutput> => {
    const d = db();
    const users = await d.execute(sql`select count(*) as n from profiles`);
    const workspaces = await d.execute(sql`select count(*) as n from workspaces where deleted_at is null`);
    const subs = await d.execute(sql`
      select plan_tier, count(*) as n
      from subscriptions
      where status in ('active', 'trialing')
      group by plan_tier
    `);
    const subRows = ((subs as unknown as { rows?: Array<{ plan_tier: string; n: number }> }).rows ?? []);
    const mrrInr = subRows.reduce((acc, r) => acc + (PLAN_PRICE_INR[r.plan_tier] ?? 0) * Number(r.n), 0);
    const minutes = await d.execute(sql`
      select coalesce(sum(uc.partner_minutes_used), 0) as m
      from usage_counters uc
      where uc.period_kind = 'monthly'
        and uc.period_start >= now() - interval '30 days'
    `);
    const runs = await d.execute(sql`
      select count(*) as n
      from agent_runs
      where created_at >= now() - interval '30 days'
    `);

    const totalUsers = Number(((users as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0);
    const totalWorkspaces = Number(((workspaces as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0);
    const partnerMinutes30d = Number(((minutes as unknown as { rows?: Array<{ m: number }> }).rows ?? [])[0]?.m ?? 0);
    const agentRuns30d = Number(((runs as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0);

    await d.insert(evalHistory).values({
      suite: 'admin_kpi',
      passed: 1,
      failed: 0,
      accuracy: null,
      details: { totalUsers, totalWorkspaces, mrrInr, partnerMinutes30d, agentRuns30d, asOf: new Date().toISOString() } as never,
    });
    logger.info('admin-console-cron: snapshot', { totalUsers, totalWorkspaces, mrrInr });
    return {
      asOf: new Date().toISOString(),
      totalUsers,
      totalWorkspaces,
      mrrInr,
      partnerMinutes30d,
      agentRuns30d,
    };
  },
});

export default adminConsoleCron;
