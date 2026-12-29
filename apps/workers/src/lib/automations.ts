// Scheduled routines: find what is due, build each card, tell the cook once.
// This runs with the service role, so row level security does not protect it:
// every read is scoped by user id, and workspace scope is re-checked here.
import { and, eq, gte, inArray } from 'drizzle-orm';
import {
  approveCard, automationRoutines, inboxItems, loadAutomationContext, saveCard, subscriptions, workspaceMembers, type DbClient,
} from '@choply/db';
import { ROUTINES, canAutoApply, expandMeals, isDue, localDate, type CardAction, type RoutineKind } from '@choply/shared';

export async function runDueRoutines(db: DbClient, now: Date = new Date()) {
  // "Already ran today" is the cook's local day, so isDue decides it, not SQL.
  const rows = await db.select().from(automationRoutines).where(eq(automationRoutines.enabled, true));
  const inboxIds: string[] = [];
  let cards = 0;

  for (const row of rows) {
    const info = ROUTINES.find((r) => r.kind === row.kind);
    if (!info) continue;
    const state = {
      kind: row.kind as RoutineKind, enabled: row.enabled, weekday: row.weekday, hour: row.hour,
      utcOffsetMinutes: row.utcOffsetMinutes, lastRunDate: row.lastRunDate,
    };
    if (!isDue(state, now)) continue;
    // One cook's bad data must not stop everyone else's routines.
    try {
      if (row.workspaceId) {
        const [member] = await db.select({ userId: workspaceMembers.userId }).from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, row.workspaceId), eq(workspaceMembers.userId, row.userId)));
        if (!member) continue;
      } else if (row.kind === 'kitchen_shift') continue;
      // Cart drafts are a paid feature (§9.4).
      if (row.kind === 'shopping_agent' && !(await subscribed(db, row.userId))) continue;

      const day = localDate(now, row.utcOffsetMinutes);
      const ctx = expandMeals(await loadAutomationContext(db, { userId: row.userId, workspaceId: row.workspaceId, today: day }));
      const draft = info.build(ctx);
      if (draft) {
        const saved = await saveCard(db, row.userId, draft, { workspaceId: row.workspaceId });
        if (saved.created) {
          cards += 1;
          let title = saved.card!.title;
          // A shared kitchen's changes always wait for a person with the role.
          if (!row.workspaceId && (row.autoApply ?? info.auto) && !saved.card!.options && canAutoApply(draft.actions as CardAction[])) {
            const done = await approveCard(db, row.userId, saved.card!.id, { by: 'auto' });
            if (done) title = `Done, with Undo: ${title}`;
          }
          const inboxId = await notifyOncePerDay(db, row.userId, now, title);
          if (inboxId) inboxIds.push(inboxId);
        }
      }
      // Event routines look again on the next pass; timed ones are done for today.
      if (info.cadence !== 'event') {
        await db.update(automationRoutines).set({ lastRunDate: day }).where(eq(automationRoutines.id, row.id));
      }
    } catch (e) {
      console.error(`automation ${row.kind} failed`, e instanceof Error ? e.message : e);
    }
  }
  return { due: rows.length, cards, inboxIds };
}

async function subscribed(db: DbClient, userId: string): Promise<boolean> {
  const [row] = await db.select({ id: subscriptions.id }).from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, ['active', 'trialing', 'past_due'])))
    .limit(1);
  return Boolean(row);
}

async function notifyOncePerDay(db: DbClient, userId: string, now: Date, title: string): Promise<string | null> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const [recent] = await db.select({ id: inboxItems.id }).from(inboxItems)
    .where(and(eq(inboxItems.userId, userId), eq(inboxItems.type, 'automation_ready'), gte(inboxItems.createdAt, since)))
    .limit(1);
  if (recent) return null;
  const [row] = await db.insert(inboxItems)
    .values({ userId, type: 'automation_ready', payload: { title }, actionState: 'pending' })
    .returning({ id: inboxItems.id });
  return row?.id ?? null;
}
