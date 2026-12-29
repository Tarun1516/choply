// F4 agent brain: consumes queued agent_runs and executes them for real inside
// a BOUNDED TOOL-LOOP (FR-4.1/FR-4.9). Every run gets at most
// LIMITS.maxAgentToolCalls tool invocations, LIMITS.maxAgentWallClockMs of wall
// clock, and a LIMITS.maxAgentCostInr model-cost budget ($0.0005 fake cost per
// Gemini call). Each iteration makes ONE Gemini structured-output call that
// either requests a tool or emits the final answer; every model decision and
// every tool invocation is logged into the run's toolCalls array.
// Shopping and recipe_improvement are confirm-before-act (docs/10 §5) — they
// stop at `awaiting_confirm` with their draft in `output`, and the apply phase
// runs only after the user approves (confirm route flips the row back to queued
// with confirmedAt set, which re-enters this job in apply mode).
import { task } from '@trigger.dev/sdk/v3';
import { asc, desc, eq, sql, and, gte, lte } from 'drizzle-orm';
import {
  agentRuns,
  budgetEntries,
  calendarEntries,
  dietaryProfiles,
  ingredients,
  memories,
  pantryItems,
  pantryTransactions,
  recipeIngredients,
  recipes,
  sessionEvents,
  shoppingCarts,
  shoppingCartItems,
  substitutions,
  teamTasks,
  workspaceMembers,
} from '@uneats/db';
import { LIMITS } from '@uneats/shared';
import { trackEvent, ANALYTICS_EVENTS } from '@uneats/shared';
import { db } from './_db';
import { generateJson, usageCostUsd, type TokenUsage } from '../src/lib/gemini';
import { routeModel } from '@uneats/ai';
import { runOutcome } from '../src/lib/agentOutcome';

type ToolCall = { tool: string; detail: string; at: string };

/**
 * FR-4.9 real cost metering: every model call reports usageMetadata; the run
 * accumulates input/output tokens and prices them at Flash rates (docs/03
 * §2.3). COST_PER_MODEL_CALL_USD survives only as the fail-safe estimate
 * when a response carries no usage block.
 */
const COST_PER_MODEL_CALL_USD = 0.0005;
const USD_TO_INR = 83;
/** Model calls the INR cost cap buys (8 INR ⇒ sits above the 25-call cap). */
export /** Which routing-table task each agent resolves its model from (docs/09 §1:
 *  frontier reasoning only for Event Planning + Recipe Improvement, §6). */
const AGENT_TASK_BY_TYPE: Record<string, 'agent_cheap' | 'agent_complex'> = {
  event_planning: 'agent_complex',
  recipe_improvement: 'agent_complex',
};

const MAX_MODEL_CALLS_BY_COST = Math.floor(LIMITS.maxAgentCostInr / (COST_PER_MODEL_CALL_USD * USD_TO_INR));

/** The routing task this run resolves its model from. */
const agentTaskFor = (type: string): 'agent_cheap' | 'agent_complex' =>
  AGENT_TASK_BY_TYPE[type] ?? 'agent_cheap';

const FOOD_ANALYST = 'You are Uneats, a food-only assistant. Respond ONLY with compact JSON. No prose.';

const SYSTEM_BY_TYPE: Record<string, string> = {
  nutrition: `${FOOD_ANALYST} You are a nutrition coach. Given recipe content or a food description, estimate calories and macros per serving and suggest at most 3 healthier swaps. JSON shape: {"perServing":{"kcal":number,"proteinG":number,"carbsG":number,"fatG":number},"notes":string,"swaps":[string]}`,
  budget: `${FOOD_ANALYST} You are a budget agent. Given items with optional prices, produce spend estimates and cheaper substitutions with typical Indian grocery prices in INR. JSON shape: {"estimatedTotalInr":number,"lines":[{"name":string,"estInr":number}],"cheaperSwaps":[string],"notes":string}`,
  learning: `${FOOD_ANALYST} You are a cooking teacher. Explain the requested technique concisely with numbered steps and one common mistake. JSON shape: {"title":string,"steps":[string],"commonMistake":string,"practiceIdea":string}`,
  recipe_improvement: `${FOOD_ANALYST} You improve recipes. Given a recipe, propose concrete improvements as an accept/reject diff. Never claim to have edited anything. JSON shape: {"summary":string,"changes":[{"section":"ingredients"|"steps","before":string,"after":string,"reason":string}]}`,
  event_planning: `${FOOD_ANALYST} You plan event menus. Scale quantities for the guest count, propose a cook-day timeline. JSON shape: {"menu":[{"dish":string,"servingsMultiplier":number}],"shoppingSummary":[string],"timeline":[string]}`,
  kitchen_management: `${FOOD_ANALYST} You manage a kitchen. Given pantry + upcoming meals, produce a prep list and restock suggestions. JSON shape: {"prepList":[string],"restock":[string],"wasteWarnings":[string]}`,
  shopping: `${FOOD_ANALYST} You draft grocery carts. Given missing items, return cart lines with realistic Indian quick-commerce prices in paise-minor INR. JSON shape: {"items":[{"name":string,"quantity":number,"unit":string,"unitPriceMinor":number}],"notes":string}`,
  meal_plan_optimizer: `${FOOD_ANALYST} You optimize a week of meals against a BUDGET. Use the pantry first (especially items expiring soon), respect the household's dietary profiles, and produce a 7-day plan whose projected grocery spend fits the budget. Propose calendar entries — NEVER write them. If the budget cannot be met, say so and give the cheapest feasible plan. JSON shape: {"days":[{"date":string,"slot":string,"recipeId":string,"title":string}],"projectedSpendMinor":number,"budgetMinor":number,"budgetMet":boolean,"shoppingItems":[{"name":string,"quantity":number,"unit":string,"unitPriceMinor":number}],"notes":string}`,
};

