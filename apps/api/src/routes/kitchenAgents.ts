// Route domain: kitchen agents — the high-value half of the agent family
// (new_features.md NF9–NF20).
//
// Each endpoint here is one job the cook asked for, not one model call. The
// arithmetic (scaling, unit maths, pantry deduction, shopping diff) is done by
// lib/kitchenAgents; the model is only consulted where judgement is required
// (substitution taste, plan proposals). Money- and pantry-moving actions are
// dry by default: the route returns the exact change and applies it only when
// the caller says apply, so the UI can show an approval card first.
import { Hono } from 'hono';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import type { Env } from '../env';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { PLANS } from '@choply/shared';
import { generateJsonAcrossChain, isLikelyOffTopic, OFF_TOPIC_REFUSAL } from '../lib/gemini';
import { normalizeKey } from './substitutions';
import {
  aisleFor,
  buildPlanSteps,
  convertOvenTemperature,
  convertUnit,
  diffShopping,
  formatNumber,
  leftoverHints,
  planWeek,
  rankSubstitutes,
  reconcilePantry,
  ruleSubstitutes,
  scaleRecipe,
  type PantryRow,
  type PlanCandidate,
  type PlanStep,
  type RecipeLine,
  type Substitute,
} from '../lib/kitchenAgents';

export const kitchenAgentRoutes = new Hono<{ Bindings: Env }>();

// ── Shared helpers ───────────────────────────────────────────────────────

/** Ask the model for JSON and parse the candidate text. Throws on no text. */
async function askJson(apiKey: string, system: string, user: string): Promise<Record<string, unknown>> {
  const out = (await generateJsonAcrossChain(
    apiKey,
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user.slice(0, 8000) }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
    },
    'agent_cheap',
  )) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('empty agent response');
  const parsed = JSON.parse(text) as unknown;
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
}

/**
 * Model-backed endpoints are metered against the discovery-chat quota: an
 * agent call costs roughly what a chat turn costs, and without a meter a
 * single client could drain the Gemini budget through the agent surface.
 * Deterministic endpoints (scale, convert, reconcile, diff) never call this.
 */
async function meterModelCall(c: import('hono').Context): Promise<void> {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'chatMsgsCount', PLANS[tier].discoveryMsgsPerDay, 'daily', 'pro');
}

/** Pantry rows the reconciliation and shopping maths can reason about. */
async function loadPantryRows(db: DbClient, userId: string, wsId: string | null): Promise<PantryRow[]> {
  const rows = await db.query.pantryItems.findMany({
    where: (p, { and, eq, isNull }) =>
      and(isNull(p.deletedAt), wsId ? eq(p.workspaceId, wsId) : eq(p.ownerId, userId)),
    limit: 500,
  });
  return rows
    .filter((r) => r.status !== 'discarded' && r.status !== 'out_of_stock')
    .map((r) => ({
      id: r.id,
      name: r.customName ?? 'Ingredient',
      quantity: Number(r.quantity),
      unit: r.unit,
      lowThreshold: r.lowThreshold != null ? Number(r.lowThreshold) : null,
    }));
}

async function loadRecipe(db: DbClient, recipeId: string, userId: string, wsId: string | null) {
  const recipe = await db.query.recipes.findFirst({ where: (r, { eq }) => eq(r.id, recipeId) });
  if (!recipe || (recipe as { deletedAt?: Date | null }).deletedAt) throw err.notFound('Recipe not found');
  const ownedByUser = recipe.ownerId === userId;
  const ownedByWorkspace = wsId != null && recipe.workspaceId === wsId;
  if (!ownedByUser && !ownedByWorkspace) throw err.notFound('Recipe not found');
  return recipe;
}

async function loadRecipeLines(db: DbClient, recipeId: string): Promise<RecipeLine[]> {
  const rows = await db.query.recipeIngredients.findMany({
    where: (ri, { eq }) => eq(ri.recipeId, recipeId),
    orderBy: (ri, { asc }) => [asc(ri.lineOrder)],
  });
  return rows
    .filter((r) => !!r.name)
    .map((r) => ({
      name: r.name as string,
      quantity: r.quantity != null ? Number(r.quantity) : null,
      unit: r.unit,
    }));
}

