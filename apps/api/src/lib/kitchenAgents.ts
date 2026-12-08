// Kitchen agents — the deterministic half of the agent family.
//
// Everything the cook can check by hand (scaling, unit maths, which pantry row
// a recipe line eats into, what is still missing) is computed here in plain
// arithmetic. The model is only asked for judgements a formula cannot make
// (a substitution's taste impact, a week of meals). That split is deliberate:
// a wrong gram figure from an LLM silently changes the dish, and a scaled
// quantity has to be explainable, so every result carries its own arithmetic.
import { normalizeIngredientName } from './ingredientMatch';

// ── Units ────────────────────────────────────────────────────────────────

type UnitFamily = 'mass' | 'volume' | 'count';

/** Canonical name → [family, size in the family's base unit]. */
const UNITS: Record<string, { family: UnitFamily; base: number; label: string }> = {
  // mass, base gram
  mg: { family: 'mass', base: 0.001, label: 'mg' },
  g: { family: 'mass', base: 1, label: 'g' },
  gram: { family: 'mass', base: 1, label: 'g' },
  grams: { family: 'mass', base: 1, label: 'g' },
  kg: { family: 'mass', base: 1000, label: 'kg' },
  oz: { family: 'mass', base: 28.3495, label: 'oz' },
  lb: { family: 'mass', base: 453.592, label: 'lb' },
  // volume, base millilitre
  ml: { family: 'volume', base: 1, label: 'ml' },
  l: { family: 'volume', base: 1000, label: 'l' },
  litre: { family: 'volume', base: 1000, label: 'l' },
  liter: { family: 'volume', base: 1000, label: 'l' },
  tsp: { family: 'volume', base: 4.92892, label: 'tsp' },
  tablespoon: { family: 'volume', base: 14.7868, label: 'tbsp' },
  tbsp: { family: 'volume', base: 14.7868, label: 'tbsp' },
  cup: { family: 'volume', base: 236.588, label: 'cup' },
  cups: { family: 'volume', base: 236.588, label: 'cup' },
  // Indian kitchen measures the cook actually writes down
  katori: { family: 'volume', base: 150, label: 'katori' },
  glass: { family: 'volume', base: 250, label: 'glass' },
  // counts never convert to anything else
  pc: { family: 'count', base: 1, label: 'pc' },
  piece: { family: 'count', base: 1, label: 'pc' },
  pieces: { family: 'count', base: 1, label: 'pc' },
  nos: { family: 'count', base: 1, label: 'pc' },
  clove: { family: 'count', base: 1, label: 'clove' },
  cloves: { family: 'count', base: 1, label: 'clove' },
  bunch: { family: 'count', base: 1, label: 'bunch' },
  sprig: { family: 'count', base: 1, label: 'sprig' },
  pinch: { family: 'count', base: 1, label: 'pinch' },
  packet: { family: 'count', base: 1, label: 'packet' },
};

/** Density (g per ml) for the swaps that go across mass and volume. Keys are
 *  matched against the ingredient name; anything unknown refuses the
 *  conversion rather than guessing a density. */
const DENSITY_G_PER_ML: Array<[RegExp, number]> = [
  [/water|\bice\b/, 1],
  [/milk|curd|yogurt|yoghurt|cream|buttermilk/, 1.03],
  [/oil|ghee|butter|margarine/, 0.95],
  [/sugar|jaggery|honey|syrup/, 0.85],
  [/flour|maida|atta|besan|cornflour/, 0.53],
  [/rice|dal|lentil|semolina|rava|sooji/, 0.85],
  [/salt/, 1.2],
  [/coconut\s+(milk|paste)/, 1.0],
];

export function unitInfo(unit: string | null | undefined) {
  if (!unit) return null;
  const key = unit.trim().toLowerCase();
  return UNITS[key] ?? null;
}

function densityFor(name: string): number | null {
  const n = name.toLowerCase();
  for (const [re, d] of DENSITY_G_PER_ML) if (re.test(n)) return d;
  return null;
}

export interface ConversionResult {
  value: number;
  unit: string;
  /** How the number was reached — shown to the cook, never hidden. */
  math: string;
}

