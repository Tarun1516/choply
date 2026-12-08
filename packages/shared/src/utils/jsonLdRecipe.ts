// JSON-LD recipe extraction — the cheapest rung of the import fallback chain
// (NF17): URL -> JSON-LD -> rendered page -> vision OCR.
//
// Most recipe blogs publish schema.org/Recipe in a <script type="application/
// ld+json"> block. When it is there, the page has already told us the
// ingredients and steps exactly, so paying a model to re-read the rendered
// page would only add transcription errors. This module is pure and offline so
// it can be unit-tested against real-world shapes (@graph wrappers, arrays,
// HowToSection nesting, ISO-8601 durations).

export interface JsonLdIngredient {
  name: string;
  qty: number | null;
  unit: string | null;
}

export interface JsonLdRecipe {
  title: string;
  description: string | null;
  servings: number | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  cuisine: string | null;
  course: string | null;
  dietTags: string[];
  thumbnailUrl: string | null;
  author: string | null;
  /** BCP-47 tag from schema.org inLanguage, e.g. "en-IN". */
  language: string | null;
  ingredients: JsonLdIngredient[];
  steps: Array<{ index: number; text: string; timerSec?: number }>;
}

type Json = unknown;

function isObject(v: Json): v is Record<string, Json> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asArray(v: Json): Json[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function asText(v: Json): string | null {
  if (typeof v === 'string') {
    const t = v.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return t.length > 0 ? t : null;
  }
  if (isObject(v)) return asText(v.name ?? v['@id'] ?? null);
  return null;
}

/** ISO-8601 duration ("PT1H20M", "P1DT2H") -> minutes. */
export function parseIsoDuration(value: Json): number | null {
  if (typeof value !== 'string') return null;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/i.exec(value.trim());
  if (!m) return null;
  const days = Number(m[1] ?? 0);
  const hours = Number(m[2] ?? 0);
  const minutes = Number(m[3] ?? 0);
  const total = days * 1440 + hours * 60 + minutes;
  return total > 0 ? total : null;
}

/** "Serves 4", "4 servings", "4" -> 4. */
export function parseRecipeYield(value: Json): number | null {
  if (typeof value === 'number') return value > 0 ? Math.round(value) : null;
  if (typeof value === 'string') {
    const n = /\d+(?:\.\d+)?/.exec(value.replace(/\u00bd/g, '0.5').replace(/\u00bc/g, '0.25'));
    if (!n) return null;
    const parsed = Number(n[0]);
    return parsed > 0 ? Math.round(parsed) : null;
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const parsed = parseRecipeYield(v);
      if (parsed != null) return parsed;
    }
  }
  return null;
}

/** Units we keep as written; anything else stays in the name ("2 ripe mangoes"). */
const KNOWN_UNITS = new Set([
  'g', 'gram', 'grams', 'kg', 'mg', 'ml', 'l', 'litre', 'liter', 'litres', 'liters',
  'tsp', 'teaspoon', 'teaspoons', 'tbsp', 'tablespoon', 'tablespoons',
  'cup', 'cups', 'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds',
  'pinch', 'pinches', 'clove', 'cloves', 'piece', 'pieces', 'slice', 'slices',
  'can', 'cans', 'bunch', 'bunches', 'sprig', 'sprigs', 'katori', 'tola', 'paav',
]);

const UNICODE_FRACTIONS: Record<string, number> = {
  '\u00bd': 0.5,
  '\u00bc': 0.25,
  '\u00be': 0.75,
  '\u2153': 1 / 3,
};

/** "1 1/2" -> 1.5, "3/4" -> 0.75, "2" -> 2. */
function parseAmount(text: string): number | null {
  const t = text.trim();
  if (t in UNICODE_FRACTIONS) return UNICODE_FRACTIONS[t]!;
  const mixed = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (mixed) {
    const denom = Number(mixed[3]);
    return denom ? Number(mixed[1]) + Number(mixed[2]) / denom : null;
  }
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) {
    const denom = Number(frac[2]);
    return denom ? Number(frac[1]) / denom : null;
  }
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/**
 * Split a free-text ingredient line into name + quantity + unit.
 * "1 1/2 cups basmati rice" -> { name: 'basmati rice', qty: 1.5, unit: 'cup' }
 * "Salt to taste" -> { name: 'Salt to taste', qty: null, unit: null }
 */
export function parseIngredientLine(line: string): JsonLdIngredient {
  const raw = line.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const AMOUNT = /(?:\d+\s+)?(?:\d+\s*\/\s*\d+|\d+(?:\.\d+)?|[\u00bd\u00bc\u00be\u2153])/;
  const m = new RegExp('^(' + AMOUNT.source + '(?:\\s*[-\u2013]\\s*' + AMOUNT.source + ')?)\\s*(.*)$').exec(raw);
  if (!m) return { name: raw, qty: null, unit: null };

  const qtyText = m[1]!.split(/[-\u2013]/)[0]!.trim();
  const qty = parseAmount(qtyText);
  if (qty == null) return { name: raw, qty: null, unit: null };

  const rest = m[2]!.replace(/^\([^)]*\)\s*/, '');
  const [first, ...tail] = rest.split(' ');
  const unitCandidate = (first ?? '').toLowerCase().replace(/\.$/, '');
  if (unitCandidate && KNOWN_UNITS.has(unitCandidate)) {
    const unit = unitCandidate === 'grams' ? 'g'
      : unitCandidate === 'teaspoons' || unitCandidate === 'teaspoon' ? 'tsp'
      : unitCandidate === 'tablespoons' || unitCandidate === 'tablespoon' ? 'tbsp'
      : unitCandidate === 'cups' ? 'cup'
      : unitCandidate === 'pieces' ? 'piece'
      : unitCandidate === 'cloves' ? 'clove'
      : unitCandidate === 'pinches' ? 'pinch'
      : unitCandidate;
    const name = tail.join(' ').trim() || first!.trim();
    return { name, qty: Math.round(qty * 1000) / 1000, unit };
  }
  return { name: rest.trim() || raw, qty: Math.round(qty * 1000) / 1000, unit: null };
}