/** Append an auditable tool-call entry to a run (FR-4.9 transparency). */
async function audit(
  db: DbClient,
  userId: string,
  wsId: string | null,
  agentType: string,
  tool: string,
  detail: string,
  output: { input: Record<string, unknown>; result: Record<string, unknown> },
  status: 'completed' | 'awaiting_confirm' = 'completed',
): Promise<string> {
  const [row] = await db
    .insert(s.agentRuns)
    .values({
      ownerId: userId,
      workspaceId: wsId,
      agentType,
      status,
      requiresConfirmation: status === 'awaiting_confirm',
      input: output.input as never,
      toolCalls: [{ tool, detail, at: new Date().toISOString() }] as never,
      output: output.result as never,
    })
    .returning({ id: s.agentRuns.id });
  return row!.id;
}

// ── 9. Pantry reconciliation after "I cooked this" ───────────────────────

const reconcileSchema = z.object({
  recipeId: z.string().uuid(),
  /** Cooked servings; omit to use the recipe's own yield. */
  servings: z.number().positive().optional(),
  /** false (default) only previews — nothing is deducted. */
  apply: z.boolean().default(false),
});

kitchenAgentRoutes.post('/pantry-reconcile', validate(reconcileSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof reconcileSchema>;
  const wsId = c.get('workspaceId') ?? null;

  const recipe = await loadRecipe(db, body.recipeId, user.id, wsId);
  let lines = await loadRecipeLines(db, body.recipeId);
  const baseServings = recipe.servings != null ? Number(recipe.servings) : null;
  if (body.servings && baseServings) {
    lines = scaleRecipe(lines, baseServings, body.servings).lines.map((l) => ({
      name: l.name,
      quantity: l.scaledQuantity,
      unit: l.unit,
    }));
  }

  const pantry = await loadPantryRows(db, user.id, wsId);
  const result = reconcilePantry(lines, pantry);
  const applied = body.apply && result.deductions.length > 0;

  if (applied) {
    for (const d of result.deductions) {
      await db.insert(s.pantryTransactions).values({
        pantryItemId: d.pantryItemId,
        delta: String(-Math.abs(Math.round(d.quantity * 1000) / 1000)),
        reason: 'cooked',
        refId: body.recipeId,
        actorId: user.id,
      });
      await db
        .update(s.pantryItems)
        .set({ quantity: String(d.after), status: d.after <= 0 ? 'out_of_stock' : 'in_stock', updatedAt: new Date() })
        .where(eq(s.pantryItems.id, d.pantryItemId));
    }
    await audit(
      db,
      user.id,
      wsId,
      'pantry_reconcile',
      'pantry.deduct',
      result.deductions.length + ' rows deducted after cooking',
      {
        input: { recipeId: body.recipeId, servings: body.servings ?? baseServings },
        result: { deductions: result.deductions, runOuts: result.runOuts },
      },
    );
  }

  return c.json({
    recipeId: body.recipeId,
    recipeTitle: recipe.title,
    servings: body.servings ?? baseServings,
    applied,
    deductions: result.deductions,
    runOuts: result.runOuts,
    unmatched: result.unmatched,
    needsReview: result.needsReview,
  });
});

// ── 10. Shopping-list agent ──────────────────────────────────────────────

const shoppingPlanSchema = z.object({
  recipeIds: z.array(z.string().uuid()).min(1).max(20),
  /** Create the Auto-buy draft cart so the cook only has to confirm. */
  createCart: z.boolean().default(true),
});

kitchenAgentRoutes.post('/shopping-plan', validate(shoppingPlanSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof shoppingPlanSchema>;
  const wsId = c.get('workspaceId') ?? null;

  const lines: RecipeLine[] = [];
  for (const recipeId of body.recipeIds) {
    await loadRecipe(db, recipeId, user.id, wsId);
    lines.push(...(await loadRecipeLines(db, recipeId)));
  }
  const pantry = await loadPantryRows(db, user.id, wsId);
  const plan = diffShopping(lines, pantry);

  let cartId: string | null = null;
  if (body.createCart && plan.totalItems > 0) {
    const [cart] = await db
      .insert(s.shoppingCarts)
      .values({ ownerId: user.id, workspaceId: wsId, state: 'draft', subtotalMinor: 0, priceCheckedAt: new Date() })
      .returning({ id: s.shoppingCarts.id });
    cartId = cart!.id;
    await db.insert(s.shoppingCartItems).values(
      plan.aisles.flatMap((group) =>
        group.items.map((item) => ({
          cartId: cartId!,
          name: item.name,
          quantity: String(Math.max(item.quantity, 0.01)),
          unit: item.unit,
          available: true,
        })),
      ),
    );
    // Auto-buy prices the draft while the cook reviews the aisle list.
    void triggerTask(c.env, 'grocery-price-refresh', { cartDraftId: cartId });
    await audit(db, user.id, wsId, 'shopping_list', 'cart.draftFromWeek', plan.totalItems + ' items drafted', {
      input: { recipeIds: body.recipeIds },
      result: { cartId, totalItems: plan.totalItems },
    });
  }

  return c.json({ ...plan, cartId });
});