/**
 * Convert an amount between units. Returns null when the units are not
 * commensurable (a clove is not a gram) or when a mass↔volume hop would need
 * a density nobody stated. Callers surface that as "needs review", never as a
 * silent 1:1 copy.
 */
export function convertUnit(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  ingredientName = '',
): ConversionResult | null {
  const from = unitInfo(fromUnit);
  const to = unitInfo(toUnit);
  if (!from || !to) return null;
  if (!Number.isFinite(quantity)) return null;
  if (from.label === to.label) {
    return { value: quantity, unit: to.label, math: `${quantity} ${to.label}` };
  }
  if (from.family === to.family) {
    const value = (quantity * from.base) / to.base;
    return {
      value,
      unit: to.label,
      math: `${formatNumber(quantity)} ${from.label} × ${formatNumber(from.base)} ÷ ${formatNumber(to.base)} = ${formatNumber(value)} ${to.label}`,
    };
  }
  const density = densityFor(ingredientName);
  if (!density) return null;
  if (from.family === 'volume' && to.family === 'mass') {
    const ml = quantity * from.base;
    const grams = ml * density;
    const value = grams / to.base;
    return {
      value,
      unit: to.label,
      math: `${formatNumber(quantity)} ${from.label} = ${formatNumber(ml)} ml × ${density} g/ml = ${formatNumber(value)} ${to.label}`,
    };
  }
  if (from.family === 'mass' && to.family === 'volume') {
    const grams = quantity * from.base;
    const ml = grams / density;
    const value = ml / to.base;
    return {
      value,
      unit: to.label,
      math: `${formatNumber(quantity)} ${from.label} = ${formatNumber(grams)} g ÷ ${density} g/ml = ${formatNumber(value)} ${to.label}`,
    };
  }
  return null;
}

/** Two decimals, no trailing zeros — the shape a cook writes. */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

// ── Scaling ──────────────────────────────────────────────────────────────

export interface RecipeLine {
  name: string;
  quantity: number | null;
  unit: string | null;
}

export interface ScaledLine extends RecipeLine {
  baseQuantity: number | null;
  scaledQuantity: number | null;
  /** Human-readable arithmetic: "250 g × 1.5 = 375 g". */
  math: string;
  /** True when the line had no numeric amount and was left untouched. */
  unquantified: boolean;
}

export interface ScaledRecipe {
  fromServings: number;
  toServings: number;
  factor: number;
  lines: ScaledLine[];
  notes: string[];
}

/**
 * Scale every quantified line by target/base. Fractions round to two decimals
 * (a kitchen scale reads 0.33 tsp as a third of a teaspoon); unquantified
 * lines are passed through and flagged so the cook knows nothing was invented.
 */
export function scaleRecipe(lines: RecipeLine[], fromServings: number, toServings: number): ScaledRecipe {
  const from = fromServings > 0 ? fromServings : 1;
  const to = toServings > 0 ? toServings : from;
  const factor = to / from;
  const notes: string[] = [];
  if (factor >= 4) notes.push('Large batch: cooking time and pan size may need adjusting, not just the amounts.');
  if (factor <= 0.25) notes.push('Tiny batch: use a smaller pan and watch the heat — a thin layer browns faster.');
  const scaled = lines.map<ScaledLine>((line) => {
    if (line.quantity == null || !Number.isFinite(line.quantity)) {
      return { ...line, baseQuantity: null, scaledQuantity: null, math: 'to taste — unchanged', unquantified: true };
    }
    const scaledQuantity = Math.round(line.quantity * factor * 100) / 100;
    return {
      ...line,
      baseQuantity: line.quantity,
      scaledQuantity,
      math: `${formatNumber(line.quantity)}${line.unit ? ` ${line.unit}` : ''} × ${formatNumber(factor)} = ${formatNumber(scaledQuantity)}${line.unit ? ` ${line.unit}` : ''}`,
      unquantified: false,
    };
  });
  return { fromServings: from, toServings: to, factor, lines: scaled, notes };
}

// ── Oven temperature ─────────────────────────────────────────────────────

export interface TemperatureConversion { c: number; f: number; math: string }

/** Convert an oven setting where the cook wrote one unit and the recipe uses
 *  the other. Values round to the nearest 5 so 180 °C reads as 350 °F, not
 *  356 °F. */
