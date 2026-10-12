// Substitution replan (FR-3.5, plain-requirement #3).
//
// When the user says "I don't like vanilla, I used chocolate", we need to:
//   1. Find every pending/active task that references the swapped ingredient
//      (for ingredient_addition tasks: by canonical id or name; for process
//      tasks: by name in the label).
//   2. Apply a quantity ratio (e.g., 1.5x more chocolate than vanilla).
//   3. Optionally apply a technique change (e.g., lower oven temp because
//      chocolate browns faster than vanilla). This rewrites any later process
//      task that mentions the affected technique (search keywords).
//   4. Use the DAG: tasks whose dependsOn[] chain includes a rewritten task
//      get re-resolved (their status flips to pending so the AI re-explains
//      them given the new context).
//   5. Announce the change with a clear summary.
//
// The function is pure: it takes the current task list + the substitution
// request and returns the new task list + an announcement string. Persistence
// is the caller's job (routes/partner.ts).

export type TaskKind = 'prep' | 'ingredient_addition' | 'process' | 'timer';

export interface ReplanInputTask {
  taskOrder: number;
  kind: TaskKind;
  label: string;
  status: 'pending' | 'active' | 'completed' | 'skipped';
  stepRef?: number | null;
  dependsOn: number[];
  payload?: Record<string, unknown> | null;
  replanGeneration?: number;
}

export interface ReplanInput {
  /** All session tasks (any status). We only mutate pending/active. */
  tasks: ReplanInputTask[];
  fromIngredient: string;
  toIngredient: string;
  /** Multiplier on the original quantity. Default 1 (no change). */
  quantityRatio?: number;
  /** Free-form technique note; if present, we rewrite later process tasks
   *  that match the technique keywords. */
  technique?: string;
  /** Allergens newly introduced (e.g., "nuts" if the swap brings in nuts).
   *  Forces requiresConfirm (docs/09 §11 double-confirm). */
  allergens?: string[];
  /** Explicit prep steps the swap forces (server may also derive them from
   *  `technique` via derivePrepTasks). Inserted before rewritten tasks. */
  prepTasks?: string[];
}

export interface InsertedPrep {
  label: string;
  /** Insert BEFORE this task order (orders shift to make room). */
  insertBeforeOrder: number;
}