// ── 11. Meal-plan agent ──────────────────────────────────────────────────

const mealPlanSchema = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  days: z.number().int().min(1).max(14).default(7),
  prepTimeBudgetMin: z.number().int().min(5).max(180).default(45),
  householdServings: z.number().int().min(1).max(20).default(2),
  dietTags: z.array(z.string()).max(6).default([]),
});

function addDays(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

kitchenAgentRoutes.post('/meal-plan', validate(mealPlanSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof mealPlanSchema>;

  const rows = await db.query.recipes.findMany({
    where: (r, { eq }) => eq(r.ownerId, user.id),
    limit: 100,
  });
  const candidates: PlanCandidate[] = rows
    .filter((r) => !(r as { deletedAt?: Date | null }).deletedAt && !!r.title)
    .map((r) => ({
      id: r.id,
      title: r.title as string,
      prepMinutes: r.prepMinutes ?? 20,
      cookMinutes: r.cookMinutes ?? 20,
      dietTags: r.dietTags ?? [],
      servings: r.servings != null ? Number(r.servings) : 2,
    }));

  const plan = planWeek(candidates, {
    days: body.days,
    prepTimeBudgetMin: body.prepTimeBudgetMin,
    dietTags: body.dietTags,
    householdServings: body.householdServings,
  });

  const plannedIds = [...new Set(plan.days.filter((d) => !d.leftoverOf).map((d) => d.recipeId))];
  const pantry = await loadPantryRows(db, user.id, c.get('workspaceId') ?? null);
  const needLines: RecipeLine[] = [];
  for (const id of plannedIds) needLines.push(...(await loadRecipeLines(db, id)));
  const shopping = diffShopping(needLines, pantry);

  return c.json({
    weekStart: body.weekStart,
    days: plan.days.map((d) => ({ ...d, date: addDays(body.weekStart, d.day - 1) })),
    totalPrepMinutes: plan.totalPrepMinutes,
    withinBudget: plan.withinBudget,
    notes: plan.notes,
    shopping: { aisles: shopping.aisles, totalItems: shopping.totalItems, notes: shopping.notes },
    candidatesConsidered: candidates.length,
  });
});

const mealPlanApplySchema = z.object({
  entries: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        recipeId: z.string().uuid(),
        servings: z.number().positive().default(2),
        slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).default('dinner'),
        note: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(14),
});

kitchenAgentRoutes.post('/meal-plan/apply', validate(mealPlanApplySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof mealPlanApplySchema>;
  const wsId = c.get('workspaceId') ?? null;

  for (const entry of body.entries) await loadRecipe(db, entry.recipeId, user.id, wsId);

  const created: string[] = [];
  for (const entry of body.entries) {
    const [row] = await db
      .insert(s.calendarEntries)
      .values({
        ownerId: user.id,
        workspaceId: wsId,
        recipeId: entry.recipeId,
        date: entry.date,
        slot: entry.slot,
        servings: String(entry.servings),
        note: entry.note ?? 'Planned by the meal-plan agent',
      })
      .returning({ id: s.calendarEntries.id });
    created.push(row!.id);
  }
  await audit(db, user.id, wsId, 'meal_plan', 'calendar.fillWeek', created.length + ' meals scheduled', {
    input: { entries: body.entries.length },
    result: { entryIds: created },
  });

  return c.json({ created: created.length, entryIds: created }, 201);
});

// ── 12. Substitution agent ───────────────────────────────────────────────

