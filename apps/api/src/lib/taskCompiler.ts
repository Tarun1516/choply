// Task compiler (FR-3.7): converts a recipe's structured ingredients + steps
// into an ordered, DAG-aware task list for a Cooking Partner session.
//
// Task kinds:
//   - prep:                mise en place before any cooking starts
//   - ingredient_addition: add an ingredient (one per recipe_ingredients row)
//   - process:             a numbered step from recipe_steps
//   - timer:               a duration attached to a process step
//
// DAG (`dependsOn` is a list of taskOrder values this task must wait on):
//   - prep tasks for step N depend on the process task of step N-1
//   - ingredient_addition tasks for ingredients in step N depend on the
//     process task of step N-1 (you add ingredients as you reach the step
//     that needs them, not all up front)
//   - process task of step N depends on the process task of step N-1
//   - timer task of step N depends on the process task of step N
//
// `expectedState` from recipe_steps is attached to the process task payload
// so the vision path-check (FR-3.4) can compare the user's frame to the
// expected state of the active step.

export type TaskKind = 'prep' | 'ingredient_addition' | 'process' | 'timer';

export interface CompiledTask {
  taskOrder: number;
  kind: TaskKind;
  label: string;
  status: 'pending' | 'active';
  stepRef?: number;
  dependsOn: number[];
  timerMinutes?: number;
  payload?: Record<string, unknown>;
}

export interface CompileInput {
  /** Recipe ingredients in line order. */
  ingredients: Array<{
    lineOrder: number;
    ingredientId?: string | null;
    name?: string | null;
    quantity?: string | number | null;
    unit?: string | null;
    groupHeader?: string | null;
  }>;
  /** Recipe steps in step order. */
  steps: Array<{
    stepOrder: number;
    text: string;
    timerSeconds?: number | null;
    expectedState?: string | null;
    /** Map of stepOrder -> list of ingredient lineOrders used in this step.
     *  Heuristic: a step's text mentions the ingredient by name (case-insensitive).
     *  If absent we fall back to "all ingredients used in step N >= stepOrder of
     *  last non-empty group header". */
    ingredientLineOrders?: number[];
  }>;
  /** Free-form prep tasks (mise en place) — derived from group headers and
   *  any 'optional' ingredients that should be staged early. */
  prepTasks?: Array<{ label: string; lineOrders: number[] }>;
}

export interface CompileOutput {
  tasks: CompiledTask[];
  /** Map of taskOrder -> the lineOrder of the ingredient that it adds
   *  (only set for kind === 'ingredient_addition'). */
  ingredientTaskIndex: Map<number, number>;
}

const PREP_LABEL = 'Prep all ingredients';
const PREP_DEPENDS_ON_FIRST = true;

