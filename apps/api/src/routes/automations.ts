// Route domain: agents. Each capability reads what the cook already has and
// saves a card of tool calls. Reversible ones may apply at once, the rest wait;
// every applied card can be undone. Only /goal may call a model, and only to
// understand a sentence the rules could not.
import { Hono } from 'hono';
import { z } from 'zod';
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import * as s from '@choply/db';
import { approveCard, dismissCard, loadAutomationContext, saveCard, undoCard, type DbClient } from '@choply/db';
import {
  PLANS, ROUTINES, expandMeals, localDate, inferStep, parseRoutineRequest, scheduleMeal, suggestFromPantry,
  cookFromPantry, cooksNote, hostHelper, pantryKeeper, prepWatch, recipeInbox, replyCard,
  useItFirst, weekPlanner, weeklyRecap, requiredPermissions, canAutoApply, debrief, kitchenOps, moneyAndNutrition,
  parseGoal, planRules, planWeek, recallCooks, receiptCard, replan, shoppingAgent, skillCoach,
  type AutomationContext, type AutomationKind, type CardAction, type CardDraft, type Constraints,
} from '@choply/shared';
import type { Env } from '../env';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { generateJsonAcrossChain } from '../lib/gemini';
import { memoryCategoryAllowed } from './memory';

export const automationRoutes = new Hono<{ Bindings: Env }>();

const offset = z.number().int().min(-720).max(840).default(0);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuid = z.string().uuid();

function ctxOf(c: import('hono').Context) {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  return { user, db, workspaceId: (c.get('workspaceId') as string | undefined) ?? null };
}

async function load(c: import('hono').Context, utcOffsetMinutes: number): Promise<AutomationContext> {
  const { user, db, workspaceId } = ctxOf(c);
  const today = localDate(new Date(), utcOffsetMinutes);
  return expandMeals(await loadAutomationContext(db, { userId: user.id, workspaceId, today }));
}

// ── Overview ─────────────────────────────────────────────────────────────

automationRoutes.get('/', async (c) => {
  const { user, db, workspaceId } = ctxOf(c);
  const saved = await db.select().from(s.automationRoutines).where(eq(s.automationRoutines.userId, user.id));
  const cards = await db.select().from(s.automationCards)
    .where(and(
      eq(s.automationCards.userId, user.id),
      ne(s.automationCards.status, 'dismissed'),
      // Only this scope's cards: the middleware has checked membership of it.
      workspaceId ? eq(s.automationCards.workspaceId, workspaceId) : isNull(s.automationCards.workspaceId),
    ))
    .orderBy(desc(s.automationCards.createdAt))
    .limit(30);
  return c.json({
    routines: ROUTINES.map((r) => {
      const row = saved.find((x) => x.kind === r.kind);
      return {
        kind: r.kind, label: r.label, description: r.description, cadence: r.cadence,
        enabled: !!row?.enabled && row.workspaceId === workspaceId, hour: row?.hour ?? r.hour, weekday: row?.weekday ?? r.weekday,
        auto: row?.autoApply ?? r.auto,
      };
    }),
    cards: cards.map(({ undo: _, userId: __, ...card }) => card),
  });
});

const routineSchema = z.object({
  enabled: z.boolean(),
  hour: z.number().int().min(0).max(23).optional(),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  utcOffsetMinutes: offset,
  auto: z.boolean().optional(),
});

automationRoutes.put('/routines/:kind', validate(routineSchema), async (c) => {
  const { user, db, workspaceId } = ctxOf(c);
  const info = ROUTINES.find((r) => r.kind === c.req.param('kind'));
  if (!info) throw err.notFound('Unknown routine');
  const body = c.get('validated') as z.infer<typeof routineSchema>;
  const [current] = await db.select().from(s.automationRoutines)
    .where(and(eq(s.automationRoutines.userId, user.id), eq(s.automationRoutines.kind, info.kind)));
  const values = {
    workspaceId,
    enabled: body.enabled,
    hour: body.hour ?? current?.hour ?? info.hour,
    weekday: body.weekday !== undefined ? body.weekday : current?.weekday ?? info.weekday,
    utcOffsetMinutes: body.utcOffsetMinutes,
    autoApply: body.auto ?? current?.autoApply ?? null,
  };
  await db.insert(s.automationRoutines)
    .values({ userId: user.id, kind: info.kind, ...values })
    .onConflictDoUpdate({ target: [s.automationRoutines.userId, s.automationRoutines.kind], set: values });
  return c.json({ kind: info.kind, ...values });
});

