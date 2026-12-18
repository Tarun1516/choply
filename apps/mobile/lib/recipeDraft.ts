// FR-1.5 ingredient groups. The editor is a plain textarea, so a line like
// [For the sauce] is a group header for every ingredient that follows.
export interface ParsedIngredientLine {
  name: string;
  group?: string;
}

export function parseIngredientLines(text: string): ParsedIngredientLine[] {
  let group: string | undefined;
  const out: ParsedIngredientLine[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const header = line.match(/^\[(.*)\]$/);
    if (header) {
      const next = header[1]?.trim();
      if (next) group = next;
      continue;
    }
    out.push({ name: line, ...(group ? { group } : {}) });
  }
  return out;
}

/** Inverse of parseIngredientLines, used when loading a saved recipe. */
export function serializeIngredientLines(
  items: Array<{ name: string; quantity?: number | null; unit?: string | null; group?: string | null }>,
): string {
  const lines: string[] = [];
  let current: string | null = null;
  for (const item of items) {
    const group = item.group?.trim() || null;
    if (group && group !== current) lines.push(`[${group}]`);
    current = group;
    const amount = item.quantity != null ? `${item.quantity}${item.unit ? ` ${item.unit}` : ''}` : null;
    lines.push([item.name, amount].filter(Boolean).join(' — '));
  }
  return lines.join('\n');
}

/**
 * A line pasted from a recipe, split into the same three fields the editor
 * shows: quantity, unit and name.
 *
 * This is the offline fallback for the AI extractor: when the model is
 * unreachable, the pasted text is still worth reading. It deliberately only
 * claims a unit it recognises as a unit word ("2 large onions" keeps "large"
 * in the name), because a wrong unit is worse than no unit.
 */
export interface ParsedAmountLine {
  name: string;
  quantity: string;
  unit: string;
}

const UNIT_ALIASES: Record<string, string> = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  mg: 'mg', milligram: 'mg', milligrams: 'mg',
  ml: 'ml', milliliter: 'ml', milliliters: 'ml', millilitre: 'ml', millilitres: 'ml',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  cup: 'cup', cups: 'cup',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  pcs: 'pcs', pc: 'pcs', piece: 'pcs', pieces: 'pcs',
  dozen: 'dozen', pinch: 'pinch', bunch: 'bunch', can: 'can', cans: 'can',
  packet: 'packet', packets: 'packet', slice: 'slice', slices: 'slice',
  clove: 'clove', cloves: 'clove', sprig: 'sprig', sprigs: 'sprig', handful: 'handful',
};

export function parseIngredientAmountLine(raw: string): ParsedAmountLine {
  const text = raw
    .replace(/^[-*•·–]\s*/, '')
    .replace(/^\d+[.)]\s+/, '')
    .trim();
  const m = text.match(/^((?:\d+\s+)?\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔⅛])\s*(.*)$/);
  if (!m) return { name: text, quantity: '', unit: '' };
  const quantity = m[1]!.replace(',', '.').replace(/\s+/g, ' ').trim();
  const rest = m[2]!.trim();
  const unitMatch = rest.match(/^([a-zA-Z]+)\.?\s+(.*)$/);
  if (unitMatch) {
    const alias = UNIT_ALIASES[unitMatch[1]!.toLowerCase()];
    if (alias) return { name: unitMatch[2]!.trim(), quantity, unit: alias };
  }
  return { name: rest, quantity, unit: '' };
}

/**
 * Read a pasted recipe without the model: split it into ingredients and steps
 * by section heading, and fall back to line shape when there is no heading.
 */
export function parsePastedRecipe(text: string): { ingredients: ParsedAmountLine[]; steps: string[] } {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  let section: 'ingredients' | 'steps' | null = null;
  const ingredients: ParsedAmountLine[] = [];
  const steps: string[] = [];
  const looksLikeStep = (line: string) =>
    line.length > 40 ||
    /^(mix|heat|add|fry|simmer|boil|chop|stir|serve|cook|bake|sauté|saute|whisk|knead|rest|drain|season|preheat|combine|transfer|garnish|pressure|toss|blend|grind)/i.test(line);
  const hasIngredientHeading = lines.some((l) =>
    /^(ingredients?|you.?ll need|what you.?ll need)$/i.test(l.toLowerCase().replace(/[:\-–]+$/g, '').trim()),
  );
  for (const [index, line] of lines.entries()) {
    const heading = line.toLowerCase().replace(/[:\-–]+$/g, '').trim();
    if (/^(ingredients?|you.?ll need|what you.?ll need)$/.test(heading)) { section = 'ingredients'; continue; }
    if (/^(method|steps?|instructions?|directions?|preparation|how to (make|cook).*)$/.test(heading)) { section = 'steps'; continue; }
    if (section === 'steps') {
      steps.push(line.replace(/^(step\s*)?\d+[.)]\s*/i, ''));
      continue;
    }
    if (section === 'ingredients') {
      const parsed = parseIngredientAmountLine(line);
      if (parsed.name) ingredients.push(parsed);
      continue;
    }
    const parsed = parseIngredientAmountLine(line);
    // A first line with no amount, followed by an "Ingredients" heading, is
    // the recipe's title, not an ingredient.
    if (
      index === 0 && hasIngredientHeading && section === null &&
      !parsed.quantity && !looksLikeStep(line)
    ) continue;
    if (parsed.quantity) ingredients.push(parsed);
    else if (looksLikeStep(line)) steps.push(line);
    else ingredients.push(parsed);
  }
  return { ingredients, steps };
}