export function convertOvenTemperature(value: number, from: 'C' | 'F'): TemperatureConversion {
  if (from === 'C') {
    // Round to the nearest 25 °F: oven dials are marked in quarter-turn
    // steps, and 356 °F is not a setting anyone can select.
    const f = Math.round(((value * 9) / 5 + 32) / 25) * 25;
    return { c: value, f, math: `${value} °C × 9 ÷ 5 + 32 = ${Math.round((value * 9) / 5 + 32)} °F, nearest oven mark ${f} °F` };
  }
  const c = Math.round(((value - 32) * 5) / 9 / 5) * 5;
  return { c, f: value, math: `(${value} °F − 32) × 5 ÷ 9 = ${c} °C` };
}

// ── Aisle grouping ───────────────────────────────────────────────────────

export type Aisle = 'produce' | 'dairy' | 'bakery' | 'meat' | 'pantry' | 'spices' | 'frozen' | 'other';

export const AISLE_ORDER: Aisle[] = ['produce', 'dairy', 'bakery', 'meat', 'pantry', 'spices', 'frozen', 'other'];

const AISLE_KEYWORDS: Array<[Aisle, RegExp]> = [
  ['produce', /onion|tomato|potato|garlic|ginger|chilli|chili|spinach|palak|brinjal|eggplant|carrot|cabbage|cauliflower|beans|peas|lemon|lime|coriander|cilantro|curry\s*leaf|mint|pudina|okra|bhindi|pumpkin|beet|cucumber|capsicum|pepper\s*\w*\s*(red|green|yellow)|banana|apple|mango|fruit|lettuce|spring\s*onion|shallot|drumstick|bottle\s*gourd|lauki/],
  ['dairy', /milk|curd|yogurt|yoghurt|paneer|cheese|butter|ghee|cream|khoya|buttermilk/],
  ['bakery', /bread|bun|pav|roti|naan|tortilla|puff/],
  ['meat', /chicken|mutton|lamb|beef|pork|fish|prawn|shrimp|egg|keema|bacon|sausage/],
  ['spices', /salt|turmeric|haldi|chilli\s*powder|coriander\s*powder|garam\s*masala|cumin|jeera|mustard|methi|cardamom|elaichi|clove|cinnamon|dalchini|bay\s*leaf|pepper\s*corn|asafoetida|hing|sambar|masala|oregano|thyme|paprika/],
  ['frozen', /frozen|ice\s*cream/],
  ['pantry', /rice|atta|flour|maida|besan|dal|lentil|sugar|jaggery|oil|vinegar|soy|sauce|noodle|pasta|baking|soda|yeast|coconut\s*milk|stock|water|tea|coffee|peanut|cashew|almond|raisin|honey|tamarind|poha|suji|rava/],
];

export function aisleFor(name: string): Aisle {
  const n = name.toLowerCase();
  for (const [aisle, re] of AISLE_KEYWORDS) if (re.test(n)) return aisle;
  return 'other';
}

// ── Pantry reconciliation ────────────────────────────────────────────────

export interface PantryRow {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  lowThreshold?: number | null;
}

export interface Deduction {
  pantryItemId: string;
  name: string;
  /** Amount taken, expressed in the pantry row's own unit. */
  quantity: number;
  unit: string;
  before: number;
  after: number;
  math: string;
  /** After this deduction the row is at or below its low threshold (or 0). */
  runsOut: boolean;
}

export interface Reconciliation {
  deductions: Deduction[];
  runOuts: Array<{ pantryItemId: string; name: string; after: number; unit: string }>;
  /** Recipe lines with no pantry row at all — the cook has none. */
  unmatched: RecipeLine[];
  /** Recipe lines that had a pantry row but incompatible units. */
  needsReview: Array<{ name: string; recipeUnit: string; pantryUnit: string; pantryItemId: string }>;
}

function pantryKey(row: PantryRow): string {
  return normalizeIngredientName(row.name);
}

/**
 * Work out what a cooked recipe takes out of the pantry.
 *
 * Matching is by normalised name (the same normaliser the ingredient ontology
 * uses), so "Green Chilli" and "green chilli" are one row. A quantity that
 * cannot be converted into the pantry's unit is reported for review rather
 * than deducted as if the units matched. Pure: it never touches the database,
 * which is what lets the confirm sheet show the exact numbers first.
 */