const substitutionAgentSchema = z.object({
  ingredient: z.string().min(1).max(120),
  /** What the cook refuses or is out of ("no ghee"), used to steer the model. */
  avoid: z.string().max(120).optional(),
  recipeTitle: z.string().max(200).optional(),
});

kitchenAgentRoutes.post('/substitutions', validate(substitutionAgentSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof substitutionAgentSchema>;

  // 1. Community graph — someone already verified this swap.
  const graphRows = await db.query.substitutions.findMany({
    where: (sub, { and, eq }) => and(eq(sub.fromKey, normalizeKey(body.ingredient)), eq(sub.status, 'active')),
    orderBy: (sub, { desc }) => [desc(sub.upvotes)],
    limit: 5,
  });
  const graph: Substitute[] = graphRows.map((r) => ({
    name: r.toKey.replace(/_/g, ' '),
    ratio: r.ratioText ?? '1:1',
    tasteImpact: r.flavorNote ?? r.techniqueDelta ?? 'Community-verified swap',
    confidence: 0.95,
    source: 'graph',
  }));

  // 2. Built-in rules — always available, no model, no quota.
  const rules = ruleSubstitutes(body.ingredient);

  // 3. Model for the case the rules do not cover.
  let model: Substitute[] = [];
  if (graph.length === 0 && rules.length === 0 && c.env.GEMINI_API_KEY) {
    await meterModelCall(c);
    try {
      // NF19 — the taste profile travels with every judgement call, so a swap
      // the cook already refuses (or is allergic to) is never proposed.
      const profile = await loadMemoryProfile(db, user.id);
      const prompt = 'Ingredient: ' + body.ingredient
        + (body.avoid ? '\nThe cook says: ' + body.avoid : '')
        + (body.recipeTitle ? '\nDish: ' + body.recipeTitle : '')
        + memoryBlock(profile);
      const out = await askJson(
        c.env.GEMINI_API_KEY,
        'You are Choply, a food-only substitution expert. Respond ONLY with JSON: {"swaps":[{"name":string,"ratio":string,"tasteImpact":string,"confidence":number}]}. Give at most 4 ranked, cookable swaps for Indian home cooking. Never suggest anything unsafe.',
        prompt,
      );
      const swaps = Array.isArray(out.swaps) ? (out.swaps as Array<Record<string, unknown>>) : [];
      model = swaps
        .filter((x) => typeof x.name === 'string')
        .map((x) => ({
          name: String(x.name),
          ratio: String(x.ratio ?? '1:1'),
          tasteImpact: String(x.tasteImpact ?? ''),
          confidence: Math.max(0, Math.min(1, Number(x.confidence ?? 0.6))),
          source: 'model' as const,
        }));
    } catch {
      model = [];
    }
  }

  const ranked = rankSubstitutes([graph, rules, model]);
  return c.json({ ingredient: body.ingredient, swaps: ranked });
});

// ── 13. Scale / convert agent ────────────────────────────────────────────

const scaleSchema = z.object({
  recipeId: z.string().uuid(),
  targetServings: z.number().positive().max(200),
});

kitchenAgentRoutes.post('/scale', validate(scaleSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof scaleSchema>;

  const recipe = await loadRecipe(db, body.recipeId, user.id, c.get('workspaceId') ?? null);
  const lines = await loadRecipeLines(db, body.recipeId);
  const from = recipe.servings != null ? Number(recipe.servings) : 2;
  const scaled = scaleRecipe(lines, from, body.targetServings);
  return c.json({ recipeId: body.recipeId, title: recipe.title, ...scaled });
});

const convertSchema = z
  .object({
    quantity: z.number().optional(),
    unit: z.string().max(20).optional(),
    toUnit: z.string().max(20).optional(),
    ingredient: z.string().max(120).optional(),
    ovenTemperature: z.object({ value: z.number(), from: z.enum(['C', 'F']) }).optional(),
  })
  .refine((v) => !!v.ovenTemperature || (v.quantity != null && !!v.unit && !!v.toUnit), {
    message: 'Provide either ovenTemperature or quantity+unit+toUnit',
  });