// ── Structured ingredient rows ───────────────────────────────────────────
// The editor used to take the whole ingredient list as one paragraph of
// text, which meant the cook had to write "name — amount" by hand and the
// saved recipe could not tell a name from a quantity. A row keeps the two
// apart: the name in one field, the amount in the next.

export interface IngredientRow {
  id: string;
  name: string;
  quantity: string;
  unit: string;
  /** FR-9.3 — the canonical ingredient this line links to, when the cook
   *  picked it from the ontology. This id is what makes allergen data,
   *  nutrition, unit conversion and localized names correct for the line. */
  ingredientId?: string;
}

let rowSeq = 0;

/** A blank row. The id is stable for the life of the row so the list can be
 *  reordered or removed without the inputs losing focus. */
export function makeIngredientRow(patch: Partial<IngredientRow> = {}): IngredientRow {
  rowSeq += 1;
  return { id: `ing-${rowSeq}`, name: '', quantity: '', unit: '', ...patch };
}

/**
 * Parse a typed amount into the number the API stores.
 *
 * Accepts "2", "2.5", "1/2", "1 1/2" and "½". Returns undefined for an
 * empty field or anything unparsable — an amount the cook typed that we do
 * not understand must never be guessed at, because a wrong quantity in a
 * recipe is a wrong dish.
 */
export function parseQuantityValue(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  const vulgar: Record<string, number> = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };
  if (vulgar[text]) return vulgar[text];
  const mixed = text.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) {
    const whole = Number(mixed[1]);
    const num = Number(mixed[2]);
    const den = Number(mixed[3]);
    if (!den) return undefined;
    return whole + num / den;
  }
  const fraction = text.match(/^(\d+)\/(\d+)$/);
  if (fraction) {
    const den = Number(fraction[2]);
    if (!den) return undefined;
    return Number(fraction[1]) / den;
  }
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

/** The API's ingredient shape → editor rows. */
export function rowsFromIngredients(
  items: Array<{ name: string; quantity?: number | null; unit?: string | null; ingredientId?: string | null }>,
): IngredientRow[] {
  return items.map((item) =>
    makeIngredientRow({
      name: item.name ?? '',
      quantity: item.quantity != null ? String(item.quantity) : '',
      unit: item.unit ?? '',
      ...(item.ingredientId ? { ingredientId: item.ingredientId } : {}),
    }),
  );
}

/**
 * Editor rows → the API's ingredient shape.
 *
 * An amount the cook typed but we cannot parse (say "a pinch") is not
 * dropped: it goes back into the name, so the information survives the round
 * trip instead of being silently deleted.
 */
export function ingredientsFromRows(
  rows: IngredientRow[],
): Array<{ name: string; quantity?: number; unit?: string; ingredientId?: string }> {
  const out: Array<{ name: string; quantity?: number; unit?: string; ingredientId?: string }> = [];
  for (const row of rows) {
    const name = row.name.trim();
    const rawAmount = row.quantity.trim();
    if (!name && !rawAmount && !row.unit.trim()) continue;
    const quantity = parseQuantityValue(rawAmount);
    if (quantity === undefined && rawAmount) {
      const unit = row.unit.trim();
      const merged = [name, rawAmount, unit].filter(Boolean).join(' ');
      if (merged) out.push({ name: merged });
      continue;
    }
    const unit = row.unit.trim();
    if (!name) {
      // An amount with no name is not an ingredient.
      if (quantity !== undefined) out.push({ name: `${quantity}${unit ? ` ${unit}` : ''}` });
      continue;
    }
    out.push({
      name,
      ...(quantity !== undefined ? { quantity } : {}),
      ...(unit ? { unit } : {}),
      ...(row.ingredientId ? { ingredientId: row.ingredientId } : {}),
    });
  }
  return out;
}
