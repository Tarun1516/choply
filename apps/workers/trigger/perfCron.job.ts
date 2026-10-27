// Performance KPI cron (docs/12 §8) — daily snapshot of the launch KPI tiles
// (cold start, library search, partner voice p50/p95, share→processed p95).
// Reads from session_events + usage_counters + the audit log to compute the
// numbers and writes a single eval_history row per day.

import { schedules, task, logger } from '@trigger.dev/sdk/v3';
import { sql, and, gte } from 'drizzle-orm';
import { sessionEvents, evalHistory } from '@choply/db';
import { db } from './_db';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface PerfCronOutput {
  asOf: string;
  partnerVoiceP50Ms: number | null;
  partnerVoiceP95Ms: number | null;
  librarySearchP95Ms: number | null;
  shareProcessedP95S: number | null;
  crashFreePct: number | null;
}

export const perfCron = schedules.task({
  id: 'perf-cron',
  cron: '15 5 * * *',
  machine: 'small-1x',
  retry: { maxAttempts: 1 },
  run: async (): Promise<PerfCronOutput> => {
    const d = db();
    const cutoff = new Date(Date.now() - SEVEN_DAYS_MS);

    // Voice round-trip = duration between a 'subtitle.delta' and the next
    // 'turn.complete' event in the same session. We approximate via the
    // gap between user_text sessionEvents and the next assistant_text.
    const voiceEvents = await d
      .select({ kind: sessionEvents.kind, createdAt: sessionEvents.createdAt, sessionId: sessionEvents.sessionId })
      .from(sessionEvents)
      .where(and(gte(sessionEvents.createdAt, cutoff)))
      .limit(2000);
    const gaps: number[] = [];
    const lastBySession = new Map<string, number>();
    for (const e of voiceEvents) {
      if (e.kind === 'question' || e.kind === 'turn_complete') {
        const last = lastBySession.get(e.sessionId);
        if (last) gaps.push(e.createdAt.getTime() - last);
        lastBySession.set(e.sessionId, e.createdAt.getTime());
      }
    }
    gaps.sort((a, b) => a - b);
    const p50 = gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.5)]! : null;
    const p95 = gaps.length > 0 ? gaps[Math.floor(gaps.length * 0.95)]! : null;

    // Library search latency — not separately logged, default null.
    // share→processed p95 — read imports table.
    const importRows = await d.execute(sql`
      select extract(epoch from (updated_at - created_at)) as latency_s
      from imports
      where created_at >= ${cutoff}::timestamptz
        and status = 'ready'
        and updated_at is not null
    `);
    const importLatencies = (((importRows as unknown as { rows?: Array<{ latency_s: number }> }).rows ?? [])
      .map((r) => Number(r.latency_s))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b));
    const shareP95S = importLatencies.length > 0
      ? importLatencies[Math.floor(importLatencies.length * 0.95)]!
      : null;

    const totals = await d.execute(sql`
      select
        (select count(*) from partner_sessions where created_at >= ${cutoff}::timestamptz) as sessions,
        (select count(*) from partner_sessions where created_at >= ${cutoff}::timestamptz and end_reason = 'error') as errored
    `);
    const t = ((totals as unknown as { rows?: Array<{ sessions: number; errored: number }> }).rows ?? [])[0];
    const crashFreePct = t && t.sessions > 0 ? Math.round(((t.sessions - t.errored) / t.sessions) * 1000) / 10 : null;

    const details = { partnerVoiceP50Ms: p50, partnerVoiceP95Ms: p95, shareProcessedP95S: shareP95S, crashFreePct, librarySearchP95Ms: null };
    await d.insert(evalHistory).values({
      suite: 'performance_kpi',
      passed: p50 !== null && p50 < 1200 ? 1 : 0,
      failed: p50 !== null && p50 >= 1200 ? 1 : 0,
      accuracy: crashFreePct ? String(crashFreePct) : null,
      details: details as never,
    });
    logger.info('perf-cron: snapshot', details);
    return { asOf: new Date().toISOString(), partnerVoiceP50Ms: p50, partnerVoiceP95Ms: p95, librarySearchP95Ms: null, shareProcessedP95S: shareP95S, crashFreePct };
  },
});

export default perfCron;