export function reconcilePantry(lines: RecipeLine[], pantry: PantryRow[]): Reconciliation {
  const byName = new Map<string, PantryRow>();
  for (const row of pantry) {
    const key = pantryKey(row);
    if (!byName.has(key)) byName.set(key, row);
  }
  const deductions: Deduction[] = [];
  const unmatched: RecipeLine[] = [];
  const needsReview: Reconciliation['needsReview'] = [];
  for (const line of lines) {
    const row = byName.get(normalizeIngredientName(line.name));
    if (!row) { unmatched.push(line); continue; }
    if (line.quantity == null || !line.unit) {
      // "Salt to taste" — nothing numeric to take out.
      continue;
    }
    const converted = convertUnit(line.quantity, line.unit, row.unit, line.name);
    if (!converted) {
      needsReview.push({ name: line.name, recipeUnit: line.unit, pantryUnit: row.unit, pantryItemId: row.id });
      continue;
    }
    const after = Math.max(0, Math.round((row.quantity - converted.value) * 100) / 100);
    const threshold = row.lowThreshold ?? 0;
    deductions.push({
      pantryItemId: row.id,
      name: row.name,
      quantity: converted.value,
      unit: row.unit,
      before: row.quantity,
      after,
      math: `${formatNumber(row.quantity)} ${row.unit} − ${converted.math.split('=').pop()!.trim()} = ${formatNumber(after)} ${row.unit}`,
      runsOut: after <= Math.max(threshold, 0),
    });
  }
  return {
    deductions,
    runOuts: deductions.filter((d) => d.runsOut).map((d) => ({ pantryItemId: d.pantryItemId, name: d.name, after: d.after, unit: d.unit })),
    unmatched,
    needsReview,
  };
}

// ── Shopping diff ────────────────────────────────────────────────────────

export interface ShoppingItem {
  name: string;
  quantity: number;
  unit: string;
  aisle: Aisle;
  /** How much the pantry already covers, in the same unit. */
  have: number;
  math: string;
}

export interface ShoppingPlan {
  aisles: Array<{ aisle: Aisle; items: ShoppingItem[] }>;
  totalItems: number;
  coveredByPantry: number;
  notes: string[];
}

/**
 * Diff what the recipes need against what the pantry holds.
 *
 * Needs are summed per (name, unit) after converting each need into the
 * pantry row's unit where possible; whatever the pantry covers is subtracted
 * and only the shortfall reaches the list. Items land under the aisle their
 * name maps to, in shop-walk order.
 */
export function diffShopping(lines: RecipeLine[], pantry: PantryRow[]): ShoppingPlan {
  const byName = new Map<string, PantryRow>();
  for (const row of pantry) {
    const key = pantryKey(row);
    if (!byName.has(key)) byName.set(key, row);
  }
  const needs = new Map<string, { name: string; quantity: number; unit: string }>();
  const notes: string[] = [];
  for (const line of lines) {
    if (line.quantity == null || !line.unit) continue;
    const row = byName.get(normalizeIngredientName(line.name));
    let quantity = line.quantity;
    let unit = line.unit;
    if (row) {
      const converted = convertUnit(line.quantity, line.unit, row.unit, line.name);
      if (converted) {
        quantity = converted.value;
        unit = row.unit;
      } else {
        notes.push(`${line.name}: recipe says ${formatNumber(line.quantity)} ${line.unit}, pantry is in ${row.unit} — check by eye.`);
      }
    }
    const key = `${normalizeIngredientName(line.name)}|${unit}`;
    const prev = needs.get(key);
    if (prev) prev.quantity = Math.round((prev.quantity + quantity) * 100) / 100;
    else needs.set(key, { name: line.name, quantity, unit });
  }
  let coveredByPantry = 0;
  const items: ShoppingItem[] = [];
  for (const need of needs.values()) {
    const row = byName.get(normalizeIngredientName(need.name));
    const have = row && row.unit === need.unit ? row.quantity : 0;
    const missing = Math.round((need.quantity - have) * 100) / 100;
    if (missing <= 0) { coveredByPantry++; continue; }
    items.push({
      name: need.name,
      quantity: missing,
      unit: need.unit,
      aisle: aisleFor(need.name),
      have,
      math: have > 0
        ? `need ${formatNumber(need.quantity)} ${need.unit} − have ${formatNumber(have)} ${need.unit} = buy ${formatNumber(missing)} ${need.unit}`
        : `need ${formatNumber(missing)} ${need.unit}`,
    });
  }
  const aisles = AISLE_ORDER
    .map((aisle) => ({ aisle, items: items.filter((i) => i.aisle === aisle) }))
    .filter((group) => group.items.length > 0);
  return { aisles, totalItems: items.length, coveredByPantry, notes };
}