kitchenAgentRoutes.post('/convert', validate(convertSchema), async (c) => {
  const body = c.get('validated') as z.infer<typeof convertSchema>;
  if (body.ovenTemperature) {
    return c.json({ oven: convertOvenTemperature(body.ovenTemperature.value, body.ovenTemperature.from) });
  }
  const converted = convertUnit(body.quantity!, body.unit!, body.toUnit!, body.ingredient ?? '');
  if (!converted) {
    return c.json({
      converted: null,
      reason: 'These units do not convert without a density or a count-to-weight assumption.',
    });
  }
  return c.json({ converted, display: formatNumber(converted.value) + ' ' + converted.unit });
});

// ── 14. Leftover chain ───────────────────────────────────────────────────

const leftoverSchema = z.object({
  recipeId: z.string().uuid(),
  householdServings: z.number().int().min(1).max(20).default(2),
});

kitchenAgentRoutes.post('/leftovers', validate(leftoverSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof leftoverSchema>;
  const wsId = c.get('workspaceId') ?? null;

  const recipe = await loadRecipe(db, body.recipeId, user.id, wsId);
  const pantry = await loadPantryRows(db, user.id, wsId);
  const yieldServings = recipe.servings != null ? Number(recipe.servings) : body.householdServings;
  const surplusServings = Math.max(0, yieldServings - body.householdServings);
  const hints = leftoverHints(recipe.title ?? '', pantry);

  // Recipes in the library that would absorb the leftover produce.
  const rows = await db.query.recipes.findMany({ where: (r, { eq }) => eq(r.ownerId, user.id), limit: 60 });
  const perishable = pantry.filter((p) => ['produce', 'dairy'].includes(aisleFor(p.name)));
  const matches: Array<{ id: string; title: string; prepMinutes: number | null; uses: string[] }> = [];
  for (const row of rows) {
    if (row.id === body.recipeId || !row.title) continue;
    const lines = await loadRecipeLines(db, row.id);
    const uses = lines
      .filter((l) => {
        const name = l.name.toLowerCase();
        return perishable.some((p) => {
          const pn = p.name.toLowerCase();
          return pn.includes(name) || name.includes(pn);
        });
      })
      .map((l) => l.name);
    if (uses.length > 0) matches.push({ id: row.id, title: row.title, prepMinutes: row.prepMinutes, uses });
  }
  matches.sort((a, b) => b.uses.length - a.uses.length);

  let suggestion: string | null = null;
  if (c.env.GEMINI_API_KEY && surplusServings > 0) {
    await meterModelCall(c);
    try {
      const profile = await loadMemoryProfile(db, user.id);
      const prompt = 'Tonight: ' + (recipe.title ?? 'a dish') + '. Surplus: ' + surplusServings
        + ' servings.\nLeftover-friendly ingredients in the pantry: '
        + (perishable.map((p) => p.name).join(', ') || 'none listed') + '.'
        + memoryBlock(profile);
      const out = await askJson(
        c.env.GEMINI_API_KEY,
        'You are Choply, a food-only assistant. Respond ONLY with JSON: {"title":string,"why":string,"steps":[string]}. Suggest ONE dish for tomorrow built from the leftover ingredient list. Keep it under 20 minutes of prep.',
        prompt,
      );
      if (typeof out.title === 'string') suggestion = String(out.title) + ' — ' + String(out.why ?? '');
    } catch {
      suggestion = null;
    }
  }

  return c.json({
    recipeId: body.recipeId,
    recipeTitle: recipe.title,
    surplusServings,
    hints,
    suggestion,
    matches: matches.slice(0, 5),
  });
});

// ── 15. Multi-step plans with approval gates ─────────────────────────────

const proposePlanSchema = z.object({
  goal: z.string().min(3).max(600),
});

const PLAN_SYSTEM = 'You are Choply, a food-only kitchen agent. Respond ONLY with JSON: {"steps":[{"kind":"add_recipe"|"schedule_meal"|"order_items"|"deduct_pantry","title":string,"detail":string,"payload":object}]}. Rules: at most 6 steps. Every step must change the cook library, calendar, pantry or shopping cart - never a read. Keep titles under 60 characters. For add_recipe put {title, servings, ingredients:[{name,quantity,unit}], steps:[{position,text}]} in payload. For schedule_meal put {recipeId, date, slot, servings}. For order_items put {items:[{name,quantity,unit}]}. For deduct_pantry put {ingredient, quantity, unit}.';

