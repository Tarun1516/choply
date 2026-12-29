// Route domain: calendar — entries CRUD, move, reminders, inventory checks (API spec §2.8, F5).
import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import { and, eq, gte, lte, isNotNull, isNull, or } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { trackEvent } from '../lib/metrics';
import {
  PLANS, createCalendarEntrySchema, moveCalendarEntrySchema, remindersSchema, calendarExceptionSchema, materializeOccurrences, parseRrule, convertToUnit, calendarEntryPatchSchema, ANALYTICS_EVENTS,
} from '@uneats/shared';

export const calendarRoutes = new Hono<{ Bindings: Env }>();


/**
 * CONTEXT §Calendar Entry — drift fingerprint. Captured at booking; a
 * fingerprint is metadata (not content), so this doesn't snapshot the recipe.
 * "Substantial" drift per docs/05 §10 doctrine: an ingredients line added or
 * removed, ANY line's quantity moved ≥20%, or the step count changed.
 */
async function recipeFingerprint(db: DbClient, recipeId: string): Promise<string> {
  const [ings, steps] = await Promise.all([
    db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, recipeId), orderBy: (i, { asc }) => [asc(i.lineOrder)] }),
    db.query.recipeSteps.findMany({ where: (st, { eq }) => eq(st.recipeId, recipeId), orderBy: (st, { asc }) => [asc(st.stepOrder)] }),
  ]);
  const sig = [
    `i:${ings.length}`,
    ...ings.map((i) => `${i.name ?? ''}~${Math.round(Number(i.quantity ?? 0))}${i.unit ?? ''}`),
    `s:${steps.length}`,
  ].join('|');
  return createHash('sha256').update(sig).digest('hex').slice(0, 64);
}

/** Compare current vs booking fingerprint → human-readable drift flags. */
function driftBetween(booked: string | null, current: string | null): string[] {
  if (!booked || !current || booked === current) return [];
  return ['recipe_changed'];
}

function toView(entry: typeof s.calendarEntries.$inferSelect) {
  return {
    id: entry.id,
    recipeId: entry.recipeId,
    // Filled by decorateEntry from the recipe row; the booking itself stores
    // only the id, so these are widened here rather than inferred as literal null.
    title: null as string | null,
    coverUrl: null as string | null,
    date: entry.date,
    slot: entry.slot,
    // Minutes from midnight; null means the slot's default mealtime.
    startMinute: entry.startMinute ?? null,
    endMinute: entry.endMinute ?? null,
    servings: Number(entry.servings),
    notes: entry.note ?? undefined,
    inventoryFlags: (entry.inventoryFlags as never[]) ?? [],
    driftFlags: [] as string[],
    recipeAvailable: true,
    cookedAt: entry.cooked ? entry.cookedSessionId : null,
    cooked: entry.cooked,
    repeats: Boolean(entry.recurrenceRule),
    createdBy: entry.ownerId,
  };
}

/** GET /entries/:id — detail for the mobile entry screen (same shape as list). */
calendarRoutes.get('/entries/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const raw = c.req.param('id');
  const entry = await ownedEntry(db, raw, user.id, c.get('workspaceId'));
  // One day of a series keeps the id it was listed under, so later calls
  // (servings, reminders, delete) stay about that day.
  return c.json(await decorateEntry(db, user.id, { ...entry, id: raw.includes('~') ? raw : entry.id }));
});

/**
 * CONTEXT §Calendar Entry doctrines, applied at read time:
 *  • drift warning — current recipe fingerprint vs the booking-time one
 *  • shells — a deleted recipe leaves the booking visible as "unavailable"
 *    with date+servings intact so intent is never destroyed by cascade.
 */
async function decorateEntry(db: DbClient, userId: string, entry: typeof s.calendarEntries.$inferSelect) {
  const view = toView(entry);
  const recipe = await db.query.recipes.findFirst({
    where: (r, { eq }) => eq(r.id, entry.recipeId),
    columns: { deletedAt: true, flaggedContent: true, title: true, thumbnailUrl: true },
  });
  if (!recipe || recipe.deletedAt) {
    view.recipeAvailable = false;
    return view;
  }
  // The slot card is about a DISH, so it must name it: `title` was hardcoded
  // null, so every planned meal rendered as "Planned recipe" even though the
  // booking is for a real recipe the cook can open.
  view.title = recipe.title ?? null;
  view.coverUrl = recipe.thumbnailUrl ?? null;
  // Flagged-content badge rides into calendar surfaces (CONTEXT §Community).
  if (recipe.flaggedContent) view.driftFlags = [...view.driftFlags, 'flagged_content'];
  const current = await recipeFingerprint(db, entry.recipeId);
  view.driftFlags = [...view.driftFlags, ...driftBetween(entry.recipeFingerprint ?? null, current)];
  return view;
}

calendarRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!from || !to) throw err.validation('from and to are required (YYYY-MM-DD)', { from: ['required'], to: ['required'] });
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T23:59:59Z`);
  if (end.getTime() - start.getTime() > 92 * 86_400_000) throw err.validation('Range must be ≤ 92 days');

  const tier = await resolveTier(db, user.id);
  const windowDays = PLANS[tier].calendarWindowDays;
  // The plan limits how far BACK can be read. A month view always starts
  // before that, so read what the plan allows instead of failing the request;
  // only a range entirely in the hidden past is refused.
  let since = from;
  if (windowDays !== -1) {
    const windowStart = new Date(Date.now() - windowDays * 86_400_000);
    if (end < windowStart) throw err.entitlementPlan(`Free tier reads within a rolling ${windowDays}-day window`);
    if (start < windowStart) since = windowStart.toISOString().slice(0, 10);
  }

  const wsId = c.get('workspaceId');
  const rows = await db.query.calendarEntries.findMany({
    where: (ce, { and, eq, isNull }) =>
      and(
        isNull(ce.deletedAt), wsId ? eq(ce.workspaceId, wsId) : eq(ce.ownerId, user.id), lte(ce.date, to),
        // A series that began before the range still has occurrences inside it.
        or(gte(ce.date, since), isNotNull(ce.recurrenceRule)),
      ),
    orderBy: (ce, { asc }) => [asc(ce.date)],
  });

  // Recurring series (docs/05 §10): materialize occurrences inside the
  // requested window; calendar_exceptions rows override each occurrence
  // (skip/move/servings) without touching the series row.
  const data = [];
  for (const r of rows) {
    if (!r.recurrenceRule) {
      data.push(await decorateEntry(db, user.id, r));
      continue;
    }
    const exceptions = await db.query.calendarExceptions.findMany({
      where: (ex, { eq }) => eq(ex.entryId, r.id),
    });
    const exByDate = new Map(exceptions.map((ex) => [ex.occurrenceDate, ex]));
    let occurrences: string[];
    try {
      occurrences = materializeOccurrences(r.recurrenceRule, r.date, since, to);
    } catch {
      occurrences = [r.date]; // malformed rule degrades to the anchor booking
    }
    for (const occ of occurrences) {
      const ex = exByDate.get(occ);
      if (ex?.kind === 'skipped') continue;
      const viewDate = ex?.kind === 'moved' && ex.movedToDate ? ex.movedToDate : occ;
      if (viewDate < since || viewDate > to) continue;
      // A single-occurrence move can also change the slot (migration 0024);
      // without this the card would come back in its original slot.
      const viewSlot = ex?.kind === 'moved' && ex.movedToSlot ? ex.movedToSlot : r.slot;
      const virtual = { ...r, date: viewDate, slot: viewSlot, id: `${r.id}~${occ}` as unknown as string };
      if (ex?.servingsOverride != null) {
        virtual.servings = ex.servingsOverride;
      }
      data.push(await decorateEntry(db, user.id, virtual as typeof r));
    }
  }
  data.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return c.json({ data });
});


/**
 * Count the caller's active (scheduled, still-future) reminders across ALL of
 * their entries.
 *
 * PRD §9.5: the Free cap is GLOBAL, not per-entry. Expressed with the query
 * builder (not db.select joins) so the contract-test doubles and RLS-shaped
 * layers keep working.
 */
async function activeReminderCount(
  db: DbClient,
  userId: string,
  excludeEntryId?: string,
): Promise<number> {
  const myEntries = await db.query.calendarEntries.findMany({
    where: (e, { and, eq: eqCol, isNull }) => and(eqCol(e.ownerId, userId), isNull(e.deletedAt)),
    columns: { id: true },
    limit: 500,
  });
  const mine = new Set(myEntries.map((e) => e.id));
  if (excludeEntryId) mine.delete(excludeEntryId);
  const all = await db.query.calendarReminders.findMany({
    columns: { id: true, entryId: true, state: true, firesAt: true },
    limit: 500,
  });
  const now = new Date();
  return all.filter(
    (r) => mine.has(r.entryId) && r.state === 'scheduled' && new Date(r.firesAt) > now,
  ).length;
}

/** Workspace mutations require calendar.write; members are read-only. */
function assertCalendarWrite(c: import('hono').Context): void {
  if (c.get('workspaceId') && !(c.get('workspacePermissions') ?? []).includes('calendar.write')) {
    throw err.wsRoleRequired('calendar.write');
  }
}

calendarRoutes.post('/entries', validate(createCalendarEntrySchema), async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const body = c.get('validated') as {
    recipeId: string;
    date: string;
    slot: string;
    servings: number;
    notes?: string;
    startMinute?: number;
    endMinute?: number;
    recurrence?: { rule: string };
    remindAt?: string[];
  };

  if (PLANS[tier].calendarWindowDays !== -1) {
    const now = new Date();
    const windowStart = new Date(now.getTime() - PLANS[tier].calendarWindowDays * 86_400_000);
    if (new Date(`${body.date}T00:00:00Z`) < windowStart) {
      throw err.entitlementPlan(`Free tier writes within a rolling ${PLANS[tier].calendarWindowDays}-day window`);
    }
  }

  const recipe = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, body.recipeId) });
  if (!recipe) throw err.notFound('Recipe not found');

  // Recurrence is validated BEFORE the row is written: a malformed rule used
  // to be accepted, stored nowhere, and the meal silently booked once. The
  // parser is the same one the read path materializes with, so a rule that
  // saves is a rule that expands.
  if (body.recurrence?.rule) {
    try {
      parseRrule(body.recurrence.rule);
    } catch (e) {
      throw err.validation('Invalid recurrence rule', {
        recurrence: [e instanceof Error ? e.message : 'malformed rule'],
      });
    }
  }

  const [row] = await db
    .insert(s.calendarEntries)
    .values({
      ownerId: user.id,
      workspaceId: c.get('workspaceId') ?? null,
      recipeId: body.recipeId,
      date: body.date,
      slot: body.slot,
      // The cook's chosen time frame; NULL is the slot's default mealtime.
      startMinute: body.startMinute ?? null,
      endMinute: body.endMinute ?? null,
      servings: String(body.servings),
      note: body.notes ?? null,
      // FR-5.1: the series anchor. GET / materializes occurrences from this
      // rule; without persisting it the "repeat weekly" switch in the booking
      // sheet was a no-op and every recurring plan was a single meal.
      recurrenceRule: body.recurrence?.rule ?? null,
      // FR-5.3 at booking time + drift baseline (CONTEXT §Calendar Entry).
      inventoryFlags: (await computeInventoryFlags(db, user.id, body.recipeId, Number(body.servings))) as never,
      recipeFingerprint: await recipeFingerprint(db, body.recipeId),
    })
    .returning();

  // FR-5.2: the cook's own reminder times, else the defaults: morning-of
  // (09:00) + 1h before the slot's mealtime.
  const SLOT_MEAL_HOUR: Record<string, number> = { breakfast: 8, lunch: 12.5, dinner: 19, snack: 17 };
  const entryDate = new Date(`${body.date}T00:00:00Z`);
  const mealHour = SLOT_MEAL_HOUR[body.slot] ?? 19;
  const presets = body.remindAt
    ? [...new Set(body.remindAt)].sort().map((at) => ({ kind: 'local_push', firesAt: new Date(at) }))
    : [
      { kind: 'morning_of', firesAt: new Date(entryDate.getTime() + 9 * 3600_000) },
      { kind: 'before_1h', firesAt: new Date(entryDate.getTime() + Math.max(0, mealHour - 1) * 3600_000) },
    ];
  // The cap is only enforced on PUT /entries/:id/reminders, so booking two
  // meals on Free created four reminders against a cap of three. Clamp rather
  // than reject: the meal itself is valid, and silently dropping the second
  // preset is what the user would get if they had set reminders by hand.
  // `tier` is already resolved above for the calendar-window check.
  const reminderCap = PLANS[tier].remindersActiveMax;
  const due = presets.filter((p) => p.firesAt > new Date());
  const alreadyActive = reminderCap === -1 ? Infinity : await activeReminderCount(db, user.id);
  const allowed = reminderCap === -1 ? due.length : Math.max(0, Math.min(due.length, reminderCap - alreadyActive));
  const capped = due.length - allowed > 0;
  for (const preset of due.slice(0, allowed)) {
    await db.insert(s.calendarReminders).values({ entryId: row!.id, firesAt: preset.firesAt, kind: preset.kind, state: 'scheduled' });
  }

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.mealBooked, {
    recipe_id: body.recipeId,
    slot: body.slot,
    workspace: !!c.get('workspaceId'),
  });

  // Same view as GET /: the booking card on screen is built from this
  // response, so it must carry the recipe's title/cover too.
  return c.json(
    { ...(await decorateEntry(db, user.id, row!)), ...(capped ? { reminderCapReached: true, reminderCap } : {}) },
    201,
  );
});

/** POST /entries/:id/exceptions — per-occurrence override on a recurring
 *  series (docs/05 §10): skipped / moved / modified-servings rows; the series
 *  itself is never edited. */
calendarRoutes.post('/entries/:id/exceptions', validate(calendarExceptionSchema), async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));
  const body = c.get('validated') as { occurrenceDate: string; kind: 'skipped' | 'moved' | 'modified'; movedToDate?: string; servingsOverride?: number };
  if (body.kind === 'moved' && !body.movedToDate) throw err.validation('movedToDate required for moved exceptions', { movedToDate: ['required'] });

  await db
    .insert(s.calendarExceptions)
    .values({
      entryId: entry.id,
      occurrenceDate: body.occurrenceDate,
      kind: body.kind,
      movedToDate: body.movedToDate ?? null,
      servingsOverride: body.servingsOverride != null ? String(body.servingsOverride) : null,
    })
    .onConflictDoUpdate({
      target: [s.calendarExceptions.entryId, s.calendarExceptions.occurrenceDate],
      set: { kind: body.kind, movedToDate: body.movedToDate ?? null, servingsOverride: body.servingsOverride != null ? String(body.servingsOverride) : null },
    });

  return c.json({ ok: true, entryId: entry.id, occurrenceDate: body.occurrenceDate, kind: body.kind }, 201);
});

calendarRoutes.patch('/entries/:id', validate(calendarEntryPatchSchema), async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));

  const body = { ...(c.get('validated') as { servings?: number | string; slot?: string; notes?: string }) };
  // One day's servings is an exception on that day, not a change to the series.
  const { occurrence } = splitEntryId(c.req.param('id'));
  if (occurrence && entry.recurrenceRule && body.servings !== undefined) {
    await overrideOccurrence(db, entry.id, occurrence, { kind: 'modified', servingsOverride: String(body.servings) });
    if (body.slot === undefined && body.notes === undefined) {
      return c.json(toView({ ...entry, servings: String(body.servings) }));
    }
    delete body.servings;
  }
  const patch: Record<string, unknown> = {};
  if (body.servings !== undefined) patch.servings = String(body.servings);
  if (body.slot !== undefined) patch.slot = body.slot;
  if (body.notes !== undefined) patch.note = body.notes;

  const [row] = await db.update(s.calendarEntries).set(patch as never).where(eq(s.calendarEntries.id, entry.id)).returning();
  // FR-5.5: servings/slot changes invalidate the persisted inventory flags —
  // recompute immediately so calendar views never show stale flags.
  if (body.servings !== undefined && row) {
    const flags = await computeInventoryFlags(db, user.id, row.recipeId, Number(row.servings));
    const [refreshed] = await db
      .update(s.calendarEntries)
      .set({ inventoryFlags: flags as never })
      .where(eq(s.calendarEntries.id, row.id))
      .returning();
    return c.json(toView(refreshed ?? row));
  }
  return c.json(toView(row!));
});

const DAY_MS = 86_400_000;
const shiftIsoDate = (iso: string, days: number): string => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round(
    (new Date(`${toIso}T00:00:00Z`).getTime() - new Date(`${fromIso}T00:00:00Z`).getTime()) / DAY_MS,
  );

/**
 * Splits the RFC 5545 UNTIL out of a rule string so a series can be truncated
 * without losing FREQ/INTERVAL/BYDAY/COUNT. Returns null when the rule is
 * malformed, in which case the caller falls back to mutating the anchor date.
 */
function withUntil(ruleStr: string, untilIso: string): string | null {
  const parts = ruleStr
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p && !/^UNTIL=/i.test(p));
  if (!parts.some((p) => /^FREQ=/i.test(p))) return null;
  parts.push(`UNTIL=${untilIso.replace(/-/g, '')}`);
  return parts.join(';');
}

calendarRoutes.patch('/entries/:id/move', validate(moveCalendarEntrySchema), async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const rawId = c.req.param('id');
  // The list route mints a composite id for a recurring occurrence so the client
  // can tell occurrences apart: `${entryId}~${occurrenceDate}`. Without splitting
  // it here, `ownedEntry` looked up the literal composite string as a uuid and
  // every drag-move of a recurring meal 404'd.
  const tilde = rawId.indexOf('~');
  const entryId = tilde === -1 ? rawId : rawId.slice(0, tilde);
  const idOccurrence = tilde === -1 ? null : rawId.slice(tilde + 1);

  const entry = await ownedEntry(db, entryId, user.id, c.get('workspaceId'));
  const body = c.get('validated') as {
    date: string;
    slot: string;
    scope: 'this' | 'following' | 'all';
    occurrenceDate?: string;
  };

  // ── One-off entry: move the row outright. Scope is meaningless here, and
  //    silently honouring 'all' on a non-recurring row would be a lie.
  if (!entry.recurrenceRule) {
    const [row] = await db
      .update(s.calendarEntries)
      .set({ date: body.date, slot: body.slot })
      .where(eq(s.calendarEntries.id, entry.id))
      .returning();
    return c.json(toView(row!));
  }

  const seriesStart = body.occurrenceDate ?? idOccurrence;
  if (!seriesStart) {
    throw err.validation(
      'occurrenceDate required to move a recurring series',
      { occurrenceDate: ['required for recurring entries'] },
    );
  }
  // Guard against dragging an occurrence from outside the series' own range.
  if (seriesStart < entry.date) {
    throw err.validation('occurrenceDate precedes the series start', {
      occurrenceDate: ['must not precede the series anchor'],
    });
  }

  if (body.scope === 'all') {
    // Shift the anchor by the same number of days so every occurrence keeps its
    // position in the pattern; the slot applies to the whole series.
    const delta = daysBetween(seriesStart, body.date);
    const [row] = await db
      .update(s.calendarEntries)
      .set({ date: shiftIsoDate(entry.date, delta), slot: body.slot })
      .where(eq(s.calendarEntries.id, entry.id))
      .returning();
    // Existing single-occurrence moves would now be relative to the new anchor.
    await db.delete(s.calendarExceptions).where(eq(s.calendarExceptions.entryId, entry.id));
    return c.json(toView(row!));
  }

  if (body.scope === 'following') {
    // Split the series: the original ends the day before the moved occurrence,
    // and a new series carries the remainder from the new date.
    const until = shiftIsoDate(seriesStart, -1);
    const truncated = withUntil(entry.recurrenceRule!, until);
    if (!truncated) {
      throw err.validation('Cannot split a series with a malformed recurrence rule', {
        rule: ['malformed'],
      });
    }
    await db
      .update(s.calendarEntries)
      .set({ recurrenceRule: truncated })
      .where(eq(s.calendarEntries.id, entry.id));
    await db.delete(s.calendarExceptions).where(eq(s.calendarExceptions.entryId, entry.id));

    const [created] = await db
      .insert(s.calendarEntries)
      .values({
        ownerId: entry.ownerId,
        workspaceId: entry.workspaceId,
        recipeId: entry.recipeId,
        date: body.date,
        slot: body.slot,
        servings: entry.servings,
        note: entry.note,
        inventoryFlags: entry.inventoryFlags,
        recipeFingerprint: entry.recipeFingerprint,
        recurrenceRule: entry.recurrenceRule,
        recurrenceParentId: entry.id,
      })
      .returning();
    return c.json(toView(created!));
  }

  // scope === 'this': a single-occurrence exception. `moved_to_slot` exists so a
  // slot-only move records something truthful (migration 0024).
  await db
    .insert(s.calendarExceptions)
    .values({
      entryId: entry.id,
      occurrenceDate: seriesStart,
      kind: 'moved',
      movedToDate: body.date,
      movedToSlot: body.slot,
    })
    .onConflictDoUpdate({
      target: [s.calendarExceptions.entryId, s.calendarExceptions.occurrenceDate],
      set: { kind: 'moved', movedToDate: body.date, movedToSlot: body.slot },
    });

  // Report the moved occurrence, echoing the virtual id the list route uses so
  // the client can address the same occurrence again.
  return c.json({
    ...toView({ ...entry, date: body.date, slot: body.slot }),
    id: `${entry.id}~${seriesStart}`,
    movedOccurrence: seriesStart,
  });
});

calendarRoutes.delete('/entries/:id', async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));
  // Removing one day of a series skips that day; the other days stay.
  const { occurrence } = splitEntryId(c.req.param('id'));
  if (occurrence && entry.recurrenceRule) {
    await overrideOccurrence(db, entry.id, occurrence, { kind: 'skipped' });
    // Nothing should ring for a day that was removed.
    await db.delete(s.calendarReminders).where(remindersOf(entry.id, seriesDay(c.req.param('id'), entry)));
  } else {
    await db.update(s.calendarEntries).set({ deletedAt: new Date() }).where(eq(s.calendarEntries.id, entry.id));
  }
  return c.body(null, 204);
});

/** POST /entries/:id/cooked — FR-5.4 post-cook flow: marks the entry cooked
 *  and decrements the matching pantry items by the scaled recipe quantities. */
calendarRoutes.post('/entries/:id/cooked', async (c) => {
  const user = c.get('user');
  assertCalendarWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));

  // Cooking one day of a series must not mark every day cooked.
  if (!entry.recurrenceRule) {
    await db.update(s.calendarEntries).set({ cooked: true }).where(eq(s.calendarEntries.id, entry.id));
  }

  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, entry.recipeId),
  });
  const baseServings = await db.query.recipes.findFirst({
    where: (r, { eq }) => eq(r.id, entry.recipeId),
    columns: { servings: true },
  });
  const factor = Number(entry.servings) / Number(baseServings?.servings ?? entry.servings);

  const pantryItems = await db.query.pantryItems.findMany({
    where: (p, { and, isNull }) => {
      const conds = [isNull(p.deletedAt)];
      conds.push(entry.workspaceId ? eq(p.workspaceId, entry.workspaceId!) : eq(p.ownerId, user.id));
      return and(...conds);
    },
    limit: 500,
  });

  let decremented = 0;
  // NF9 — reconciliation must say what it emptied, not just that it happened.
  // The client offers "add these to your shopping list" off the back of it.
  const runOuts: Array<{ name: string; had: number; unit: string | null }> = [];
  for (const ing of ingredients) {
    if (!ing.name || ing.quantity == null) continue;
    const needQty = Number(ing.quantity) * factor;
    const have = pantryItems.find(
      (p) =>
        (p.ingredientId && p.ingredientId === ing.ingredientId) ||
        (p.customName ?? '').toLowerCase() === ing.name!.toLowerCase(),
    );
    if (!have || have.status === 'run_out') continue;

    // FR-8.4: convert recipe units into the stored pantry unit first.
    const needInHaveUnit = convertToUnit(needQty, ing.unit ?? have.unit, have.unit) ?? needQty;
    const nextQty = Math.max(0, Number(have.quantity) - needInHaveUnit);
    const exhausted = nextQty <= 1e-9;
    await db
      .update(s.pantryItems)
      .set({ quantity: String(nextQty), status: exhausted ? 'run_out' : undefined, updatedAt: new Date() } as never)
      .where(eq(s.pantryItems.id, have.id));
    await db.insert(s.pantryTransactions).values({
      pantryItemId: have.id,
      delta: String(-needInHaveUnit),
      reason: 'cooked',
      refId: entry.id,
      actorId: user.id,
    });
    decremented++;
    if (exhausted) runOuts.push({ name: ing.name!, had: Number(have.quantity), unit: have.unit ?? null });
  }

  return c.json({ cooked: true, decremented, runOuts }, 200);
});

calendarRoutes.get('/entries/:id/reminders', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));
  const all = await db.query.calendarReminders.findMany({ where: (r, { eq }) => eq(r.entryId, entry.id) });
  const day = seriesDay(c.req.param('id'), entry);
  const reminders = day ? all.filter((r) => isForDay(r, day)) : all;
  return c.json({
    data: reminders.map((r) => ({ id: r.id, offsetMinutes: Math.round((new Date(r.firesAt).getTime() - new Date(`${entry.date}T00:00:00Z`).getTime()) / 60_000), kind: r.kind })),
  });
});

calendarRoutes.put('/entries/:id/reminders', validate(remindersSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].remindersActiveMax;
  const body = c.get('validated') as { reminders: { offsetMinutes: number }[] };
  // FR-5.2 + PRD §9.5: the Free cap is GLOBAL (active reminders across all
  // entries), not per-entry. Count other active reminders first. Expressed
  // with the query builder (not db.select joins) so contract-test doubles
  // and RLS-shaped layers keep working.
  if (cap !== -1) {
    // Same global counter the booking path uses, so the cap cannot be enforced
    // on one route and bypassed on the other.
    let activeElsewhere = await activeReminderCount(db, user.id, entry.id);
    // Changing one day of a series: its other days still count.
    const series = seriesDay(c.req.param('id'), entry);
    if (series) {
      const own = await db.query.calendarReminders.findMany({ where: (r, { eq }) => eq(r.entryId, entry.id) });
      activeElsewhere += own.filter((r) => !isForDay(r, series) && new Date(r.firesAt) > new Date()).length;
    }
    if (activeElsewhere + body.reminders.length > cap) {
      throw err.entitlementLimit(`Active reminders limit reached (${cap} on ${tier})`, {
        limit: cap,
        used: activeElsewhere,
      });
    }
  }

  const day = seriesDay(c.req.param('id'), entry);
  await db.delete(s.calendarReminders).where(remindersOf(entry.id, day));
  for (const r of body.reminders) {
    const entryDate = new Date(`${entry.date}T00:00:00Z`);
    await db.insert(s.calendarReminders).values({
      entryId: entry.id,
      occurrenceDate: day?.occurrence ?? null,
      firesAt: new Date(entryDate.getTime() + r.offsetMinutes * 60_000),
      kind: 'local_push',
      state: 'scheduled',
    });
  }
  return c.json({ ok: true });
});

calendarRoutes.get('/entries/:id/inventory-check', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const entry = await ownedEntry(db, c.req.param('id'), user.id, c.get('workspaceId'));

  const flags = await computeInventoryFlags(db, user.id, entry.recipeId, Number(entry.servings));

  // Persist flags on the entry for calendar views (F5.3)
  await db.update(s.calendarEntries).set({ inventoryFlags: flags as never }).where(eq(s.calendarEntries.id, entry.id));

  return c.json({
    flags,
    shoppingDraftHint: { items: flags.filter((f) => f.kind === 'missing' || f.kind === 'insufficient').map((f) => ({ name: f.ingredientName, quantity: f.need.value, unit: f.need.unit })) },
  });
});

/**
 * Serving-scaled inventory check (FR-5.3/5.5): quantity AND quality/expiry per
 * ingredient against the matching-context pantry. Shared by booking-time
 * checks and the on-demand endpoint so both produce identical flags.
 */
async function computeInventoryFlags(db: DbClient, userId: string, recipeId: string, servings: number) {
  const recipe = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, recipeId) });
  const baseServings = Number(recipe?.servings ?? 1) || 1;
  const entryServings = Number(servings ?? baseServings) || baseServings;
  const factor = entryServings / baseServings;

  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, recipeId),
  });
  const wsId = recipe?.workspaceId ?? null;
  const pantry = await db.query.pantryItems.findMany({
    where: (p, { and, eq, isNull }) =>
      and(isNull(p.deletedAt), wsId ? eq(p.workspaceId, wsId) : eq(p.ownerId, userId)),
  });
  const settings = await db.query.userSettings.findFirst({ where: (st, { eq }) => eq(st.userId, userId) });
  const warningDays = settings?.expiryWarningDays ?? 3;

  return ingredients
    .filter((i) => i.name)
    .map((i) => {
      const needQty = Number(i.quantity ?? 1) * factor;
      const needUnit = i.unit ?? 'piece';
      const have = pantry.find(
        (p) => (p.ingredientId && p.ingredientId === i.ingredientId) || p.customName?.toLowerCase() === i.name!.toLowerCase(),
      );
      if (!have) {
        return { ingredientName: i.name!, kind: 'missing' as const, have: undefined, need: { value: needQty, unit: needUnit }, expiryDate: undefined };
      }
      // Quantity check (scaled)
      const haveQty = Number(have.quantity);
      if (haveQty < needQty - 1e-6) {
        return { ingredientName: i.name!, kind: 'insufficient' as const, have: { value: haveQty, unit: have.unit }, need: { value: needQty, unit: needUnit }, expiryDate: have.expiryDate ?? undefined };
      }
      // Expiry/quality check (FR-5.3: quantity AND quality/expiry)
      if (have.expiryDate) {
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const exp = new Date(have.expiryDate); exp.setHours(0, 0, 0, 0);
        if (exp < today) return { ingredientName: i.name!, kind: 'expired' as const, have: { value: haveQty, unit: have.unit }, need: { value: needQty, unit: needUnit }, expiryDate: have.expiryDate };
        const diffDays = Math.round((exp.getTime() - today.getTime()) / 86400000);
        if (diffDays <= warningDays) {
          return { ingredientName: i.name!, kind: 'expiring' as const, have: { value: haveQty, unit: have.unit }, need: { value: needQty, unit: needUnit }, expiryDate: have.expiryDate };
        }
      }
      if (have.quality === 'poor' || have.quality === 'use_soon') {
        return { ingredientName: i.name!, kind: 'expiring' as const, have: { value: haveQty, unit: have.unit }, need: { value: needQty, unit: needUnit }, expiryDate: have.expiryDate ?? undefined };
      }
      return null;
    })
    .filter(Boolean) as { ingredientName: string; kind: string; have?: { value: number; unit: string }; need: { value: number; unit: string }; expiryDate?: string | null }[];
}

async function ownedEntry(db: DbClient, rawId: string, userId: string, workspaceId?: string) {
  // Scope-aware lookup matching the list handler: when the caller is scoped to
  // a workspace (X-Workspace-Id), accept workspace-scoped entries; otherwise
  // resolve the caller's own personal entry. Filtering on ownerId alone made
  // workspace teammates' entries 404 on every read/mutate.
  const { entryId, occurrence } = splitEntryId(rawId);
  const entry = await db.query.calendarEntries.findFirst({
    where: (ce, { and, eq, isNull }) => and(
      eq(ce.id, entryId),
      isNull(ce.deletedAt),
      workspaceId ? eq(ce.workspaceId, workspaceId) : eq(ce.ownerId, userId),
    ),
  });
  if (!entry) throw err.notFound('Calendar entry not found');
  if (!occurrence || !entry.recurrenceRule) return entry;

  // One day of a series, with that day's own changes applied.
  const exception = await db.query.calendarExceptions.findFirst({
    where: (ex, { and, eq }) => and(eq(ex.entryId, entry.id), eq(ex.occurrenceDate, occurrence)),
  });
  if (exception?.kind === 'skipped') throw err.notFound('Calendar entry not found');
  const moved = exception?.kind === 'moved';
  return {
    ...entry,
    seriesStart: entry.date,
    date: moved && exception.movedToDate ? exception.movedToDate : occurrence,
    slot: moved && exception.movedToSlot ? exception.movedToSlot : entry.slot,
    servings: exception?.servingsOverride ?? entry.servings,
  };
}

/** A recurring booking's days are listed as `<entry id>~<YYYY-MM-DD>`. */
function splitEntryId(rawId: string): { entryId: string; occurrence: string | null } {
  const [entryId, occurrence] = rawId.split('~');
  return { entryId: entryId!, occurrence: occurrence && /^\d{4}-\d{2}-\d{2}$/.test(occurrence) ? occurrence : null };
}

interface SeriesDay { occurrence: string; isFirst: boolean }

/** Set when the id names one day of a repeating meal. */
function seriesDay(rawId: string, entry: { date: string; recurrenceRule: string | null; seriesStart?: string }): SeriesDay | null {
  const { occurrence } = splitEntryId(rawId);
  if (!occurrence || !entry.recurrenceRule) return null;
  return { occurrence, isFirst: occurrence === (entry.seriesStart ?? entry.date) };
}

function isForDay(reminder: { occurrenceDate?: string | null }, day: SeriesDay): boolean {
  return reminder.occurrenceDate ? reminder.occurrenceDate === day.occurrence : day.isFirst;
}

/** The SQL twin of isForDay, for deletes. */
function remindersOf(entryId: string, day: SeriesDay | null) {
  const whole = eq(s.calendarReminders.entryId, entryId);
  if (!day) return whole;
  const thisDay = eq(s.calendarReminders.occurrenceDate, day.occurrence);
  return and(whole, day.isFirst ? or(thisDay, isNull(s.calendarReminders.occurrenceDate)) : thisDay);
}

async function overrideOccurrence(
  db: DbClient,
  entryId: string,
  occurrenceDate: string,
  change: { kind: 'skipped' | 'modified'; servingsOverride?: string },
) {
  const set = { kind: change.kind, movedToDate: null, servingsOverride: change.servingsOverride ?? null };
  await db
    .insert(s.calendarExceptions)
    .values({ entryId, occurrenceDate, ...set })
    .onConflictDoUpdate({ target: [s.calendarExceptions.entryId, s.calendarExceptions.occurrenceDate], set });
}