export function compileRecipeTasks(input: CompileInput): CompileOutput {
  const tasks: CompiledTask[] = [];
  const ingredientTaskIndex = new Map<number, number>();

  const steps = [...input.steps].sort((a, b) => a.stepOrder - b.stepOrder);
  const ingredients = [...input.ingredients].sort((a, b) => a.lineOrder - b.lineOrder);

  // ── Step 1: optional explicit prep tasks from the recipe author ──
  const explicitPrep = input.prepTasks ?? [];
  let order = 1;
  const prepTaskOrders: number[] = [];
  for (const p of explicitPrep) {
    const taskOrder = order++;
    tasks.push({
      taskOrder,
      kind: 'prep',
      label: p.label,
      status: 'pending',
      dependsOn: [],
      payload: { ingredientLineOrders: p.lineOrders },
    });
    prepTaskOrders.push(taskOrder);
  }

  // ── Step 2: a single "Prep all ingredients" task if no explicit prep ──
  if (prepTaskOrders.length === 0) {
    const taskOrder = order++;
    tasks.push({
      taskOrder,
      kind: 'prep',
      label: PREP_LABEL,
      status: 'pending',
      dependsOn: [],
      payload: { ingredientLineOrders: ingredients.map((i) => i.lineOrder) },
    });
    prepTaskOrders.push(taskOrder);
  }

  // ── Step 3: for each step, emit process + ingredient_addition tasks ──
  // We track the most-recent process task order so dependents know what to wait on.
  let lastProcessOrder: number | null = PREP_DEPENDS_ON_FIRST ? prepTaskOrders[0] ?? null : null;

  for (const step of steps) {
    // 3a: ingredient_addition tasks for the ingredients used in this step.
    // If the recipe author didn't annotate, use the heuristic: all ingredients
    // whose lineOrder falls within this step's range.
    const usedLineOrders = step.ingredientLineOrders ?? guessIngredientsForStep(step, ingredients, steps);

    for (const lineOrder of usedLineOrders) {
      const ing = ingredients.find((i) => i.lineOrder === lineOrder);
      if (!ing) continue;
      const taskOrder = order++;
      tasks.push({
        taskOrder,
        kind: 'ingredient_addition',
        label: ingredientLabel(ing),
        status: 'pending',
        dependsOn: lastProcessOrder !== null ? [lastProcessOrder] : [],
        payload: {
          ingredientLineOrder: lineOrder,
          ingredientId: ing.ingredientId ?? null,
          quantity: ing.quantity != null ? Number(ing.quantity) : null,
          unit: ing.unit ?? null,
        },
      });
      ingredientTaskIndex.set(taskOrder, lineOrder);
    }

    // 3b: the process task for this step.
    const processOrder = order++;
    tasks.push({
      taskOrder: processOrder,
      kind: 'process',
      label: step.text.slice(0, 500),
      status: steps.length === 1 || step.stepOrder === 1 ? 'active' : 'pending',
      stepRef: step.stepOrder,
      dependsOn: lastProcessOrder !== null ? [lastProcessOrder] : [],
      payload: step.expectedState ? { expectedState: step.expectedState } : undefined,
    });
    lastProcessOrder = processOrder;

    // 3c: timer task attached to this step (if it has a duration).
    if (step.timerSeconds && step.timerSeconds > 0) {
      const timerOrder = order++;
      tasks.push({
        taskOrder: timerOrder,
        kind: 'timer',
        label: `Timer: ${step.text.slice(0, 80)}`,
        status: 'pending',
        stepRef: step.stepOrder,
        dependsOn: [processOrder],
        timerMinutes: Math.round(step.timerSeconds / 60),
        payload: { durationS: step.timerSeconds, parentProcess: processOrder },
      });
    }
  }

  return { tasks, ingredientTaskIndex };
}

function ingredientLabel(ing: { name?: string | null; quantity?: string | number | null; unit?: string | null }): string {
  const qty = ing.quantity != null ? String(ing.quantity) : '';
  const unit = ing.unit ?? '';
  const name = ing.name ?? 'ingredient';
  const head = qty ? `${qty}${unit ? ' ' + unit : ''} ${name}` : name;
  return `Add ${head}`.slice(0, 500);
}

/** Heuristic: an ingredient is used in step N if either (a) the step's text
 *  mentions the ingredient's name, or (b) by line-position fall-through: any
 *  ingredient whose lineOrder is between the previous step's "last used"
 *  lineOrder and the current step's "last used" lineOrder. The latter is
 *  computed by walking through ingredients and assigning each to the first
 *  step whose text mentions its name; everything unassigned falls into the
 *  last step. */
function guessIngredientsForStep(
  step: { stepOrder: number; text: string },
  ingredients: Array<{ lineOrder: number; name?: string | null }>,
  allSteps: Array<{ stepOrder: number; text: string }>,
): number[] {
  const stepIdx = allSteps.findIndex((s) => s.stepOrder === step.stepOrder);
  const lowerText = step.text.toLowerCase();

  // First pass: explicit name mentions in the step text.
  const direct = ingredients.filter((i) => i.name && lowerText.includes(i.name.toLowerCase())).map((i) => i.lineOrder);
  if (direct.length > 0) return direct;

  // Fallback: assign unassigned ingredients to the first step that mentions
  // them; anything still unassigned by the time we reach this step goes here.
  const assigned = new Set<number>();
  for (const s of allSteps.slice(0, stepIdx)) {
    const ls = s.text.toLowerCase();
    for (const ing of ingredients) {
      if (assigned.has(ing.lineOrder)) continue;
      if (ing.name && ls.includes(ing.name.toLowerCase())) {
        assigned.add(ing.lineOrder);
      }
    }
  }
  return ingredients.filter((i) => !assigned.has(i.lineOrder)).map((i) => i.lineOrder);
}
