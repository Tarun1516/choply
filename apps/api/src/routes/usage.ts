// Usage endpoints — current cycle counters + history + forecast.

import { Hono } from 'hono';
import { eq, and, desc, gte } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { PLANS, periodStart, periodResetAt } from '@choply/shared';

export const usageRoutes = new Hono<{ Bindings: Env }>();

/** GET /usage — current cycle counters for the caller.
 *  Returns a normalized response with a flat `counters` array (one row per
 *  metered resource) and a top-level `plan` string for the caller's tier. */
usageRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  const plan = PLANS[tier];
  const ps = periodStart('monthly', new Date());
  const pr = periodResetAt('monthly', new Date());
  const [row] = await db
    .select()
    .from(s.usageCounters)
    .where(and(eq(s.usageCounters.userId, user.id), eq(s.usageCounters.periodStart, ps), eq(s.usageCounters.periodKind, 'monthly')));
  const used = {
    imports: row?.importsCount ?? 0,
    voiceNotes: row?.voiceNotesCount ?? 0,
    chatMsgs: row?.chatMsgsCount ?? 0,
    partnerMinutes: row?.partnerMinutesUsed ? Number(row.partnerMinutesUsed) : 0,
    agentRuns: row?.agentRuns ?? {},
    shoppingDrafts: row?.shoppingDraftsCount ?? 0,
    addonMinutes: row?.addonMinutesBalance ? Number(row.addonMinutesBalance) : 0,
  };
  const counters = [
    { key: 'social_imports', used: used.imports, limit: plan.socialImportsPerMonth === -1 ? null : plan.socialImportsPerMonth },
    { key: 'voice_notes', used: used.voiceNotes, limit: plan.voiceNotesPerMonth === -1 ? null : plan.voiceNotesPerMonth },
    { key: 'discovery_msgs_today', used: used.chatMsgs, limit: plan.discoveryMsgsPerDay === -1 ? null : plan.discoveryMsgsPerDay },
    { key: 'partner_minutes', used: used.partnerMinutes, limit: plan.partnerMinutesPerMonth === -1 ? null : plan.partnerMinutesPerMonth },
    { key: 'shopping_drafts', used: used.shoppingDrafts, limit: plan.agentCaps?.shopping === -1 ? null : plan.agentCaps?.shopping ?? 0 },
  ];
  return c.json({
    plan: tier,
    planName: tier,
    counters,
    period: { start: new Date(ps).toISOString(), resetsAt: pr },
  });
});

/** GET /usage/history — last 30 days of import/partner counters. */
usageRoutes.get('/history', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db
    .select({ periodStart: s.usageCounters.periodStart, importsCount: s.usageCounters.importsCount, voiceNotesCount: s.usageCounters.voiceNotesCount, chatMsgsCount: s.usageCounters.chatMsgsCount, partnerMinutesUsed: s.usageCounters.partnerMinutesUsed })
    .from(s.usageCounters)
    .where(and(eq(s.usageCounters.userId, user.id), eq(s.usageCounters.periodKind, 'daily')))
    .orderBy(desc(s.usageCounters.periodStart))
    .limit(30);
  return c.json({ data: rows });
});

/** GET /usage/forecast — projected end-of-cycle usage based on the daily rate.
 *  Returns a `projections` array (one row per metered resource) with the
 *  projected end-of-period value plus the per-day rate. */
usageRoutes.get('/forecast', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  const plan = PLANS[tier];
  const ps = periodStart('monthly', new Date());
  const pr = periodResetAt('monthly', new Date());
  const daily = await db
    .select({ periodStart: s.usageCounters.periodStart, importsCount: s.usageCounters.importsCount, voiceNotesCount: s.usageCounters.voiceNotesCount, chatMsgsCount: s.usageCounters.chatMsgsCount, partnerMinutesUsed: s.usageCounters.partnerMinutesUsed })
    .from(s.usageCounters)
    .where(and(eq(s.usageCounters.userId, user.id), eq(s.usageCounters.periodKind, 'daily'), gte(s.usageCounters.periodStart, ps)))
    .orderBy(s.usageCounters.periodStart);
  const days = daily.length || 1;
  const sum = (sel: (r: typeof daily[number]) => number) => daily.reduce((a, r) => a + sel(r), 0);
  const projections = [
    { key: 'imports', used: sum((r) => r.importsCount ?? 0), limit: plan.socialImportsPerMonth === -1 ? null : plan.socialImportsPerMonth, perDay: sum((r) => r.importsCount ?? 0) / days, projected: Math.round((sum((r) => r.importsCount ?? 0) / days) * 30) },
    { key: 'partner_minutes', used: sum((r) => Number(r.partnerMinutesUsed ?? 0)), limit: plan.partnerMinutesPerMonth === -1 ? null : plan.partnerMinutesPerMonth, perDay: sum((r) => Number(r.partnerMinutesUsed ?? 0)) / days, projected: Math.round((sum((r) => Number(r.partnerMinutesUsed ?? 0)) / days) * 30) },
    { key: 'chat_msgs', used: sum((r) => r.chatMsgsCount ?? 0), limit: plan.discoveryMsgsPerDay === -1 ? null : plan.discoveryMsgsPerDay, perDay: sum((r) => r.chatMsgsCount ?? 0) / days, projected: Math.round((sum((r) => r.chatMsgsCount ?? 0) / days) * 30) },
  ];
  return c.json({
    period: { start: new Date(ps).toISOString(), end: pr },
    projections,
  });
});
