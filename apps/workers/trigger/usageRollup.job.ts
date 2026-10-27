// Daily usage rollup (docs/12 §8 KPI tile + retention decisions). Reads the
// current monthly usage_counters for every active user, aggregates to daily
// numbers, and writes a single eval_history row per day. The data drives
// the COGS guard tile and the "users at >80% plan limit" alerts.

import { schedules, task, logger } from '@trigger.dev/sdk/v3';
import { sql } from 'drizzle-orm';
import { evalHistory } from '@choply/db';
import { db } from './_db';

export interface UsageRollupOutput {
  asOf: string;
  activeUsers: number;
  totalPartnerMinutes: number;
  totalAgentRuns: number;
  totalImports: number;
  usersOver80Pct: number;
}

export const usageRollup = schedules.task({
  id: 'usage-rollup',
  cron: '30 0 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<UsageRollupOutput> => {
    const d = db();
    const totals = await d.execute(sql`
      select
        count(*) filter (where uc.imports_count > 0 or uc.partner_minutes_used > 0 or uc.chat_msgs_count > 0) as active_users,
        coalesce(sum(uc.partner_minutes_used), 0) as total_minutes,
        coalesce(sum((uc.agent_runs->>'nutrition')::int), 0) + coalesce(sum((uc.agent_runs->>'budget')::int), 0) + coalesce(sum((uc.agent_runs->>'shopping')::int), 0) + coalesce(sum((uc.agent_runs->>'learning')::int), 0) + coalesce(sum((uc.agent_runs->>'recipe_improvement')::int), 0) + coalesce(sum((uc.agent_runs->>'event_planning')::int), 0) + coalesce(sum((uc.agent_runs->>'kitchen_management')::int), 0) as total_agent_runs,
        coalesce(sum(uc.imports_count), 0) as total_imports
      from usage_counters uc
      where uc.period_kind = 'monthly'
    `);
    const t = ((totals as unknown as { rows?: Array<{ active_users: number; total_minutes: number; total_agent_runs: number; total_imports: number }> }).rows ?? [])[0] ?? { active_users: 0, total_minutes: 0, total_agent_runs: 0, total_imports: 0 };

    // usersOver80Pct — counts users whose monthly import cap or partner
    // minutes are >80% consumed. PLANS lives in @choply/shared but we keep
    // the check simple here (free plan: 30 imports, 30 min).
    const near = await d.execute(sql`
      select count(*) as n
      from usage_counters uc
      where uc.period_kind = 'monthly'
        and (
          (uc.imports_count >= 24) or
          (uc.partner_minutes_used >= 24) or
          (uc.chat_msgs_count >= 12) or
          (uc.voice_notes_count >= 24) or
          (uc.shopping_drafts_count >= 24)
        )
    `);
    const usersOver80Pct = Number(((near as unknown as { rows?: Array<{ n: number }> }).rows ?? [])[0]?.n ?? 0);

    await d.insert(evalHistory).values({
      suite: 'usage_kpi',
      passed: 1,
      failed: 0,
      accuracy: null,
      details: { ...t, usersOver80Pct, asOf: new Date().toISOString() } as never,
    });

    logger.info('usage-rollup: snapshot', t);
    return {
      asOf: new Date().toISOString(),
      activeUsers: Number(t.active_users),
      totalPartnerMinutes: Number(t.total_minutes),
      totalAgentRuns: Number(t.total_agent_runs),
      totalImports: Number(t.total_imports),
      usersOver80Pct,
    };
  },
});

export default usageRollup;