kitchenAgentRoutes.post('/plans', validate(proposePlanSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof proposePlanSchema>;

  // Guardrail 1: scope. Off-topic asks are refused before any model spend.
  if (isLikelyOffTopic(body.goal)) throw err.validation(OFF_TOPIC_REFUSAL, { goal: ['not a food request'] });
  // Guardrail 2: config. No key, no plan — never a fake one.
  if (!c.env.GEMINI_API_KEY) throw err.provider('The planning agent needs the AI service');
  await meterModelCall(c);

  const profile = await loadMemoryProfile(db, user.id);
  const out = await askJson(
    c.env.GEMINI_API_KEY,
    PLAN_SYSTEM,
    'Goal: ' + body.goal + '\nToday: ' + new Date().toISOString().slice(0, 10) + memoryBlock(profile),
  );
  const proposed = Array.isArray(out.steps) ? (out.steps as Array<Record<string, unknown>>) : [];
  const steps = buildPlanSteps(
    proposed
      .filter((p) => typeof p.kind === 'string' && typeof p.title === 'string')
      .map((p) => ({
        kind: p.kind as PlanStep['kind'],
        title: String(p.title),
        detail: String(p.detail ?? ''),
        payload: (p.payload ?? {}) as Record<string, unknown>,
      })),
  );

  const wsId = c.get('workspaceId') ?? null;
  const runId = await audit(
    db,
    user.id,
    wsId,
    'plan',
    'plan.propose',
    steps.length + ' steps awaiting approval',
    { input: { goal: body.goal }, result: { goal: body.goal, steps } },
    'awaiting_confirm',
  );
  return c.json({ planId: runId, goal: body.goal, steps }, 201);
});

async function loadPlan(db: DbClient, planId: string, userId: string) {
  const run = await db.query.agentRuns.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, planId), eq(r.ownerId, userId), eq(r.agentType, 'plan')),
  });
  if (!run) throw err.notFound('Plan not found');
  const output = (run.output ?? {}) as { goal?: string; steps?: PlanStep[] };
  return { run, goal: output.goal ?? '', steps: output.steps ?? [] };
}

kitchenAgentRoutes.get('/plans/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const { run, goal, steps } = await loadPlan(db, c.req.param('id'), user.id);
  return c.json({ planId: run.id, goal, status: run.status, steps });
});

const approveStepSchema = z.object({ approve: z.boolean() });

kitchenAgentRoutes.post('/plans/:id/steps/:stepId', validate(approveStepSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof approveStepSchema>;
  const { run, goal, steps } = await loadPlan(db, c.req.param('id'), user.id);
  if (run.status === 'completed' || run.status === 'cancelled') throw err.conflict('Plan is already closed');

  const stepId = c.req.param('stepId');
  const step = steps.find((s) => s.id === stepId);
  if (!step) throw err.notFound('Step not found');
  if (step.status === 'applied') throw err.conflict('Step already applied');

  step.status = body.approve ? 'approved' : 'rejected';
  await db.update(s.agentRuns).set({ output: { goal, steps } as never }).where(eq(s.agentRuns.id, run.id));
  return c.json({ planId: run.id, steps });
});

/** Apply every approved step, in plan order. Nothing unapproved ever runs. */
kitchenAgentRoutes.post('/plans/:id/apply', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const wsId = c.get('workspaceId') ?? null;
  const { run, goal, steps } = await loadPlan(db, c.req.param('id'), user.id);
  if (run.status === 'completed') throw err.conflict('Plan already applied');

  const applied: string[] = [];
  const failed: Array<{ stepId: string; reason: string }> = [];

  for (const step of steps) {
    if (step.status !== 'approved') continue;
    try {
      await applyStep(db, user.id, wsId, step);
      step.status = 'applied';
      applied.push(step.id);
    } catch (e) {
      failed.push({ stepId: step.id, reason: e instanceof Error ? e.message : 'failed' });
    }
  }

  await db
    .update(s.agentRuns)
    .set({
      output: { goal, steps } as never,
      status: 'completed',
      confirmedAt: new Date(),
      confirmedBy: user.id,
      toolCalls: [
        ...((run.toolCalls as Array<Record<string, unknown>>) ?? []),
        ...applied.map((id) => ({ tool: 'plan.apply', detail: id, at: new Date().toISOString() })),
      ] as never,
    })
    .where(eq(s.agentRuns.id, run.id));

  return c.json({ planId: run.id, applied, failed, steps });
});