/** "plan my week every Sunday at 6pm" → the routine it means. Saves nothing. */
automationRoutes.post('/parse', validate(z.object({ text: z.string().min(1).max(300) })), async (c) => {
  const { text } = c.get('validated') as { text: string };
  const parsed = parseRoutineRequest(text);
  const info = parsed && ROUTINES.find((r) => r.kind === parsed.kind);
  return c.json({ routine: parsed && info ? { ...parsed, label: info.label, description: info.description, cadence: info.cadence } : null });
});

// ── Cards ────────────────────────────────────────────────────────────────

const runSchema = z.object({
  utcOffsetMinutes: offset,
  input: z.object({
    recipeId: uuid.optional(),
    servings: z.number().positive().max(1000).optional(),
    date: isoDay.optional(),
    guests: z.number().int().min(1).max(500).optional(),
    vegetarians: z.number().int().min(0).max(500).optional(),
    dishes: z.number().int().min(1).max(8).optional(),
  }).default({}),
});
type RunInput = z.infer<typeof runSchema>['input'];

const BUILD: Record<AutomationKind, (ctx: AutomationContext, input: RunInput) => CardDraft | null> = {
  cook_from_pantry: (ctx, i) => cookFromPantry(ctx, i),
  use_it_first: (ctx) => useItFirst(ctx),
  week_planner: (ctx) => weekPlanner(ctx),
  pantry_keeper: (ctx, i) => pantryKeeper(ctx, i),
  prep_watch: (ctx) => prepWatch(ctx),
  recipe_inbox: (ctx, i) => recipeInbox(ctx, i),
  host_helper: (ctx, i) => {
    if (!i.date || !i.guests) throw err.validation('A date and a guest count are needed');
    return hostHelper(ctx, { date: i.date, guests: i.guests, vegetarians: i.vegetarians, dishes: i.dishes });
  },
  cooks_note: (ctx, i) => cooksNote(ctx, i),
  weekly_recap: (ctx) => weeklyRecap(ctx),
  kitchen_shift: (ctx) => kitchenOps(ctx),
  replanner: (ctx) => replan(ctx),
  shopping_agent: (ctx) => shoppingAgent(ctx),
  money_nutrition: (ctx) => moneyAndNutrition(ctx),
  skill_coach: (ctx) => skillCoach(ctx),
  // These three need what the cook typed or scanned; they have their own routes.
  recall: () => null,
  debrief: () => null,
  receipt: () => null,
};

type Card = typeof s.automationCards.$inferSelect;
const view = ({ undo: _, userId: __, ...card }: Card) => card;
const heldPermissions = (c: import('hono').Context) => (c.get('workspacePermissions') as string[] | undefined) ?? [];

/** The checks every application of a card passes, by hand or on its own. */
async function apply(c: import('hono').Context, card: Card, how: { option?: number; by: 'user' | 'auto' }) {
  const { user, db } = ctxOf(c);
  const options = card.options as Array<{ actions: CardAction[] }> | null;
  const actions = (how.option != null ? options?.[how.option]?.actions : undefined) ?? (card.actions as CardAction[]);
  if (card.workspaceId) {
    const missing = requiredPermissions(actions).find((p) => !heldPermissions(c).includes(p));
    if (missing) throw err.wsRoleRequired(missing);
  }
  const adding = actions.filter((a) => a.type === 'pantry.add').length;
  if (adding) {
    const tier = await resolveTier(db, user.id);
    const cap = PLANS[tier].pantryItemsMax;
    if (cap !== -1) {
      const held = await db.select({ id: s.pantryItems.id }).from(s.pantryItems)
        .where(and(eq(s.pantryItems.ownerId, user.id), isNull(s.pantryItems.deletedAt)));
      if (held.length + adding > cap) throw err.entitlementLimit(`Pantry item limit reached (${cap} on ${tier})`, { limit: cap, used: held.length });
    }
  }
  const withoutMemory: string[] = [];
  for (const category of ['cook_history', 'preference']) {
    if (!(await memoryCategoryAllowed(db, user.id, category))) withoutMemory.push(category);
  }
  return approveCard(db, user.id, card.id, { ...how, withoutMemory });
}

