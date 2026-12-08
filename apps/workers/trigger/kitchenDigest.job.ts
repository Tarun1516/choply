// NF16 — scheduled kitchen agents: the weekly "what to cook" digest.
//
// Runs daily so each cook's digest can land on their own chosen weekday
// (agent_schedules.digest_weekday). The digest is built from what the cook
// already has: pantry items about to expire, and library recipes that have not
// been cooked recently, inside a prep-time budget. No model call — a weekly
// nudge must not fail when Gemini is down, and "these three are about to go
// off" is a fact, not a judgement.
import { schedules } from '@trigger.dev/sdk/v3';
import { and, eq, gte, inArray, isNull, lt, ne } from 'drizzle-orm';
import { agentSchedules, calendarEntries, inboxItems, pantryItems, recipes } from '@choply/db';
import { db } from './_db';
import { enqueueNotification } from '../bullmq/queues';

/** Prep-time budget for the digest picks, in minutes. */
const PREP_BUDGET_MIN = 45;
/** How many dishes the digest suggests. */
const PICKS = 3;
/** A dish cooked within this window is "recent" and gets skipped. */
const RECENT_DAYS = 14;

function isoDay(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export const kitchenDigest = schedules.task({
  id: 'kitchen-digest',
  machine: 'small-1x',
  cron: '0 4 * * *',
  run: async () => {
    const d = db();
    const weekday = new Date().getUTCDay();
    const today = isoDay();
    const soon = isoDay(5);
    const recentCutoff = isoDay(-RECENT_DAYS);

    // Users with an explicit schedule row for today, plus everyone without a
    // row (default: Sunday). The absence of a row must not mean silence —
    // most cooks never open the settings screen.
    const configured = await d
      .select({ userId: agentSchedules.userId })
      .from(agentSchedules)
      .where(and(eq(agentSchedules.weeklyDigest, true), eq(agentSchedules.digestWeekday, weekday)));
    const optedOut = await d
      .select({ userId: agentSchedules.userId })
      .from(agentSchedules)
      .where(eq(agentSchedules.weeklyDigest, false));
    const configuredIds = new Set(configured.map((r) => r.userId));
    const optedOutIds = new Set(optedOut.map((r) => r.userId));

    const targets = new Set<string>(configuredIds);
    if (weekday === 0) {
      const owners = await d.selectDistinct({ id: recipes.ownerId }).from(recipes);
      for (const row of owners) {
        if (!row.id || configuredIds.has(row.id) || optedOutIds.has(row.id)) continue;
        targets.add(row.id);
      }
    }

    const delivered: string[] = [];
    for (const userId of targets) {
      // 1) What is about to go off — the reason the digest exists.
      const expiring = await d
        .select({ name: pantryItems.customName, expiryDate: pantryItems.expiryDate })
        .from(pantryItems)
        .where(
          and(
            eq(pantryItems.ownerId, userId),
            isNull(pantryItems.deletedAt),
            gte(pantryItems.expiryDate, today),
            lt(pantryItems.expiryDate, soon),
          ),
        )
        .limit(5);

      // 2) What has not been cooked lately, inside the prep budget.
      const recent = await d
        .select({ recipeId: calendarEntries.recipeId })
        .from(calendarEntries)
        .where(
          and(
            eq(calendarEntries.ownerId, userId),
            eq(calendarEntries.cooked, true),
            gte(calendarEntries.date, recentCutoff),
          ),
        );
      const recentIds = new Set(recent.map((r) => r.recipeId).filter((id): id is string => !!id));

      const candidates = await d
        .select({
          id: recipes.id,
          title: recipes.title,
          prepMinutes: recipes.prepMinutes,
          cookMinutes: recipes.cookMinutes,
        })
        .from(recipes)
        .where(and(eq(recipes.ownerId, userId), isNull(recipes.deletedAt), ne(recipes.sourceType, 'draft')))
        .limit(40);

      const picks = candidates
        .filter((r) => (r.prepMinutes ?? 30) + (r.cookMinutes ?? 30) <= PREP_BUDGET_MIN)
        .filter((r) => !recentIds.has(r.id))
        .slice(0, PICKS)
        .map((r) => ({ recipeId: r.id, title: r.title, prepMinutes: r.prepMinutes }));

      if (expiring.length === 0 && picks.length === 0) continue;

      const [row] = await d
        .insert(inboxItems)
        .values({
          userId,
          type: 'weekly_digest',
          payload: {
            weekOf: today,
            expiring: expiring.map((e) => ({ name: e.name, expiryDate: e.expiryDate })),
            picks,
          },
          actionState: 'pending',
        })
        .returning({ id: inboxItems.id });
      if (row) delivered.push(row.id);
    }

    if (delivered.length > 0) {
      await enqueueNotification({ event: 'weekly_digest', inboxIds: delivered });
    }
    if (configuredIds.size > 0) {
      await d
        .update(agentSchedules)
        .set({ lastRunAt: new Date() })
        .where(inArray(agentSchedules.userId, [...configuredIds]));
    }

    return { weekday, users: targets.size, digests: delivered.length };
  },
});