async function applyStep(db: DbClient, userId: string, wsId: string | null, step: PlanStep): Promise<void> {
  const payload = step.payload ?? {};

  if (step.kind === 'add_recipe') {
    const ingredients = Array.isArray(payload.ingredients) ? (payload.ingredients as Array<Record<string, unknown>>) : [];
    const steps = Array.isArray(payload.steps) ? (payload.steps as Array<Record<string, unknown>>) : [];
    const [recipe] = await db
      .insert(s.recipes)
      .values({
        ownerId: userId,
        workspaceId: wsId,
        createdBy: userId,
        sourceType: 'manual',
        title: String(payload.title ?? step.title),
        servings: String(Number(payload.servings ?? 2)),
        dietTags: [],
        tags: [],
      } as never)
      .returning({ id: s.recipes.id });
    for (const [i, ing] of ingredients.entries()) {
      await db.insert(s.recipeIngredients).values({
        recipeId: recipe!.id,
        lineOrder: i + 1,
        name: String(ing.name ?? ''),
        quantity: ing.quantity != null ? String(ing.quantity) : null,
        unit: ing.unit != null ? String(ing.unit) : null,
      });
    }
    for (const [i, st] of steps.entries()) {
      await db.insert(s.recipeSteps).values({
        recipeId: recipe!.id,
        stepOrder: Number(st.position ?? i + 1),
        text: String(st.text ?? ''),
      });
    }
    return;
  }

  if (step.kind === 'schedule_meal') {
    const recipeId = typeof payload.recipeId === 'string' ? payload.recipeId : null;
    if (!recipeId) throw new Error('schedule_meal needs a recipeId');
    // The plan payload is model output: re-validate the id against the caller
    // (owner or their workspace) instead of trusting whatever uuid it emitted.
    const owned = await db.query.recipes.findFirst({
      where: (r, { and, eq, or, isNull }) =>
        and(
          eq(r.id, recipeId),
          or(eq(r.ownerId, userId), wsId ? eq(r.workspaceId, wsId) : isNull(r.ownerId)),
        ),
      columns: { id: true },
    });
    if (!owned) throw new Error('schedule_meal: recipe not found for this user');
    await db.insert(s.calendarEntries).values({
      ownerId: userId,
      workspaceId: wsId,
      recipeId,
      date: String(payload.date ?? new Date().toISOString().slice(0, 10)),
      slot: String(payload.slot ?? 'dinner'),
      servings: String(Number(payload.servings ?? 2)),
      note: 'Planned by the kitchen agent',
    });
    return;
  }

  if (step.kind === 'order_items') {
    const items = Array.isArray(payload.items) ? (payload.items as Array<Record<string, unknown>>) : [];
    if (items.length === 0) throw new Error('order_items needs items');
    const [cart] = await db
      .insert(s.shoppingCarts)
      .values({ ownerId: userId, workspaceId: wsId, state: 'draft', subtotalMinor: 0, priceCheckedAt: new Date() })
      .returning({ id: s.shoppingCarts.id });
    await db.insert(s.shoppingCartItems).values(
      items.map((item) => ({
        cartId: cart!.id,
        name: String(item.name ?? ''),
        quantity: String(Number(item.quantity ?? 1)),
        unit: String(item.unit ?? 'pc'),
        available: true,
      })),
    );
    return;
  }

  if (step.kind === 'deduct_pantry') {
    const name = String(payload.ingredient ?? '');
    const quantity = Number(payload.quantity ?? 0);
    if (!name || quantity <= 0) throw new Error('deduct_pantry needs an ingredient and quantity');
    const row = await db.query.pantryItems.findFirst({
      where: (p, { and, eq, isNull }) => and(eq(p.ownerId, userId), isNull(p.deletedAt), eq(p.customName, name)),
    });
    if (!row) throw new Error('No pantry row for ' + name);
    const after = Math.max(0, Number(row.quantity) - quantity);
    await db.insert(s.pantryTransactions).values({
      pantryItemId: row.id,
      delta: String(-quantity),
      reason: 'cooked',
      actorId: userId,
    });
    await db.update(s.pantryItems).set({ quantity: String(after), updatedAt: new Date() }).where(eq(s.pantryItems.id, row.id));
    return;
  }

  throw new Error('Unsupported step: ' + step.kind);
}