// ── Self-critique: mark what the model inferred ──────────────────────────

export interface VerifyLine {
  name: string;
  quantity?: number | null;
  unit?: string | null;
  /** Did the source text actually state this line? */
  grounded: boolean;
  /** Amount missing from the source and filled in by the model. */
  inferredQuantity: boolean;
  note?: string;
}

/**
 * Check a drafted ingredient list back against the text it came from.
 *
 * Deterministic on purpose: a second model call to audit the first one is
 * another hallucination to trust. Each line is marked grounded when its name
 * appears in the source, and inferredQuantity when the source names the
 * ingredient but never states an amount. Everything flagged is shown to the
 * cook before saving, so an invented "2 tsp" cannot pass as the recipe's own.
 */
export function verifyIngredientList(
  ingredients: Array<{ name: string; quantity?: number | null; unit?: string | null }>,
  source: string,
): { lines: VerifyLine[]; grounded: number; inferred: number } {
  const sourceNorm = ` ${normalizeIngredientName(source)} `;
  const lines = ingredients.map<VerifyLine>((ing) => {
    const nameNorm = normalizeIngredientName(ing.name);
    const grounded = nameNorm.length > 0 && sourceNorm.includes(` ${nameNorm} `);
    const quantityInSource = ing.quantity != null && sourceNorm.includes(` ${formatNumber(ing.quantity)}`);
    const inferredQuantity = ing.quantity != null && !quantityInSource;
    return {
      name: ing.name,
      quantity: ing.quantity ?? null,
      unit: ing.unit ?? null,
      grounded,
      inferredQuantity,
      ...(grounded ? {} : { note: 'Not found in the pasted text' }),
      ...(inferredQuantity ? { note: 'Amount not stated in the pasted text' } : {}),
    };
  });
  const grounded = lines.filter((l) => l.grounded && !l.inferredQuantity).length;
  return { lines, grounded, inferred: lines.length - grounded };
}

// ── Approval-gated plans ─────────────────────────────────────────────────

export type PlanStepKind = 'add_recipe' | 'schedule_meal' | 'order_items' | 'deduct_pantry' | 'assign_task';

export interface PlanStep {
  id: string;
  kind: PlanStepKind;
  title: string;
  detail: string;
  /** Mutating steps always need an explicit approval; reads never appear here. */
  requiresApproval: boolean;
  status: 'pending' | 'approved' | 'applied' | 'rejected';
  payload: Record<string, unknown>;
}

const STEP_ORDER: PlanStepKind[] = ['add_recipe', 'schedule_meal', 'order_items', 'deduct_pantry', 'assign_task'];

/**
 * Normalise a model's proposed actions into approvable steps: stable ids,
 * canonical ordering (adds before schedules before spends before writes), and
 * requiresApproval forced on for every mutating kind. A step the model marked
 * as not needing approval cannot opt out of it here.
 */
export function buildPlanSteps(
  proposed: Array<{ kind: PlanStepKind; title: string; detail?: string; payload?: Record<string, unknown> }>,
): PlanStep[] {
  return proposed
    .filter((p) => STEP_ORDER.includes(p.kind))
    .map((p, i) => ({
      id: `step_${i + 1}_${p.kind}`,
      kind: p.kind,
      title: p.title.slice(0, 140),
      detail: (p.detail ?? '').slice(0, 400),
      requiresApproval: true,
      status: 'pending' as const,
      payload: p.payload ?? {},
    }))
    .sort((a, b) => STEP_ORDER.indexOf(a.kind) - STEP_ORDER.indexOf(b.kind));
}

/** Apply approvals: returns only the steps the user approved, in plan order. */
export function approvableSteps(steps: PlanStep[]): PlanStep[] {
  return steps.filter((s) => s.status === 'approved' && s.requiresApproval);
}