function flattenInstructions(value: Json, out: string[]): void {
  for (const node of asArray(value)) {
    if (typeof node === 'string') {
      const t = asText(node);
      if (t) out.push(t);
      continue;
    }
    if (!isObject(node)) continue;
    const type = String(node['@type'] ?? '');
    if (type.includes('HowToSection') || type.includes('ItemList')) {
      flattenInstructions(node.itemListElement ?? node.steps ?? null, out);
      continue;
    }
    const t = asText(node.text ?? node.name ?? null);
    if (t) out.push(t);
  }
}

/** Find the first schema.org/Recipe node anywhere in the parsed JSON-LD. */
export function findRecipeNode(node: Json, depth = 0): Record<string, Json> | null {
  if (depth > 6 || node == null) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findRecipeNode(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (!isObject(node)) return null;
  const type = node['@type'];
  const types = asArray(type).map((t) => String(t));
  if (types.some((t) => t === 'Recipe' || t.endsWith('/Recipe') || t.endsWith(':Recipe'))) return node;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'hasPart', 'itemListElement']) {
    if (key in node) {
      const hit = findRecipeNode(node[key] ?? null, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** All <script type="application/ld+json"> payloads in a page, parsed. */
export function extractJsonLdBlocks(html: string): Json[] {
  const blocks: Json[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const body = m[1]!.trim();
    if (!body) continue;
    try {
      blocks.push(JSON.parse(body));
    } catch {
      // Malformed JSON-LD is common (trailing commas, HTML entities). Skip
      // the block and let the next rung of the chain handle the page.
    }
  }
  return blocks;
}

/** Map a schema.org/Recipe node onto the fields the recipe table needs. */
export function mapRecipeNode(node: Record<string, Json>): JsonLdRecipe | null {
  const title = asText(node.name ?? node.headline ?? null);
  const ingredientLines = asArray(node.recipeIngredient ?? node.ingredients ?? null)
    .map((v) => asText(v))
    .filter((v): v is string => !!v);
  const stepsRaw: string[] = [];
  flattenInstructions(node.recipeInstructions ?? node.recipeSteps ?? null, stepsRaw);

  // A Recipe node with no ingredients and no steps is a menu stub, not a
  // recipe — treating it as one would import an empty shell.
  if (!title || (ingredientLines.length === 0 && stepsRaw.length === 0)) return null;

  const dietTags = new Set<string>();
  for (const tag of asArray(node.suitableForDiet)) {
    const text = asText(tag);
    if (!text) continue;
    const short = text.split('/').pop()!.replace(/(Diet|Restriction)$/i, '');
    if (short) dietTags.add(short.toLowerCase());
  }
  for (const keyword of asArray(node.keywords)) {
    const text = asText(keyword);
    if (!text) continue;
    text.split(',').forEach((k) => {
      const t = k.trim().toLowerCase();
      if (t === 'vegan' || t === 'vegetarian' || t === 'gluten-free' || t === 'jain') dietTags.add(t);
    });
  }

  const image = asArray(node.image)[0];
  const thumbnailUrl = typeof image === 'string' ? image : isObject(image) ? asText(image.url ?? null) : null;

  return {
    title,
    description: asText(node.description ?? null),
    servings: parseRecipeYield(node.recipeYield ?? node.yield ?? null),
    prepMinutes: parseIsoDuration(node.prepTime ?? null),
    cookMinutes: parseIsoDuration(node.cookTime ?? node.totalTime ?? null),
    cuisine: asText(node.recipeCuisine ?? null),
    course: asText(node.recipeCategory ?? null),
    dietTags: [...dietTags],
    thumbnailUrl,
    author: asText(node.author ?? node.creator ?? null),
    language: asText(node.inLanguage ?? null),
    ingredients: ingredientLines.map(parseIngredientLine).filter((i) => i.name.length > 0),
    steps: stepsRaw.map((text, index) => {
      const timer = /\b(\d+)\s*(?:-|to)?\s*(\d+)?\s*(?:min|minute)/i.exec(text);
      const timerSec = timer ? Number(timer[2] ?? timer[1]) * 60 : undefined;
      return { index: index + 1, text, ...(timerSec ? { timerSec } : {}) };
    }),
  };
}

/** JSON-LD first rung: page HTML -> recipe, or null when the page has none. */
export function extractRecipeFromJsonLd(html: string): JsonLdRecipe | null {
  for (const block of extractJsonLdBlocks(html)) {
    const node = findRecipeNode(block);
    if (!node) continue;
    const mapped = mapRecipeNode(node);
    if (mapped) return mapped;
  }
  return null;
}