/** Apply at once when the routine allows it and every tool is reversible. */
async function maybeAuto(c: import('hono').Context, card: Card): Promise<Card> {
  const { user, db } = ctxOf(c);
  const info = ROUTINES.find((r) => r.kind === card.kind);
  const [row] = await db.select().from(s.automationRoutines)
    .where(and(eq(s.automationRoutines.userId, user.id), eq(s.automationRoutines.kind, card.kind)));
  const auto = row?.autoApply ?? info?.auto ?? false;
  const actions = card.actions as CardAction[];
  // A card that offers a choice waits for the choice.
  if (!auto || card.status !== 'pending' || card.options || !canAutoApply(actions)) return card;
  if (card.workspaceId && requiredPermissions(actions).some((p) => !heldPermissions(c).includes(p))) return card;
  return (await apply(c, card, { by: 'auto' }))?.card ?? card;
}

async function keep(c: import('hono').Context, draft: CardDraft): Promise<{ card: Card | null; created: boolean }> {
  const { user, db, workspaceId } = ctxOf(c);
  const saved = await saveCard(db, user.id, draft, { workspaceId, reopen: true });
  return { card: (saved.card as Card | null) ?? null, created: saved.created };
}

/** §9.4: cart drafts are a paid feature, counted per month. */
async function draftAllowance(c: import('hono').Context) {
  const { user, db } = ctxOf(c);
  const cap = PLANS[await resolveTier(db, user.id)].shoppingDraftsPerMonth;
  if (cap === 0) throw err.entitlementPlan('Cart drafts require Pro or higher (§9.4)');
  return cap;
}

/** Build, save, count and (when allowed) apply one capability. */
async function produce(c: import('hono').Context, kind: AutomationKind, build: () => CardDraft | null) {
  const { user, db } = ctxOf(c);
  const cap = kind === 'shopping_agent' ? await draftAllowance(c) : -1;
  const draft = build();
  if (!draft) return null;
  const { card, created } = await keep(c, draft);
  if (!card) return null;
  if (created && cap > 0) await consumeQuota(db, user.id, 'shoppingDraftsCount', cap, 'monthly', 'ai_pro_plus');
  return view(await maybeAuto(c, card));
}

automationRoutes.post('/run/:kind', validate(runSchema), async (c) => {
  const { user, db, workspaceId } = ctxOf(c);
  const kind = c.req.param('kind') as AutomationKind;
  if (!Object.hasOwn(BUILD, kind)) throw err.notFound('Unknown routine');
  if (kind === 'kitchen_shift' && !workspaceId) throw err.validation('Kitchen Shift needs a team workspace');
  const body = c.get('validated') as z.infer<typeof runSchema>;
  const input: RunInput & { deduct?: boolean } = { ...body.input };
  // §9.6: Free plans do not have stock consumed after cooking.
  if (kind === 'pantry_keeper' && !PLANS[await resolveTier(db, user.id)].consumeStockAfterCook) input.deduct = false;
  const ctx = await load(c, body.utcOffsetMinutes);
  return c.json({ card: await produce(c, kind, () => BUILD[kind](ctx, input)) });
});

// ── One partner: say what you want ───────────────────────────────────────

const CAPABILITIES = [
  'week_planner', 'replanner', 'shopping_agent', 'use_it_first', 'cook_from_pantry', 'money_nutrition',
  'skill_coach', 'host_helper', 'recall', 'kitchen_shift',
] as const;
const understoodSchema = z.object({
  capability: z.enum(CAPABILITIES).nullable(),
  diets: z.array(z.enum(['vegetarian', 'vegan', 'jain', 'satvik', 'vrat', 'halal', 'no onion garlic'])).optional(),
  maxMinutes: z.number().int().positive().max(600).optional(),
  budgetRupees: z.number().positive().max(10_000_000).optional(),
  guests: z.number().int().min(1).max(500).optional(),
  use: z.string().max(60).optional(),
});