// ── Leftover chain ───────────────────────────────────────────────────────

/** Ingredients a cook usually has spare after a dish, used to suggest what
 *  tomorrow's meal could absorb. Kept as plain hints for the prompt. */
export function leftoverHints(recipeTitle: string, pantry: PantryRow[]): string[] {
  const perishable = pantry
    .filter((p) => aisleFor(p.name) === 'produce' || aisleFor(p.name) === 'dairy')
    .map((p) => `${p.name} (${formatNumber(p.quantity)} ${p.unit})`);
  const hints: string[] = [];
  if (/rice|biryani|pulao/i.test(recipeTitle) && perishable.length) hints.push(`Cooked rice keeps a day — ${perishable.slice(0, 3).join(', ')} turn it into a fried rice or a lemon rice.`);
  if (/dal|curry|sambar|rasam/i.test(recipeTitle)) hints.push('A dal or curry thickens overnight; loosen it with water and pair it with a fresh bread tomorrow.');
  if (/roti|chapati|paratha/i.test(recipeTitle)) hints.push('Leftover rotis reheat best on a hot tawa or as a quick roll with a filling.');
  if (perishable.length) hints.push(`Use these before they turn: ${perishable.slice(0, 4).join(', ')}.`);
  return hints;
}

// ── Guardrail: what an agent may never do without the cook ──────────────

/** Kinds of action that are always approval-gated (docs/10 §5). */
export const ALWAYS_APPROVED: PlanStepKind[] = ['order_items', 'deduct_pantry', 'schedule_meal', 'add_recipe', 'assign_task'];

export function requiresApproval(kind: PlanStepKind): boolean {
  return ALWAYS_APPROVED.includes(kind);
}

// ── Week planning ────────────────────────────────────────────────────────

export interface PlanCandidate {
  id: string;
  title: string;
  prepMinutes: number;
  cookMinutes: number;
  dietTags: string[];
  servings: number;
}

export interface PlannedDay {
  day: number;
  recipeId: string;
  title: string;
  prepMinutes: number;
  servings: number;
  /** Set when this day reuses an earlier cook's surplus. */
  leftoverOf?: string;
}

export interface WeekPlan {
  days: PlannedDay[];
  totalPrepMinutes: number;
  withinBudget: boolean;
  notes: string[];
}

/**
 * Fill a week from the cook's own library.
 *
 * Constraints, in the order the cook stated them: only recipes whose prep
 * fits the per-day time budget, diet tags must all be present, and no dish
 * repeats until the pool runs out. When a dish yields more servings than the
 * household needs, the next day is marked as its leftover instead of cooking
 * twice — that is the leftover chain, and it always beats a repeat.
 */
export function planWeek(
  candidates: PlanCandidate[],
  opts: { days: number; prepTimeBudgetMin: number; dietTags?: string[]; householdServings?: number },
): WeekPlan {
  const days = Math.max(1, Math.min(14, opts.days));
  const notes: string[] = [];
  const tags = (opts.dietTags ?? []).map((t) => t.toLowerCase()).filter(Boolean);
  const fits = candidates.filter((c) => c.prepMinutes <= opts.prepTimeBudgetMin);
  const matching = tags.length
    ? fits.filter((c) => tags.every((t) => c.dietTags.map((d) => d.toLowerCase()).includes(t)))
    : fits;
  if (fits.length === 0) notes.push('No recipe preps in ' + opts.prepTimeBudgetMin + ' minutes — try raising the budget.');
  else if (matching.length === 0) notes.push('No ' + tags.join(', ') + ' recipe fits ' + opts.prepTimeBudgetMin + ' minutes — I used the closest time matches.');
  const pool = (matching.length ? matching : fits).slice().sort((a, b) => a.prepMinutes - b.prepMinutes);
  const plan: PlannedDay[] = [];
  const household = opts.householdServings ?? 0;
  for (let day = 0; day < days && pool.length > 0; day++) {
    const prev = plan[plan.length - 1];
    const prevCandidate = prev ? pool.find((p) => p.id === prev.recipeId) : undefined;
    if (prev && prevCandidate && household > 0 && prevCandidate.servings >= household * 2) {
      plan.push({ day: day + 1, recipeId: prev.recipeId, title: prev.title, prepMinutes: prev.prepMinutes, servings: prev.servings, leftoverOf: prev.recipeId });
      continue;
    }
    const used = new Set(plan.map((p) => p.recipeId));
    const next = pool.find((p) => !used.has(p.id)) ?? pool[day % pool.length]!;
    plan.push({ day: day + 1, recipeId: next.id, title: next.title, prepMinutes: next.prepMinutes, servings: household || next.servings });
  }
  if (plan.some((p) => p.leftoverOf)) notes.push('Some days reuse the previous cook\'s surplus — nothing to cook twice.');
  const totalPrepMinutes = plan.reduce((sum, p) => (p.leftoverOf ? sum : sum + p.prepMinutes), 0);
  return { days: plan, totalPrepMinutes, withinBudget: plan.every((p) => p.prepMinutes <= opts.prepTimeBudgetMin), notes };
}

