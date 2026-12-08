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
  items: Array<{ name: string; quantity?: number | null; unit?: string | null }>,
): IngredientRow[] {
  return items.map((item) =>
    makeIngredientRow({
      name: item.name ?? '',
      quantity: item.quantity != null ? String(item.quantity) : '',
      unit: item.unit ?? '',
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
): Array<{ name: string; quantity?: number; unit?: string }> {
  const out: Array<{ name: string; quantity?: number; unit?: string }> = [];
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
    });
  }
  return out;
}