/** Deep link for a grocery platform. Checkout only ever PREPARES; it never spends. */
function buildCheckoutDeeplink(platform: string, cartId: string): string {
  const paths: Record<string, string> = {
    blinkit: 'https://blinkit.com/s/?q=',
    zepto: 'https://www.zepto.com/search?q=',
    instamart: 'https://www.swiggy.com/instamart/search/',
    bigbasket: 'https://www.bigbasket.com/search?q=',
    ondc: 'https://ondc.org/checkout?cart=',
  };
  return `${paths[platform] ?? 'https://ondc.org/checkout?cart='}${encodeURIComponent(cartId)}`;
}

/** Scoped toolsets (FR-4.1): exactly what each agent type may call. */
const TOOLS_BY_TYPE: Record<string, string[]> = {
  shopping: [
    'recipes.read', 'pantry.read', 'pantry.list', 'pantry.getExpiring', 'memory.recent',
    'cart.draft', 'cart.price_compare', 'cart.checkout_handoff', 'budget.log',
  ],
  nutrition: ['recipes.read', 'pantry.read', 'pantry.list', 'memory.recent'],
  budget: [
    'recipes.read', 'pantry.read', 'pantry.list', 'pantry.getExpiring', 'memory.recent',
    'cart.draft', 'cart.price_compare', 'budget.log',
  ],
  learning: ['recipes.read', 'memory.recent', 'calendar.events'],
  recipe_improvement: ['recipes.read', 'memory.recent'],
  event_planning: ['recipes.read', 'pantry.read', 'pantry.list', 'calendar.read', 'calendar.propose', 'scaling.scale'],
  kitchen_management: ['recipes.read', 'pantry.read', 'pantry.list', 'pantry.getExpiring', 'calendar.read', 'team.assignTask', 'team.logWastage'],
  meal_plan_optimizer: [
    'recipes.read', 'recipes.search', 'pantry.read', 'pantry.list', 'pantry.getExpiring',
    'calendar.read', 'calendar.propose', 'cart.draft', 'memory.recent', 'dietary.read', 'substitutions.graph',
  ],
};

const LOOP_PROTOCOL = `
You run inside a tool loop. Respond ONLY with compact JSON — exactly ONE of:
{"action":"tool","tool":"<tool name>","args":{...}} to request ONE tool call, or
{"action":"final","output":{...your answer in the JSON shape above...}} to finish.
Use tools before answering whenever they would improve the answer; never repeat a call whose result you already have.`;

function toolDocs(tools: string[]): string {
  const docs: Record<string, string> = {
    'recipes.read': '{recipeId?: string} → full recipe body (falls back to the request recipe id)',
    'pantry.read': '{} → current pantry stock',
    'pantry.list': '{} → current pantry stock',
    'pantry.getExpiring': '{} → pantry items expiring within 3 days',
    'calendar.read': '{} → upcoming planned meals',
    'calendar.events': '{sessionId?: string, limit?: number=10} → recent Partner session events (substitutions, vision flags, replans)',
    'memory.recent': '{} → 20 most recent memories (past cooks/purchases — suppress duplicates)',
    'cart.draft': '{items:[{name, quantity, unit, unitPriceMinor?}]} → creates a DRAFT cart (nothing is purchased)',
    'budget.log': '{amountInr?: number, amountMinor?: number, label?: string, sourceType?: "manual"|"cart"|"receipt"} → records spend',
    'calendar.propose': '{entries:[{date:"YYYY-MM-DD", slot, servings, recipeId}]} → PROPOSES calendar entries (never writes)',
    'scaling.scale': '{recipeId, baseServings, targetServings} → unit-aware scaled ingredient list (FR-10.2)',
    'team.assignTask': '{assigneeId, label, kind?: "prep"|"restock"|"cleanup"|"other", priority?: "low"|"normal"|"high", dueAt?: ISO timestamp} → records a kitchen task (Team tier)',
    'team.logWastage': '{pantryItemId, quantity, reason} → records wastage in pantry_transactions',
    'recipes.search': '{query: string} → up to 10 library recipes matching the title/ingredient text',
    'dietary.read': '{} → the household\'s active health-guardian profiles (allergies/conditions to respect)',
    'substitutions.graph': '{fromKey: string, toKey?: string} → community substitution knowledge for an ingredient pair',
  };
  return tools.map((t) => `- ${t}: ${docs[t] ?? '{}'}`).join('\n');
}

interface LoopDecision {
  action?: 'tool' | 'final';
  tool?: string;
  args?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

export interface ProposedTeamWrite {
  tool: 'team.assignTask' | 'team.logWastage';
  args: Record<string, unknown>;
}

type Db = ReturnType<typeof db>;

/**
 * Execute an approved kitchen team write (FR-4.1 confirm-before-act for
 * shared-data mutation). Called ONLY from the apply phase (after the user
 * confirmed) — the analysis loop merely PROPOSES these (see execTool cases).
 */
export async function execTeamWrite(
  d: Db,
  run: { id: string; ownerId: string; workspaceId: string | null },
  tool: string,
  args: Record<string, unknown>,
): Promise<{ detail: string; observation: string }> {
  if (tool === 'team.assignTask') {
    if (!run.workspaceId) return { detail: 'no workspace', observation: 'team.assignTask needs workspace scope.' };
    const assignee = typeof args.assigneeId === 'string' ? args.assigneeId : '';
    const label = typeof args.label === 'string' ? args.label.slice(0, 200) : '';
    const kind = typeof args.kind === 'string' && ['prep', 'restock', 'cleanup', 'other'].includes(args.kind) ? args.kind : 'prep';
    const priority = typeof args.priority === 'string' && ['low', 'normal', 'high'].includes(args.priority) ? args.priority : 'normal';
    if (!assignee || !label) return { detail: 'rejected: missing args', observation: 'team.assignTask needs assigneeId + label.' };
    // The worker runs as service role (no RLS backstop), so the assignee is
    // re-validated here: a model-chosen id must be a member of THIS workspace.
    const [member] = await d
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, run.workspaceId), eq(workspaceMembers.userId, assignee)));
    if (!member) return { detail: 'rejected: assignee not in workspace', observation: 'That user is not a member of this workspace.' };
    const dueAt = typeof args.dueAt === 'string' ? new Date(args.dueAt) : null;
    await d.insert(teamTasks).values({
      workspaceId: run.workspaceId,
      createdBy: run.ownerId,
      assignedTo: assignee,
      title: label,
      kind,
      priority,
      status: 'todo',
      dueAt: dueAt && !isNaN(dueAt.getTime()) ? dueAt : null,
      sourceRunId: run.id,
    } as never);
    return { detail: `assigned to ${assignee.slice(0, 8)}`, observation: `Task "${label}" assigned to ${assignee.slice(0, 8)}; visible in workspace tasks.` };
  }
  if (tool === 'team.logWastage') {
    const pid = typeof args.pantryItemId === 'string' ? args.pantryItemId : '';
    const qty = Number(args.quantity) || 0;
    if (!pid || qty <= 0) return { detail: 'rejected: missing args', observation: 'team.logWastage needs pantryItemId + positive quantity.' };
    // Service role has no RLS backstop: the pantry item must belong to the run
    // owner or the run's workspace, never to a stranger named by the model.
    const [item] = await d
      .select({ id: pantryItems.id, ownerId: pantryItems.ownerId, workspaceId: pantryItems.workspaceId })
      .from(pantryItems)
      .where(eq(pantryItems.id, pid));
    const owned = item && (item.ownerId === run.ownerId || (run.workspaceId != null && item.workspaceId === run.workspaceId));
    if (!owned) return { detail: 'rejected: pantry item not found', observation: 'No such pantry item for this user.' };
    await d.insert(pantryTransactions).values({
      pantryItemId: pid as never,
      delta: -Math.abs(qty) as never,
      reason: 'expired_discard' as never,
      actorId: run.ownerId,
    } as never);
    return { detail: `wastage ${qty}`, observation: `Logged ${qty} units of wastage for ${pid.slice(0, 8)}.` };
  }
  return { detail: 'unknown team tool', observation: `Unknown team write ${tool}.` };
}