// ── Substitutions without a model ────────────────────────────────────────

export interface Substitute {
  name: string;
  ratio: string;
  tasteImpact: string;
  /** 0–1: how well it stands in. */
  confidence: number;
  source: 'graph' | 'rules' | 'model';
}

/** Common stand-ins the cookbook already knows. Used when the model is not
 *  reachable, and as a floor under its answers. */
const RULE_SUBSTITUTES: Array<{ match: RegExp; swaps: Array<Omit<Substitute, 'source'>> }> = [
  {
    match: /ghee/i,
    swaps: [
      { name: 'butter', ratio: '1:1', tasteImpact: 'Slightly sweeter, browner notes; same richness.', confidence: 0.9 },
      { name: 'neutral oil', ratio: '3/4 the amount', tasteImpact: 'Loses the aroma; keep it for tadka only.', confidence: 0.75 },
    ],
  },
  {
    match: /paneer/i,
    swaps: [
      { name: 'tofu', ratio: '1:1', tasteImpact: 'Milder and softer; press it so it holds in gravy.', confidence: 0.85 },
      { name: 'thick curd', ratio: '1:1 by weight', tasteImpact: 'Tangier; add in the last minute so it does not split.', confidence: 0.7 },
    ],
  },
  {
    match: /(^|\s)(curd|yoghurt)/i,
    swaps: [
      { name: 'lemon juice + milk', ratio: '1 tbsp lemon to 1 cup milk', tasteImpact: 'Rest the milk 10 minutes; slightly thinner.', confidence: 0.8 },
      { name: 'thick coconut curd', ratio: '1:1', tasteImpact: 'Adds a coconut note; use off the heat.', confidence: 0.7 },
    ],
  },
  {
    match: /egg/i,
    swaps: [{ name: 'flax egg (1 tbsp flax + 3 tbsp water)', ratio: '1 egg = 1 flax egg', tasteImpact: 'Denser bake; rest it 5 minutes first.', confidence: 0.8 }],
  },
  {
    match: /maida|all[- ]purpose flour/i,
    swaps: [{ name: 'atta', ratio: '1:1', tasteImpact: 'Nuttier and heavier; add a splash more liquid.', confidence: 0.7 }],
  },
  {
    match: /cream/i,
    swaps: [{ name: 'milk + cashew paste', ratio: '1 cup cream = 1 cup milk + 2 tbsp cashew', tasteImpact: 'Thicker body, nutty finish.', confidence: 0.8 }],
  },
];

/** Ranked stand-ins for an ingredient from the built-in rules. Empty when the
 *  ingredient is not one of the common ones. */
export function ruleSubstitutes(name: string): Substitute[] {
  for (const rule of RULE_SUBSTITUTES) {
    if (rule.match.test(name)) return rule.swaps.map((swap) => ({ ...swap, source: 'rules' as const }));
  }
  return [];
}

/** Merge graph hits, rule hits and model answers: graph first (community-
 *  verified), then rules, then the model — de-duplicated by name. */
export function rankSubstitutes(lists: Substitute[][]): Substitute[] {
  const seen = new Set<string>();
  const out: Substitute[] = [];
  for (const list of lists) {
    for (const sub of list) {
      const key = normalizeIngredientName(sub.name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(sub);
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence).slice(0, 5);
}