/** For a sentence the rules could not place, in any language. */
async function understand(apiKey: string, text: string) {
  try {
    const out = (await generateJsonAcrossChain(apiKey, {
      systemInstruction: { parts: [{ text: `Pick what a cooking app should do. Reply only with JSON {"capability": one of ${CAPABILITIES.join('|')} or null, "diets"?: string[], "maxMinutes"?: number, "budgetRupees"?: number, "guests"?: number, "use"?: string}. Use null when none fits.` }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 },
    }, 'agent_cheap')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const parsed = understoodSchema.safeParse(JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

automationRoutes.post('/goal', validate(z.object({ text: z.string().min(1).max(300), utcOffsetMinutes: offset })), async (c) => {
  const { db, workspaceId } = ctxOf(c);
  const { text, utcOffsetMinutes } = c.get('validated') as { text: string; utcOffsetMinutes: number };

  // "Every Sunday…" is a routine to switch on, not a job to do now.
  if (/\b(every|each|daily|weekly|nightly)\b/i.test(text)) {
    const parsed = parseRoutineRequest(text);
    const info = parsed && ROUTINES.find((r) => r.kind === parsed.kind);
    if (parsed && info) return c.json({ understood: true, routine: { ...parsed, label: info.label, cadence: info.cadence }, card: null });
  }

  let ctx = await load(c, utcOffsetMinutes);
  const goal = parseGoal(text, ctx.today);
  let capability: AutomationKind | null = goal.capability;
  let want: Constraints = goal.constraints;
  if (!capability && c.env.GEMINI_API_KEY) {
    const guessed = await understand(c.env.GEMINI_API_KEY, text);
    if (guessed?.capability) {
      const { capability: picked, budgetRupees, ...rest } = guessed;
      capability = picked;
      want = { ...want, ...rest, ...(budgetRupees ? { budgetMinor: budgetRupees * 100 } : {}) };
    }
  }
  if (!capability) return c.json({ understood: false, card: null });
  if (capability === 'kitchen_shift' && !workspaceId) return c.json({ understood: true, card: null, ask: 'Switch to a team workspace for the kitchen list.' });
  if (capability === 'host_helper' && !want.guests) return c.json({ understood: true, card: null, ask: 'How many people are coming?' });
  ctx = { ...ctx, dietary: planRules(ctx, want.diets) };
  const kind = capability;
  const card = await produce(c, kind, () => {
    if (kind === 'week_planner') return planWeek(ctx, want);
    if (kind === 'recall') return recallCooks(ctx, text);
    if (kind === 'host_helper') {
      return hostHelper(ctx, {
        date: want.date ?? localDate(new Date(), utcOffsetMinutes + 24 * 60), guests: want.guests!,
        diets: want.diets, serveAt: want.serveAt, burners: want.burners, budgetMinor: want.budgetMinor,
      });
    }
    return BUILD[kind](ctx, {});
  });
  return c.json({ understood: true, card });
});

// ── After a cook, and after the shop ─────────────────────────────────────

const debriefSchema = z.object({
  recipeId: uuid,
  rating: z.number().int().min(1).max(5).optional(),
  changed: z.string().max(300).optional(),
  servings: z.number().positive().max(1000).optional(),
  utcOffsetMinutes: offset,
});

automationRoutes.post('/debrief', validate(debriefSchema), async (c) => {
  const { user, db } = ctxOf(c);
  const { utcOffsetMinutes, ...body } = c.get('validated') as z.infer<typeof debriefSchema>;
  const takeStock = PLANS[await resolveTier(db, user.id)].consumeStockAfterCook;
  const draft = debrief(await load(c, utcOffsetMinutes), { ...body, takeStock });
  if (!draft) throw err.notFound('Recipe not found');
  const { card } = await keep(c, draft);
  if (!card) return c.json({ card: null });
  // Sending the debrief is the cook's say-so, and every tool in it can be undone.
  const done = card.status === 'pending' ? await apply(c, card, { by: 'user' }) : null;
  return c.json({ card: view((done?.card as Card) ?? card) });
});

const receiptSchema = z.object({
  items: z.array(z.object({
    name: z.string().min(1).max(200),
    quantity: z.number().max(100_000).nullable().optional(),
    unit: z.string().max(30).nullable().optional(),
    priceInr: z.number().max(1_000_000).nullable().optional(),
  })).min(1).max(60),
  utcOffsetMinutes: offset,
});

/** Lines read by /pantry/from-receipt → a card to check before anything is stored. */
automationRoutes.post('/receipt', validate(receiptSchema), async (c) => {
  const body = c.get('validated') as z.infer<typeof receiptSchema>;
  const draft = receiptCard(await load(c, body.utcOffsetMinutes), body.items.map((i) => ({
    name: i.name, quantity: i.quantity && i.quantity > 0 ? i.quantity : 1, unit: i.unit ?? 'pc',
    priceMinor: i.priceInr && i.priceInr > 0 ? Math.round(i.priceInr * 100) : null,
  })));
  if (!draft) return c.json({ card: null });
  const { card } = await keep(c, draft);
  return c.json({ card: card && view(card) });
});

automationRoutes.post('/reply', validate(z.object({ text: z.string().min(1).max(1000), utcOffsetMinutes: offset })), async (c) => {
  const { user, db, workspaceId } = ctxOf(c);
  const body = c.get('validated') as { text: string; utcOffsetMinutes: number };
  const draft = replyCard(await load(c, body.utcOffsetMinutes), body.text);
  if (!draft) return c.json({ card: null });
  const { card } = await saveCard(db, user.id, draft, { workspaceId, reopen: true });
  return c.json({ card });
});

/** The caller's own card, in the current scope. */
async function ownCard(c: import('hono').Context): Promise<Card> {
  const { user, db, workspaceId } = ctxOf(c);
  const parsed = uuid.safeParse(c.req.param('id'));
  if (!parsed.success) throw err.notFound('Card not found');
  const [card] = await db.select().from(s.automationCards)
    .where(and(eq(s.automationCards.id, parsed.data), eq(s.automationCards.userId, user.id)));
  if (!card) throw err.notFound('Card not found');
  if (card.workspaceId !== workspaceId) throw err.conflict('Switch to the workspace this card belongs to');
  return card;
}

automationRoutes.post('/cards/:id/approve', validate(z.object({ option: z.number().int().min(0).max(5).optional() })), async (c) => {
  const { option } = c.get('validated') as { option?: number };
  const done = await apply(c, await ownCard(c), { option, by: 'user' });
  if (!done) throw err.conflict('This card was already handled');
  return c.json({ status: done.card.status, skipped: done.skipped, outcome: done.outcome });
});

automationRoutes.post('/cards/:id/undo', async (c) => {
  const { user, db } = ctxOf(c);
  const card = await ownCard(c);
  if (card.workspaceId) {
    const missing = requiredPermissions(card.actions as CardAction[]).find((p) => !heldPermissions(c).includes(p));
    if (missing) throw err.wsRoleRequired(missing);
  }
  const done = await undoCard(db, user.id, card.id);
  if (!done) throw err.conflict('This card cannot be undone');
  return c.json({ status: done.card.status, skipped: done.skipped });
});

automationRoutes.post('/cards/:id/dismiss', async (c) => {
  const { user, db } = ctxOf(c);
  const row = await dismissCard(db, user.id, (await ownCard(c)).id);
  if (!row) throw err.conflict('This card was already handled');
  return c.json({ status: row.status });
});

// ── Cook From Pantry and Dinner at 8 ─────────────────────────────────────

automationRoutes.get('/pantry-dishes', async (c) => {
  const minutes = offset.safeParse(Number(c.req.query('utcOffsetMinutes') ?? 0));
  const ctx = await load(c, minutes.success ? minutes.data : 0);
  return c.json({
    pantryCount: ctx.pantry.length,
    recipeCount: ctx.recipes.length,
    dishes: suggestFromPantry(ctx, 12),
  });
});

automationRoutes.get('/dishes', async (c) => {
  const ctx = await load(c, 0);
  return c.json({ dishes: ctx.recipes.map((r) => ({ id: r.id, title: r.title, servings: r.servings, steps: r.steps.length })) });
});

const dinnerSchema = z.object({
  recipeIds: z.array(uuid).min(1).max(5),
  /** Minutes from midnight, cook's local time. */
  serveAt: z.number().int().min(0).max(2 * 24 * 60),
  burners: z.number().int().min(1).max(6).default(2),
  cookers: z.number().int().min(1).max(4).default(1),
});

automationRoutes.post('/dinner', validate(dinnerSchema), async (c) => {
  const body = c.get('validated') as z.infer<typeof dinnerSchema>;
  const ctx = await load(c, 0);
  const chosen = body.recipeIds.map((id) => ctx.recipes.find((r) => r.id === id));
  if (chosen.some((r) => !r)) throw err.notFound('Recipe not found');
  const ahead: Array<{ dishTitle: string; text: string; minutes: number }> = [];
  const dishes = chosen.map((r) => ({
    id: r!.id,
    title: r!.title,
    steps: r!.steps.map(inferStep).filter((step) => {
      if (step.ahead) ahead.push({ dishTitle: r!.title, text: step.text, minutes: step.minutes });
      return !step.ahead;
    }),
  }));
  const withoutSteps = dishes.filter((d) => d.steps.length === 0).map((d) => d.title);
  const plan = scheduleMeal({ serveAt: body.serveAt, burners: body.burners, cookers: body.cookers, dishes });
  return c.json({ ...plan, ahead, withoutSteps });
});