export interface ReplanOutput {
  /** The patched task list (only pending/active mutated; completed preserved). */
  tasks: ReplanInputTask[];
  /** Human-readable announcement. */
  announcement: string;
  /** Task orders that were rewritten. */
  rewrittenOrders: number[];
  /** Bumped replan generation (max existing + 1). */
  replanGeneration: number;
  /** New prep tasks to insert (with order-shift applied by the caller). */
  insertedPrep: InsertedPrep[];
  /** Timer task orders invalidated by the swap (caller cancels them). */
  invalidatedTimerOrders: number[];
  /** True when the swap introduces an allergen — caller must confirm first. */
  requiresConfirm: boolean;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function replanSubstitution(input: ReplanInput): ReplanOutput {
  const { tasks, fromIngredient, toIngredient, quantityRatio, technique, allergens, prepTasks } = input;
  const ratio = quantityRatio && quantityRatio > 0 ? quantityRatio : 1;
  const needle = fromIngredient.toLowerCase();
  const generation = Math.max(0, ...tasks.map((t) => t.replanGeneration ?? 0)) + 1;

  // Categorize tasks once.
  const rewrittenOrders: number[] = [];
  const out: ReplanInputTask[] = tasks.map((t) => ({ ...t, payload: t.payload ? { ...t.payload } : null, dependsOn: [...t.dependsOn] }));
  const outByOrder = new Map(out.map((t) => [t.taskOrder, t]));

  // 1) Mutate pending/active ingredient_addition tasks. We match by name in
  // the label (the algorithm emits "Add 100g vanilla"-style labels) OR by an
  // exact name match in the payload.
  for (const t of out) {
    if (t.status !== 'pending' && t.status !== 'active') continue;
    if (t.kind !== 'ingredient_addition') continue;
    const p = t.payload as { ingredientId?: string; ingredientLineOrder?: number; quantity?: number; unit?: string | null; name?: string } | null;
    const matches = labelMatchesIngredient(t.label, needle)
      || (p?.name ? p.name.toLowerCase() === needle : false)
      || (p?.ingredientId ? p.ingredientId === fromIngredient : false);
    if (!matches) continue;
    t.label = t.label.replace(new RegExp(`\\b${escapeRegExp(fromIngredient)}\\b`, 'gi'), toIngredient);
    if (p && typeof p.quantity === 'number' && ratio !== 1) {
      p.quantity = roundQty(p.quantity * ratio);
    }
    t.replanGeneration = generation;
    rewrittenOrders.push(t.taskOrder);
  }

  // 2) Mutate pending/active process tasks. If a technique is given, every
  // later process step gets the technique note appended (because the order
  // of operations may have changed: e.g., "fold in chocolate last" instead
  // of "cream with butter"). We also still rewrite any process whose label
  // mentions the original ingredient by name.
  for (const t of out) {
    if (t.status !== 'pending' && t.status !== 'active') continue;
    if (t.kind !== 'process') continue;
    const lower = t.label.toLowerCase();
    const ingMatch = lower.includes(needle);
    if (ingMatch) {
      t.label = t.label.replace(new RegExp(`\\b${escapeRegExp(fromIngredient)}\\b`, 'gi'), toIngredient);
      t.replanGeneration = generation;
      rewrittenOrders.push(t.taskOrder);
    } else if (technique && t.taskOrder > minRewrittenOrder(rewrittenOrders)) {
      // Append the technique note so the AI re-asserts the step in light of
      // the change. This is the conservative path: we don't pretend to know
      // which steps are affected, we just flag every later step for review.
      t.label = `${t.label} (note: ${technique})`;
      t.replanGeneration = generation;
      rewrittenOrders.push(t.taskOrder);
    }
  }

  // 3) DAG re-resolution: any pending task whose dependsOn[] chain now
  // includes a rewritten task is flipped to 'pending' so the AI re-asserts
  // it (the assumption is that the order of operations or quantity changed).
  // We don't re-pend tasks that were already active; we only flag downstream
  // pending tasks as 'pending' (which they already are) and tag them with the
  // new replanGeneration so the worker re-derives the guidance text.
  const rewrittenSet = new Set(rewrittenOrders);
  for (const t of out) {
    if (t.status !== 'pending') continue;
    const dependsOnRewritten = t.dependsOn.some((order) => rewrittenSet.has(order));
    if (dependsOnRewritten) {
      t.replanGeneration = generation;
    }
  }

  // 4) Timer invalidation (docs/09 §4.4 invalidateTimerIds): pending/active
  // TIMER tasks that mention the swapped ingredient no longer apply (e.g. a
  // "rest the cream sauce 5 min" timer after cream was swapped out). They are
  // marked skipped here; the route cancels the matching session_timers rows.
  const invalidatedTimerOrders: number[] = [];
  for (const t of out) {
    if (t.status !== 'pending' && t.status !== 'active') continue;
    if (t.kind !== 'timer') continue;
    if (t.label.toLowerCase().includes(needle)) {
      t.status = 'skipped';
      t.replanGeneration = generation;
      t.payload = { ...(t.payload ?? {}), invalidatedByReplan: generation, substitution: { from: fromIngredient, to: toIngredient } };
      invalidatedTimerOrders.push(t.taskOrder);
    }
  }

  // 5) Forced prep insertion (FR-3.5 "soak cashews 20 min → NEW prep task"):
  // explicit prepTasks plus technique-derived ones (derivePrepTasks) are
  // inserted BEFORE the earliest rewritten task so they run first.
  const derived = [...(prepTasks ?? []), ...derivePrepTasks(technique, toIngredient)];
  const insertedPrep: InsertedPrep[] = [];
  if (derived.length > 0 && rewrittenOrders.length > 0) {
    const anchor = Math.min(...rewrittenOrders);
    for (const label of derived) {
      if (!out.some((t) => t.kind === 'prep' && t.label.toLowerCase() === label.toLowerCase() && (t.status === 'pending' || t.status === 'active'))) {
        insertedPrep.push({ label, insertBeforeOrder: anchor });
      }
    }
  }

  // 6) Compose the announcement.
  const parts: string[] = [];
  parts.push(`Swapped ${fromIngredient} → ${toIngredient}`);
  if (ratio !== 1) parts.push(`at ${ratio}× quantity`);
  if (rewrittenOrders.length > 0) parts.push(`updated ${rewrittenOrders.length} task${rewrittenOrders.length === 1 ? '' : 's'}`);
  if (technique) parts.push(`technique: ${technique}`);
  if (insertedPrep.length > 0) parts.push(`added ${insertedPrep.length} prep step${insertedPrep.length === 1 ? '' : 's'} (${insertedPrep.map((p) => p.label).join('; ')})`);
  if (invalidatedTimerOrders.length > 0) parts.push(`cancelled ${invalidatedTimerOrders.length} timer${invalidatedTimerOrders.length === 1 ? '' : 's'} that no longer apply`);
  const introduced = (allergens ?? []).filter((a) => a.trim().length > 0);
  const requiresConfirm = introduced.length > 0;
  if (requiresConfirm) {
    // docs/09 §11 food-allergy double-confirm: explicit consent BEFORE
    // continuing — the route holds persistence until confirmed:true.
    parts.push(`⚠️ introduces ${introduced.join(', ')} — please confirm to continue`);
  }
  const announcement = parts.join('; ') + '.';

  void outByOrder; // referenced to keep Map allocation in scope
  return { tasks: out, announcement, rewrittenOrders, replanGeneration: generation, insertedPrep, invalidatedTimerOrders, requiresConfirm };
}

/**
 * Derive forced prep steps from a free-form technique note (FR-3.5).
 * Conservative pattern list — unknown techniques yield nothing (the process
 * rewrite in step 2 still flags later steps for review).
 */
export function derivePrepTasks(technique: string | undefined, toIngredient: string): string[] {
  if (!technique) return [];
  const out: string[] = [];
  const text = technique.toLowerCase();
  const soak = text.match(/soak[^.]*?(\d+)\s*(min|hour)/);
  if (soak) out.push(`Soak ${toIngredient} ${soak[1]} ${soak[2]}${Number(soak[1]) === 1 ? '' : 's'} before blending`);
  else if (/soak/.test(text)) out.push(`Soak ${toIngredient} before use`);
  const preheat = text.match(/preheat[^.]*?(\d+)\s*°?\s*[cf]/);
  if (preheat) out.push(`Preheat oven to ${preheat[1]}° (${technique.slice(0, 80)})`);
  else if (/preheat/.test(text)) out.push(`Preheat oven (${technique.slice(0, 80)})`);
  if (/\b(marinate|marination)\b/.test(text)) out.push(`Marinate ${toIngredient} (${technique.slice(0, 80)})`);
  if (/\b(thaw|defrost)\b/.test(text)) out.push(`Thaw ${toIngredient} fully before cooking`);
  if (/\b(chill|refrigerate)\b/.test(text)) out.push(`Chill ${toIngredient} (${technique.slice(0, 60)})`);
  if (/\b(drain|rinse)\b/.test(text)) out.push(`Drain and rinse ${toIngredient}`);
  if (/\b(roast|toast)\b/.test(text) && /\b(nut|cashew|almond|peanut|spice)/.test(text)) {
    out.push(`Dry-roast ${toIngredient} before grinding`);
  }
  return [...new Set(out)].slice(0, 3);
}

function labelMatchesIngredient(label: string, needle: string): boolean {
  // Match "Add X onion" or "Add onion" — case-insensitive.
  return label.toLowerCase().includes(needle);
}

function minRewrittenOrder(orders: number[]): number {
  if (orders.length === 0) return Number.POSITIVE_INFINITY;
  return Math.min(...orders);
}

/** Round to a sensible cooking quantity (no 1.37 eggs). */
function roundQty(q: number): number {
  if (q >= 10) return Math.round(q);
  if (q >= 1) return Math.round(q * 4) / 4; // quarters
  return Math.round(q * 8) / 8; // eighths
}