// ── 16. Scheduled agents ─────────────────────────────────────────────────

kitchenAgentRoutes.get('/scheduled', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await db.query.agentSchedules.findFirst({ where: (a, { eq }) => eq(a.userId, user.id) });
  return c.json({
    weeklyDigest: row?.weeklyDigest ?? true,
    expiryAlerts: row?.expiryAlerts ?? true,
    priceWatch: row?.priceWatch ?? false,
    digestWeekday: row?.digestWeekday ?? 0,
    lastRunAt: row?.lastRunAt ?? null,
  });
});

const scheduleSchema = z.object({
  weeklyDigest: z.boolean(),
  expiryAlerts: z.boolean(),
  priceWatch: z.boolean(),
  digestWeekday: z.number().int().min(0).max(6).default(0),
});

kitchenAgentRoutes.put('/scheduled', validate(scheduleSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof scheduleSchema>;
  const existing = await db.query.agentSchedules.findFirst({ where: (a, { eq }) => eq(a.userId, user.id) });
  if (existing) {
    await db.update(s.agentSchedules).set(body as never).where(eq(s.agentSchedules.userId, user.id));
  } else {
    await db.insert(s.agentSchedules).values({ userId: user.id, ...body } as never);
  }
  return c.json(body);
});
// ── 19. The memory profile every agent reads ────────────────────────────

export interface MemoryProfile {
  preferences: string[];
  dislikes: string[];
  allergens: string[];
  conditions: string[];
  /** One compact block ready to paste into a prompt; empty for new cooks. */
  summary: string;
  memoryCount: number;
}

/**
 * Read the persisted taste profile.
 *
 * This is the single place agents learn who they are cooking for: the cooking
 * memory (likes, dislikes) and the health-guardian profile (allergens,
 * conditions). Allergens ride in the same block as everything else so a prompt
 * cannot leave them out by omission — a swap that adds ghee to a dairy-free
 * house is worse than no swap at all.
 */
export async function loadMemoryProfile(db: DbClient, userId: string): Promise<MemoryProfile> {
  const [recentMemories, dietary] = await Promise.all([
    db.query.memories.findMany({
      where: (m, { eq }) => eq(m.ownerId, userId),
      orderBy: (m, { desc }) => [desc(m.occurredAt)],
      limit: 20,
    }),
    db.query.dietaryProfiles.findMany({
      where: (d, { and, eq }) => and(eq(d.userId, userId), eq(d.active, true)),
      limit: 20,
    }),
  ]);

  const preferences = recentMemories.filter((m) => m.kind === 'preference' || m.kind === 'taste').map((m) => m.content);
  const dislikes = recentMemories.filter((m) => m.kind === 'dislike').map((m) => m.content);
  const allergens = [...new Set(dietary.flatMap((d) => d.allergens ?? []))];
  const conditions = [...new Set(dietary.flatMap((d) => d.conditions ?? []))];

  const summary = [
    preferences.length ? 'Likes: ' + preferences.slice(0, 6).join('; ') : '',
    dislikes.length ? 'Dislikes: ' + dislikes.slice(0, 6).join('; ') : '',
    allergens.length ? 'Never use (allergens): ' + allergens.join(', ') : '',
    conditions.length ? 'Health: ' + conditions.join(', ') : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { preferences, dislikes, allergens, conditions, summary, memoryCount: recentMemories.length };
}

/** Prompt suffix for the profile: a block, or nothing at all for a new cook. */
export function memoryBlock(profile: MemoryProfile): string {
  return profile.summary ? '\nWhat we know about this cook:\n' + profile.summary : '';
}

kitchenAgentRoutes.get('/memory-profile', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  return c.json(await loadMemoryProfile(db, user.id));
});

// ── 20. Audit trail ──────────────────────────────────────────────────────

kitchenAgentRoutes.get('/audit', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? 25)));
  const rows = await db.query.agentRuns.findMany({
    where: (r, { eq }) => eq(r.ownerId, user.id),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit,
  });
  return c.json({
    items: rows.map((r) => ({
      id: r.id,
      agentType: r.agentType,
      status: r.status,
      toolCalls: r.toolCalls ?? [],
      createdAt: r.createdAt,
      confirmedAt: r.confirmedAt,
      error: r.error ?? null,
    })),
  });
});