export const agentRun = task({
  id: 'agent-run',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 5_000, factor: 2 },
  run: runAgent,
});

/** The run itself, exported so a host without Trigger.dev (the local stack)
 *  can execute a queued run in-process instead of leaving it queued forever.
 *  `agentRun` above is the deployed scheduler; this is the same work. */
export async function runAgent(payload: { runId: string }) {
    const d = db();
    const [run] = await d.select().from(agentRuns).where(eq(agentRuns.id, payload.runId));
    if (!run) throw new Error(`run ${payload.runId} not found`);
    if (run.status === 'completed' || run.status === 'failed') return { skipped: true };

    const type = run.agentType;
    const baseSystem = SYSTEM_BY_TYPE[type];
    if (!baseSystem) throw new Error(`no handler for agent type ${type}`);
    const allowedTools = TOOLS_BY_TYPE[type] ?? [];

    // Apply phase: the user approved a confirmation-gated draft — materialise it.
    const isApplyPhase = Boolean(run.confirmedAt) && run.requiresConfirmation;

    await d.update(agentRuns).set({ status: 'running', modelChain: [] }).where(eq(agentRuns.id, run.id));
    const calls: ToolCall[] = [{ tool: 'session.start', detail: isApplyPhase ? `apply approved ${type} draft` : `${type} run`, at: new Date().toISOString() }];
    const started = Date.now();

    // Cumulative real model cost for this run (FR-4.9 transparency + cap).
    let costUsd = 0;
    let modelCalls = 0;
    // Distinct models actually called this run, in first-use order. Written to
    // agent_runs.model_chain so the audit trail matches the real traffic.
    const modelsUsed: string[] = [];
    const recordModel = (m: string) => {
      if (!modelsUsed.includes(m)) modelsUsed.push(m);
    };
    let inTokens = 0;
    let outTokens = 0;

    try {
      // Undefined until the loop (or an apply phase) produces a final answer.
      let output: Record<string, unknown> | undefined;
      let requiresConfirmation = false;
      // True once the model has actually produced a final answer.
      let answered = false;

      if (isApplyPhase && type === 'kitchen_management') {
        // ── Kitchen apply: execute the team writes the user approved ──
        // (FR-4.1 confirm-before-act for shared-data mutation, docs/10 §5).
        const approved = ((run.output as { proposedTeamWrites?: Array<{ tool: string; args: Record<string, unknown> }> } | null)?.proposedTeamWrites ?? []);
        for (const w of approved) {
          const r = await execTeamWrite(d, run, w.tool, w.args);
          calls.push({ tool: w.tool, detail: r.detail, at: new Date().toISOString() });
        }
        output = { ...(run.output as Record<string, unknown>), appliedTeamWrites: approved.length };
        calls.push({ tool: 'team.writes.applied', detail: `${approved.length} approved writes`, at: new Date().toISOString() });
      } else if (isApplyPhase && type === 'shopping') {
        // ── Shopping apply: create the real draft cart from the approved output ──
        const prev = (run.output as { items?: Array<{ name: string; quantity: number; unit: string; unitPriceMinor: number }> }) ?? {};
        calls.push({ tool: 'cart.create', detail: `${prev.items?.length ?? 0} items`, at: new Date().toISOString() });
        const subtotal = (prev.items ?? []).reduce((a, i) => a + (i.unitPriceMinor ?? 0) * (i.quantity ?? 1), 0);
        const [cart] = await d
          .insert(shoppingCarts)
          .values({
            ownerId: run.ownerId,
            workspaceId: run.workspaceId,
            agentRunId: run.id,
            state: 'draft',
            subtotalMinor: subtotal,
            priceCheckedAt: new Date(),
          })
          .returning({ id: shoppingCarts.id });
        if (prev.items?.length && cart) {
          await d.insert(shoppingCartItems).values(
            prev.items.map((i) => ({
              cartId: cart.id,
              name: i.name,
              quantity: String(i.quantity ?? 1),
              unit: i.unit ?? 'g',
              unitPriceMinor: i.unitPriceMinor ?? null,
            })),
          );
        }
        output = { cartId: cart?.id, itemCount: prev.items?.length ?? 0, subtotalMinor: subtotal };
        calls.push({ tool: 'cart.drafted', detail: `cart ${cart?.id}`, at: new Date().toISOString() });
      } else if (isApplyPhase && type === 'recipe_improvement') {
        // Recipe Improvement apply (FR-4.6): on approval, materialize a new
        // recipe_versions row capturing the diff-merged recipe, then bump
        // recipes.currentVersion to point at the new version. The original
        // recipe is never mutated — versioning is append-only.
        const input = (run.input ?? {}) as { text?: string; recipeId?: string };
        const originalRecipeId = input.recipeId;
        if (originalRecipeId) {
          try {
            const { applyRecipeImprovement } = await import('../src/lib/recipeImprovement');
            const out = await applyRecipeImprovement(d, {
              runId: run.id,
              recipeId: originalRecipeId,
              actorId: run.ownerId,
              diff: run.output,
            });
            output = { ...output as Record<string, unknown>, acceptedDiff: run.output, materialized: out };
            calls.push({ tool: 'recipe.version.create', detail: `version ${out.version} for ${originalRecipeId.slice(0, 8)}`, at: new Date().toISOString() });
          } catch (e) {
            // Apply failure is non-fatal — we still record the acceptance so
            // the user isn't blocked, but we log it for ops follow-up.
            calls.push({ tool: 'recipe.version.create', detail: `failed: ${e instanceof Error ? e.message : String(e)}`, at: new Date().toISOString() });
            output = { acceptedDiff: run.output, note: 'User accepted this improvement proposal. Materialization failed — retry from the run history.' };
          }
        } else {
          output = { acceptedDiff: run.output, note: 'User accepted this improvement proposal.' };
          calls.push({ tool: 'diff.accepted', detail: 'recorded (no recipeId — no version materialized)', at: new Date().toISOString() });
        }
      } else {
        // ── Analysis phase: bounded tool-loop (FR-4.1) ──
        const input = (run.input ?? {}) as { text?: string; recipeId?: string };
        const request = input.text ? `\n\nREQUEST: ${input.text.slice(0, 2000)}` : '';

        const observations: string[] = [];
        const calendarProposals: unknown[] = [];
        const capsHit: string[] = [];
        let executedTools = 0; // bootstrap reads + loop tool calls, capped by LIMITS
        let modelFailures = 0;
        let draftCartId: string | null = null;
        // FR-4.1: shared-data writes proposed (not executed) in analysis.
        const pendingTeamWrites: ProposedTeamWrite[] = [];

        const log = (tool: string, detail: string) => calls.push({ tool, detail, at: new Date().toISOString() });

        /** Price one model call from its real usage; fail-safe when absent. */
        const chargeUsage = (u: TokenUsage | null, where: string, model?: string) => {
          if (u) {
            inTokens += u.inTokens;
            outTokens += u.outTokens;
            // Price against the model actually used, not always Flash.
            costUsd += usageCostUsd(u, model ? (/pro/i.test(model) ? 'pro' : 'flash') : 'flash');
            log('gemini.usage', `${where}: +${u.inTokens}in/+${u.outTokens}out tokens ($${costUsd.toFixed(6)} total)`);
          } else {
            costUsd += COST_PER_MODEL_CALL_USD;
          }
        };

        // Executes one scoped tool against the DB and logs it — EVERY call
        // (success, skip, or error) lands in the run's toolCalls array.
        const execTool = async (tool: string, args: Record<string, unknown>): Promise<void> => {
          executedTools++;
          let detail = '';
          let observation = '';
          try {
            switch (tool) {
              case 'recipes.read': {
                const rid = typeof args.recipeId === 'string' && args.recipeId ? args.recipeId : input.recipeId;
                if (!rid) {
                  detail = 'skipped: no recipeId';
                  observation = 'No recipe id available for recipes.read.';
                  break;
                }
                const [r] = await d.select({ title: recipes.title, body: recipes.body }).from(recipes).where(eq(recipes.id, rid));
                if (!r) { detail = `${rid} not found`; observation = `Recipe ${rid} does not exist.`; break; }
                // FR-4.3 grounding: pull nutritionPer100g for each ingredient the
                // recipe uses so the nutrition agent can sum rather than guess.
                const ing = await d
                  .select({ name: recipeIngredients.name, qty: recipeIngredients.quantity, unit: recipeIngredients.unit, nutrition: ingredients.nutritionPer100g })
                  .from(recipeIngredients)
                  .leftJoin(ingredients, eq(ingredients.id, recipeIngredients.ingredientId))
                  .where(eq(recipeIngredients.recipeId, rid));
                const nutritionTable = ing
                  .map((i) => `${i.name}${i.nutrition ? ` (per 100g ${JSON.stringify(i.nutrition)})` : ''}`)
                  .join('; ');
                detail = r.title ?? 'untitled';
                observation = `RECIPE ${r.title}: ${JSON.stringify(r.body).slice(0, 3000)}\nNUTRITION REFERENCE: ${nutritionTable.slice(0, 1500)}`;
                break;
              }
              case 'pantry.read':
              case 'pantry.list': {
                const rows = await d
                  .select({ name: pantryItems.customName, qty: pantryItems.quantity, unit: pantryItems.unit, status: pantryItems.status })
                  .from(pantryItems)
                  .where(eq(pantryItems.ownerId, run.ownerId))
                  .limit(100);
                detail = `${rows.length} items`;
                observation = `PANTRY: ${JSON.stringify(rows).slice(0, 3000)}`;
                break;
              }
              case 'pantry.getExpiring': {
                // "Expiring soon" = within 3 days (matches the tool doc at the
                // catalog + PRD F8.2 default window). Both bounds required: the
                // lower keeps future items from showing as already-expired, the
                // upper stops this returning ALL unexpired stock.
                const rows = await d
                  .select({ name: pantryItems.customName, qty: pantryItems.quantity, unit: pantryItems.unit, expiryDate: pantryItems.expiryDate, status: pantryItems.status })
                  .from(pantryItems)
                  .where(and(
                    eq(pantryItems.ownerId, run.ownerId),
                    gte(pantryItems.expiryDate, sql`current_date`),
                    lte(pantryItems.expiryDate, sql`current_date + interval '3 days'`),
                  ))
                  .limit(50);
                detail = `${rows.length} expiring`;
                observation = `EXPIRING: ${JSON.stringify(rows).slice(0, 2000)}`;
                break;
              }
              case 'calendar.events': {
                const sessionId = typeof args.sessionId === 'string' && args.sessionId ? args.sessionId : null;
                const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
                const baseWhere = sessionId
                  ? and(eq(sessionEvents.sessionId, sessionId))
                  : sql`session_id in (select id from partner_sessions where owner_id = ${run.ownerId}::uuid)`;
                const rows = await d
                  .select({ kind: sessionEvents.kind, payload: sessionEvents.payload, createdAt: sessionEvents.createdAt })
                  .from(sessionEvents)
                  .where(baseWhere)
                  .orderBy(desc(sessionEvents.createdAt))
                  .limit(limit);
                detail = `${rows.length} events`;
                observation = `SESSION EVENTS (substitutions, replans, vision flags): ${JSON.stringify(rows).slice(0, 3000)}`;
                break;
              }
              case 'scaling.scale': {
                const recipeId = String(args.recipeId ?? input.recipeId ?? '');
                const base = Number(args.baseServings) || 4;
                const target = Number(args.targetServings) || base;
                if (!recipeId) { detail = 'missing recipeId'; observation = 'scaling.scale needs recipeId.'; break; }
                const ing = await d
                  .select({ name: recipeIngredients.name, qty: recipeIngredients.quantity, unit: recipeIngredients.unit })
                  .from(recipeIngredients)
                  .where(eq(recipeIngredients.recipeId, recipeId));
                const factor = target / base;
                const lines = ing.map((row) => ({
                  name: row.name,
                  quantity: row.qty != null ? Number(row.qty) * factor : null,
                  unit: row.unit,
                  baseQuantity: row.qty != null ? Number(row.qty) : null,
                }));
                detail = `factor ${factor.toFixed(2)}`;
                observation = `SCALED INGREDIENTS (${recipeId} ×${factor.toFixed(2)}): ${JSON.stringify(lines).slice(0, 4000)}`;
                break;
              }
              case 'team.assignTask': {
                // FR-4.1 confirm-before-act: shared-data writes are PROPOSED in
                // the analysis loop and EXECUTED only in the apply phase.
                if (!isApplyPhase) {
                  pendingTeamWrites.push({ tool: 'team.assignTask', args: { ...(args as Record<string, unknown>) } });
                  detail = 'proposed — awaiting user confirm';
                  observation = `PROPOSED team.assignTask(${JSON.stringify(args).slice(0, 300)}). It will run only after the user confirms.`;
                  break;
                }
                ({ detail, observation } = await execTeamWrite(d, run, 'team.assignTask', (args ?? {}) as Record<string, unknown>));
                break;
              }
              case 'team.logWastage': {
                if (!isApplyPhase) {
                  pendingTeamWrites.push({ tool: 'team.logWastage', args: { ...(args as Record<string, unknown>) } });
                  detail = 'proposed — awaiting user confirm';
                  observation = `PROPOSED team.logWastage(${JSON.stringify(args).slice(0, 300)}). It will run only after the user confirms.`;
                  break;
                }
                ({ detail, observation } = await execTeamWrite(d, run, 'team.logWastage', (args ?? {}) as Record<string, unknown>));
                break;
              }
              case 'calendar.read': {
                const rows = await d
                  .select({ date: calendarEntries.date, slot: calendarEntries.slot, servings: calendarEntries.servings, recipeId: calendarEntries.recipeId })
                  .from(calendarEntries)
                  .where(eq(calendarEntries.ownerId, run.ownerId))
                  .orderBy(asc(calendarEntries.date))
                  .limit(30);
                detail = `${rows.length} entries`;
                observation = `UPCOMING MEALS: ${JSON.stringify(rows).slice(0, 2000)}`;
                break;
              }
              case 'memory.recent': {
                const rows = await d
                  .select({ kind: memories.kind, content: memories.content, occurredAt: memories.occurredAt })
                  .from(memories)
                  .where(eq(memories.ownerId, run.ownerId))
                  .orderBy(desc(memories.occurredAt))
                  .limit(20);
                detail = `${rows.length} memories`;
                observation = `RECENT MEMORY (duplicate-suppression context): ${JSON.stringify(rows).slice(0, 2500)}`;
                break;
              }
              case 'cart.draft': {
                if (draftCartId) {
                  detail = `already drafted ${draftCartId}`;
                  observation = `Draft cart already exists for this run: ${draftCartId}`;
                  break;
                }
                const items = Array.isArray(args.items)
                  ? (args.items as Array<Record<string, unknown>>).filter((i) => typeof i?.name === 'string')
                  : [];
                const subtotal = items.reduce((a, i) => a + (Number(i.unitPriceMinor) || 0) * Math.max(1, Number(i.quantity) || 1), 0);
                const [cart] = await d
                  .insert(shoppingCarts)
                  .values({
                    ownerId: run.ownerId,
                    workspaceId: run.workspaceId,
                    agentRunId: run.id,
                    state: 'draft',
                    subtotalMinor: Math.round(subtotal),
                    priceCheckedAt: new Date(),
                  })
                  .returning({ id: shoppingCarts.id });
                draftCartId = cart?.id ?? null;
                if (draftCartId && items.length > 0) {
                  await d.insert(shoppingCartItems).values(
                    items.map((i) => {
                      const price = Number(i.unitPriceMinor);
                      return {
                        cartId: draftCartId!,
                        name: String(i.name),
                        quantity: String(Math.max(1, Number(i.quantity) || 1)),
                        unit: typeof i.unit === 'string' ? i.unit : 'g',
                        unitPriceMinor: Number.isFinite(price) && price > 0 ? Math.round(price) : null,
                      };
                    }),
                  );
                }
                detail = `cart ${draftCartId} (${items.length} items, ₹${(subtotal / 100).toFixed(0)})`;
                observation = `Draft cart created: ${draftCartId}. It will NOT be purchased until the user confirms.`;
                break;
              }
              // P2-29: these two were declared in the tool catalogue but had no
              // handler, so the agent could draft a cart and then had nothing to
              // price it or hand it off with — "no runtime tool can search or buy".
              case 'cart.price_compare': {
                const cartId = typeof args.cartId === 'string' ? args.cartId : draftCartId;
                if (!cartId) {
                  detail = 'rejected: no cart';
                  observation = 'cart.price_compare needs a cartId (draft a cart first).';
                  break;
                }
                const [cart] = await d.select().from(shoppingCarts).where(eq(shoppingCarts.id, cartId));
                if (!cart || cart.ownerId !== run.ownerId) {
                  // Ownership check: a tool call must never reach another user's cart.
                  detail = 'rejected: cart not found';
                  observation = 'No such cart for this user.';
                  break;
                }
                const items = await d.select().from(shoppingCartItems).where(eq(shoppingCartItems.cartId, cartId));
                const quoted = items.filter((i) => (i.quotes as unknown[] | null)?.length);
                const missing = items.length - quoted.length;
                // Quotes are fetched by groceryPriceRefresh.job, not here: an agent
                // turn must not block on a third-party HTTP call.
                await d.update(shoppingCarts).set({ priceCheckedAt: new Date() }).where(eq(shoppingCarts.id, cartId));
                const best = quoted
                  .map((i) => {
                    const q = (i.quotes as Array<{ platform: string; priceInr: number; available?: boolean }> | null)?.[0];
                    return q ? { name: i.name, platform: q.platform, priceInr: q.priceInr } : null;
                  })
                  .filter((x): x is { name: string; platform: string; priceInr: number } => x !== null)
                  .sort((a, b) => a.priceInr - b.priceInr);
                detail = `${quoted.length}/${items.length} priced`;
                observation =
                  best.length > 0
                    ? `Cheapest: ${best.map((b) => `${b.name} ₹${b.priceInr} @${b.platform}`).join(', ')}.` +
                      (missing > 0 ? ` ${missing} item(s) still unpriced.` : '')
                    : `No quotes yet for ${items.length} item(s); price refresh is still pending.`;
                break;
              }
              case 'cart.checkout_handoff': {
                const cartId = typeof args.cartId === 'string' ? args.cartId : draftCartId;
                if (!cartId) {
                  detail = 'rejected: no cart';
                  observation = 'cart.checkout_handoff needs a cartId.';
                  break;
                }
                const [cart] = await d.select().from(shoppingCarts).where(eq(shoppingCarts.id, cartId));
                if (!cart || cart.ownerId !== run.ownerId) {
                  detail = 'rejected: cart not found';
                  observation = 'No such cart for this user.';
                  break;
                }
                const platform =
                  typeof args.platform === 'string'
                    ? args.platform
                    : ((cart.checkoutDeeplink?.split('//')[1]?.split('.')[0] ?? 'platform') as string);
                // SAFETY: this never places an order. It produces a deeplink the
                // user must open, and `ondc_init` only records the intent. Any
                // spend still goes through the confirmed checkout endpoint with
                // its own plan gate and mandate.
                const deeplink = buildCheckoutDeeplink(platform, cartId);
                await d
                  .update(shoppingCarts)
                  .set({ checkoutDeeplink: deeplink, state: 'confirmed' })
                  .where(eq(shoppingCarts.id, cartId));
                draftCartId = null;
                detail = `handoff to ${platform}`;
                observation = `Prepared checkout on ${platform}. NOTHING has been purchased — the user must open ${deeplink} and confirm.`;
                break;
              }
              case 'budget.log': {
                const rawMinor = typeof args.amountMinor === 'number' ? args.amountMinor : Number(args.amountInr ?? 0) * 100;
                const amountMinor = Math.round(rawMinor);
                const src =
                  typeof args.sourceType === 'string' && ['manual', 'cart', 'receipt'].includes(args.sourceType)
                    ? (args.sourceType as 'manual' | 'cart' | 'receipt')
                    : 'manual';
                if (!(amountMinor > 0)) {
                  detail = 'rejected: non-positive amount';
                  observation = 'budget.log needs a positive amount (amountInr or amountMinor).';
                  break;
                }
                await d.insert(budgetEntries).values({
                  ownerId: run.ownerId,
                  workspaceId: run.workspaceId,
                  sourceType: src,
                  label: typeof args.label === 'string' ? args.label.slice(0, 200) : null,
                  amountMinor,
                });
                detail = `₹${(amountMinor / 100).toFixed(0)} ${src}`;
                observation = `Logged ₹${(amountMinor / 100).toFixed(2)} (${src}).`;
                break;
              }
              case 'calendar.propose': {
                // Proposals NEVER write (docs/09 §7.6): they ride the run output
                // for explicit user acceptance; the calendar is only mutated by
                // a separate confirmed action.
                const entries = Array.isArray(args.entries) ? args.entries : [];
                calendarProposals.push(...entries);
                detail = `${entries.length} proposed (not written)`;
                observation = 'Entries recorded as PROPOSALS in the output. Nothing was written to the calendar.';
                break;
              }
              case 'recipes.search': {
                const q = typeof args.query === 'string' ? args.query.trim() : '';
                if (!q) { detail = 'skipped: no query'; observation = 'recipes.search needs a query.'; break; }
                const rows = await d
                  .select({ id: recipes.id, title: recipes.title, servings: recipes.servings })
                  .from(recipes)
                  .where(and(eq(recipes.ownerId, run.ownerId), sql`${recipes.title} ilike ${'%' + q + '%'}`))
                  .limit(10);
                detail = `${rows.length} matches`;
                observation = `LIBRARY MATCHES: ${JSON.stringify(rows).slice(0, 2000)}`;
                break;
              }
              case 'dietary.read': {
                const rows = await d
                  .select({
                    memberName: dietaryProfiles.memberName,
                    kind: dietaryProfiles.kind,
                    severity: dietaryProfiles.severity,
                    allergens: dietaryProfiles.allergens,
                    conditions: dietaryProfiles.conditions,
                  })
                  .from(dietaryProfiles)
                  .where(and(eq(dietaryProfiles.userId, run.ownerId), eq(dietaryProfiles.active, true)));
                detail = `${rows.length} profiles`;
                observation = `HEALTH GUARDIAN PROFILES (hard constraints — never propose anything conflicting): ${JSON.stringify(rows).slice(0, 2000)}`;
                break;
              }
              case 'substitutions.graph': {
                const fromKey = typeof args.fromKey === 'string' ? args.fromKey.toLowerCase().trim().replace(/\s+/g, '_') : '';
                if (!fromKey) { detail = 'skipped: no fromKey'; observation = 'substitutions.graph needs fromKey.'; break; }
                const rows = await d
                  .select({
                    fromKey: substitutions.fromKey,
                    toKey: substitutions.toKey,
                    ratioText: substitutions.ratioText,
                    techniqueDelta: substitutions.techniqueDelta,
                    flavorNote: substitutions.flavorNote,
                    useCount: substitutions.useCount,
                  })
                  .from(substitutions)
                  .where(and(eq(substitutions.fromKey, fromKey), eq(substitutions.status, 'active')))
                  .limit(5);
                detail = `${rows.length} known swaps`;
                observation = `COMMUNITY SUBSTITUTIONS for "${fromKey}": ${JSON.stringify(rows).slice(0, 1500)}`;
                break;
              }
              default:
                detail = 'unknown tool';
                observation = `Unknown tool "${tool}". Available: ${allowedTools.join(', ')}.`;
            }
          } catch (e) {
            detail = `error: ${e instanceof Error ? e.message : String(e)}`;
            observation = `Tool ${tool} failed — continue without it.`;
          }
          log(tool, detail);
          observations.push(`${tool} → ${observation}`);
        };

        // Deterministic bootstrap reads (logged + counted like any tool call) so
        // every agent starts from ground truth before the model steers the loop.
        if (input.recipeId && allowedTools.includes('recipes.read')) await execTool('recipes.read', {});
        if ((type === 'shopping' || type === 'kitchen_management') && allowedTools.includes('pantry.list')) await execTool('pantry.list', {});
        if ((type === 'kitchen_management' || type === 'event_planning') && allowedTools.includes('calendar.read')) await execTool('calendar.read', {});
        if ((type === 'shopping' || type === 'budget') && allowedTools.includes('memory.recent')) await execTool('memory.recent', {});
        if (type === 'meal_plan_optimizer') {
          if (allowedTools.includes('pantry.getExpiring')) await execTool('pantry.getExpiring', {});
          if (allowedTools.includes('calendar.read')) await execTool('calendar.read', {});
          if (allowedTools.includes('dietary.read')) await execTool('dietary.read', {});
        }

        const systemInstruction = `${baseSystem}${LOOP_PROTOCOL}\n\nYour tools:\n${toolDocs(allowedTools)}`;
        const buildPrompt = () =>
          [
            `AGENT TYPE: ${type}`,
            request.trim(),
            observations.length ? `\nOBSERVATIONS:\n${observations.join('\n').slice(-12_000)}` : '\nNo tool results yet.',
            '\nDecide the NEXT single action ("tool") or finish ("final").',
          ].join('\n');

        // The loop: hard bounds on tool calls, wall clock, and model-call cost.
        for (let step = 0; executedTools < LIMITS.maxAgentToolCalls && step <= LIMITS.maxAgentToolCalls; step++) {
          if (Date.now() - started >= LIMITS.maxAgentWallClockMs) {
            capsHit.push('wall_clock');
            break;
          }
          if (modelCalls + 1 > MAX_MODEL_CALLS_BY_COST) {
            capsHit.push('cost');
            break;
          }

          let decision: LoopDecision;
          try {
            decision = await generateJson<LoopDecision>({
              prompt: buildPrompt(),
              systemInstruction,
              task: agentTaskFor(type),
              onUsage: (u: TokenUsage, m?: string) => chargeUsage(u, 'decide', m),
              onModel: (m) => recordModel(m),
            });
          } catch (e) {
            log('gemini.decide', `error: ${e instanceof Error ? e.message : String(e)}`);
            observations.push('gemini.decide → failed/malformed response.');
            if (++modelFailures >= 3) {
              capsHit.push('model_errors');
              break;
            }
            continue;
          }
          modelFailures = 0;
          modelCalls++;
          log('gemini.decide', `step ${modelCalls}`);

          if (decision.action === 'final' && decision.output && typeof decision.output === 'object') {
            output = decision.output;
            answered = true;
            break;
          }
          const tool = typeof decision.tool === 'string' ? decision.tool : '';
          if (!tool || !allowedTools.includes(tool)) {
            observations.push(`Rejected "${tool || '(none)'}" — not in this agent's toolset.`);
            continue;
          }
          await execTool(tool, decision.args ?? {});
        }

        // If the loop ended WITHOUT a model "final" (cap hit or repeated model
        // failures), synthesise one from the observations when any budget
        // remains — otherwise report the cap honestly instead of guessing.
        if (output === undefined) {
          // (TS: `output` is definitely unassigned here — the only assignment
          // inside the loop is followed immediately by `break`.)
          let synthesized: Record<string, unknown> | null = null;
          const timeLeft = LIMITS.maxAgentWallClockMs - (Date.now() - started);
          if (timeLeft > 5_000 && modelCalls < MAX_MODEL_CALLS_BY_COST) {
            try {
              synthesized = await generateJson<Record<string, unknown>>({
                prompt: `${request.trim()}\n\nOBSERVATIONS:\n${observations.join('\n').slice(-12_000)}\n\nProduce the FINAL answer now in the required JSON shape.`,
                systemInstruction: baseSystem,
                task: agentTaskFor(type),
                onUsage: (u: TokenUsage, m?: string) => chargeUsage(u, 'finalize', m),
                onModel: (m) => recordModel(m),
              });
              modelCalls++;
              log('gemini.finalize', 'cap synthesis');
            } catch (e) {
              log('gemini.finalize', `error: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
          answered = synthesized !== null;
          output =
            synthesized ??
            {
              note: 'The AI did not answer, so this run was not counted.',
              capsHit: capsHit.length ? capsHit : ['tool_calls'],
              toolCallsUsed: executedTools,
            };
        }

        if (capsHit.length) output = { ...output, capNotes: capsHit };
        if (calendarProposals.length) output = { ...output, calendarProposals };
        if (draftCartId) output = { ...output, cartId: draftCartId };

        // Event Planning → Shopping Agent handoff (FR-4.7, plain-requirement #4).
        // When the run is event_planning and the model produced a shoppingSummary,
        // we treat the summary as a consolidated shopping list and auto-draft a
        // cart in pending state. The run stays in awaiting_confirm so the user
        // reviews the event menu + the cart draft together; checkout is never
        // auto-triggered from event planning alone.
        if (type === 'event_planning' && Array.isArray((output as { shoppingSummary?: unknown[] }).shoppingSummary) && (output as { shoppingSummary: unknown[] }).shoppingSummary.length > 0) {
          try {
            const { handoffEventToShopping } = await import('../src/lib/eventToShopping');
            const handoff = await handoffEventToShopping(d, {
              ownerId: run.ownerId,
              workspaceId: run.workspaceId ?? null,
              runId: run.id,
              summary: (output as { shoppingSummary: string[] }).shoppingSummary,
            });
            if (handoff?.cartId) {
              output = { ...output, shoppingCartId: handoff.cartId, shoppingCartStatus: 'draft' };
            }
          } catch (e) {
            // Handoff is best-effort; the event plan itself is still useful.
            log('event.shopping.handoff', e instanceof Error ? e.message : String(e));
          }
        }
        calls.push({ tool: 'gemini.generateJson', detail: `${modelCalls} model calls, ${executedTools} tools, ${Date.now() - started}ms`, at: new Date().toISOString() });

        // Confirm-before-act gates (docs/10 §5): money + recipe mutation drafts
        // stop here for explicit human approval.
        if (type === 'shopping') {
          requiresConfirmation = true;
          output = { ...output, awaiting: 'cart_draft_approval' };
        }
        if (type === 'recipe_improvement') {
          requiresConfirmation = true;
          output = { ...output, awaiting: 'improvement_diff_approval' };
        }
        if (type === 'event_planning' && (output as { shoppingCartId?: string }).shoppingCartId) {
          // Event Planning auto-drafted a shopping cart from the menu's
          // shoppingSummary. We need explicit user confirmation before the
          // cart can be checked out (the cart itself has its own awaiting
          // state; this just signals the user that an event plan created one).
          requiresConfirmation = true;
          output = { ...output, awaiting: 'event_plan_review' };
        }
        if (type === 'kitchen_management' && pendingTeamWrites.length > 0) {
          // FR-4.1 confirm-before-act for shared-data mutation: the proposed
          // team writes execute in the apply phase after user approval.
          requiresConfirmation = true;
          output = { ...output, awaiting: 'team_writes_approval', proposedTeamWrites: pendingTeamWrites };
        }
      }

      // Single status vocabulary (docs/05 §18 + @uneats/shared AgentRunStatus):
      // queued|running|awaiting_confirm|completed|failed|cancelled.
      const outcome = runOutcome({ isApplyPhase: Boolean(isApplyPhase), answered, requiresConfirmation });
      const finalStatus = outcome.status;
      // Nothing to approve when there is no answer.
      if (finalStatus === 'failed') requiresConfirmation = false;
      // FR-4.9: real token totals ride the output so Run History shows them.
      if (output && (inTokens > 0 || outTokens > 0)) {
        output = { ...output, usage: { inTokens, outTokens, modelCalls } };
      }
      await d
        .update(agentRuns)
        .set({
          status: finalStatus,
          output: output as never,
          toolCalls: calls as never,
          requiresConfirmation,
          costUsd: costUsd.toFixed(6),
          // The models actually called, collected from generateJson's onModel.
          // Previously this wrote the *routed* model regardless of what
          // generateJson did, and generateJson ignored the route entirely.
          modelChain: modelsUsed.length ? modelsUsed : [routeModel(agentTaskFor(type))],
          error: finalStatus === 'failed' ? { message: 'The AI did not answer.' } : null,
          confirmedAt: isApplyPhase ? run.confirmedAt : null,
        })
        .where(eq(agentRuns.id, run.id));

      // Meter the run against the caller's plan cap (PRD §9.4) — jsonb_set
      // increments just this agent's key, leaving sibling counters intact.
      //
      // Every use of `type` is cast to text: jsonb_build_object is variadic
      // "any", so an untyped parameter there has no inferable type and
      // Postgres rejects the whole statement ("could not determine data type
      // of parameter $2") AFTER the run has already done its model work.
      if (outcome.meter) {
        await d.execute(sql`
          insert into usage_counters (user_id, period_kind, period_start, agent_runs)
          values (${run.ownerId}::uuid, 'monthly', date_trunc('month', now()), jsonb_build_object(${type}::text, 1))
          on conflict (user_id, period_start, period_kind) do update set
            agent_runs = jsonb_set(
              usage_counters.agent_runs,
              array[${type}::text],
              to_jsonb(coalesce((usage_counters.agent_runs ->> ${type}::text)::int, 0) + 1)
            )
        `);
      }

      // FR-4.9 / PRD §11: every agent run is a first-class telemetry event.
      if (run.agentType === 'event_planning') {
        trackEvent(process.env, run.ownerId, ANALYTICS_EVENTS.mealPlanOptimized, { runId: run.id });
      }
      trackEvent(process.env, run.ownerId, ANALYTICS_EVENTS.agentRun, {
        agent: type,
        tools: calls.length,
        model_calls: modelCalls,
        status: finalStatus,
      });

      return { ok: true, type, modelCalls };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await d
        .update(agentRuns)
        .set({ status: 'failed', error: { message }, toolCalls: calls as never })
        .where(eq(agentRuns.id, run.id));
      throw e;
    }
}
