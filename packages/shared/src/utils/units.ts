// Metric/imperial + Indian conventions (katori, tsp/tbsp), scaling rounding.
// FR-9.4, FR-10.2.

import type { UnitSystem } from '../types/enums';

/** Indian household units → canonical ml/g mapping (approximate). */
export const INDIAN_UNITS: Record<string, { type: 'volume' | 'mass'; ml?: number; g?: number }> = {
  katori: { type: 'volume', ml: 150 },
  chatak: { type: 'volume', ml: 50 },
  paav: { type: 'mass', g: 250 },
  tola: { type: 'mass', g: 11.66 },
  tsp: { type: 'volume', ml: 5 },
  tbsp: { type: 'volume', ml: 15 },
  cup: { type: 'volume', ml: 240 },
  glass: { type: 'volume', ml: 250 },
};

/** Round a scaled quantity with unit-aware rules (FR-10.2). */
export function roundQuantity(qty: number, unit: string): number {
  const u = unit.toLowerCase();
  // Countable items (eggs, rotis) → round up to nearest whole
  if (['piece', 'pcs', 'whole', 'egg', 'roti'].includes(u)) {
    return Math.max(1, Math.round(qty));
  }
  // Spices/salt → round to 2 decimals (don't over-precision)
  if (['tsp', 'tbsp', 'pinch'].includes(u)) {
    return Math.round(qty * 100) / 100;
  }
  // Everything else → round to 1 decimal, min 0.1
  const rounded = Math.round(qty * 10) / 10;
  return Math.max(0.1, rounded);
}

/** Scale ingredient quantities with non-linear correction (FR-10.2). */
export function scaleQuantity(qty: number, unit: string, scaleFactor: number, name?: string): number {
  const u = unit.toLowerCase();
  let adjusted = scaleFactor;
  // Leaveners scale at ~0.85: they are already super-saturating, so doubling
  // them at 2x changes the chemistry, not just the size.
  //
  // This used to read `/baking|soda|powder|yeast/i.test(u)` — testing the
  // *unit* against an ingredient regex. A unit is "tsp"/"tbsp"/"g", so the
  // branch was unreachable dead code and every leavener silently fell through
  // to the spice exponent instead. It needs the ingredient NAME, which is why
  // `name` is now an optional trailing parameter: existing 3-arg callers are
  // unaffected, and callers that do know the name get the intended behaviour.
  const isLeavener = !!name && /baking\s*(powder|soda)|bicarb|yeast|cream\s*of\s*tartar|nitrogen/i.test(name);
  if (isLeavener && ['tsp', 'tbsp', 'g', 'kg'].includes(u)) {
    adjusted = Math.pow(scaleFactor, 0.85);
  } else if (['tsp', 'tbsp', 'pinch', 'g', 'kg'].includes(u) && qty < 10) {
    // Spices scale at ~0.8 exponent (don't double salt for 2x servings)
    adjusted = Math.pow(scaleFactor, 0.8);
  }
  return roundQuantity(qty * adjusted, unit);
}

/** Convert between unit systems. */export function convertUnit(value: number, fromUnit: string, toSystem: UnitSystem): { value: number; unit: string } {
  const from = fromUnit.toLowerCase();
  const indian = INDIAN_UNITS[from];
  if (indian && toSystem === 'metric') {
    if (indian.type === 'volume' && indian.ml) return { value: indian.ml * value, unit: 'ml' };
    if (indian.type === 'mass' && indian.g) return { value: indian.g * value, unit: 'g' };
  }
  // Imperial → metric
  if (toSystem === 'metric') {
    if (from === 'lb') return { value: value * 453.592, unit: 'g' };
    if (from === 'oz') return { value: value * 28.3495, unit: 'g' };
    if (from === 'fl oz') return { value: value * 29.5735, unit: 'ml' };
    if (from === 'cup') return { value: value * 240, unit: 'ml' };
  }
  // Metric → imperial
  if (toSystem === 'imperial') {
    if (from === 'g') return { value: value / 453.592, unit: 'lb' };
    if (from === 'kg') return { value: value * 2.20462, unit: 'lb' };
    if (from === 'ml') return { value: value / 29.5735, unit: 'fl oz' };
    if (from === 'l') return { value: value * 33.814, unit: 'fl oz' };
  }
  return { value, unit: fromUnit };
}

/** Main-dish ingredient keywords used by the serving predictor (FR-10.1). */const MAIN_DISH_KEYS = /(chicken|mutton|fish|prawn|paneer|egg|tofu|rice|atta|flour|potato|aloo|dal|lentil|pasta|noodle|oat|soya|mushroom|vegetable|sabzi|omelet|omelette|dosa|pancake|paratha|biryani)/i;

/**
 * Heuristic serving prediction (FR-10.1): "2 omelets → serves 2".
 * Estimates how many people a prepared quantity serves from the
 * main-ingredient mass/volume; falls back to countable mains.
 */
export function predictServings(
  ingredients: Array<{ name: string; qty: number | null; unit: string | null }>,
): { serves: number; basis: string } {
  // 1) Countable main pieces: eggs → 2 per person, rotis/parathas → 3.
  for (const ing of ingredients) {
    if (!ing.qty || !ing.unit) continue;
    const u = ing.unit.toLowerCase();
    if (['egg', 'eggs', 'piece', 'pieces', 'pcs', 'whole'].includes(u) && MAIN_DISH_KEYS.test(ing.name)) {
      const perPerson = /omelet|omelette|dosa|utthapam|pancake/i.test(ing.name) ? 2 : 3;
      return { serves: Math.max(1, Math.floor(ing.qty / perPerson)), basis: `countable main (${ing.name} ×${ing.qty})` };
    }
  }
  // 2) Mass of the dominant main ingredient — ~250 g cooked per person.
  let mainGrams = 0;
  let mainName = '';
  for (const ing of ingredients) {
    if (!ing.qty || !MAIN_DISH_KEYS.test(ing.name)) continue;
    const u = (ing.unit ?? 'g').toLowerCase();
    let grams = ing.qty;
    if (u === 'kg') grams *= 1000;
    else if (['cup'].includes(u)) grams *= 150;
    else if (['katori', 'bowl'].includes(u)) grams *= 150;
    // Volume -> mass. This must ASSIGN, not multiply: `grams` was already
    // seeded with ing.qty, so `grams *= ing.qty * ...` squared the quantity —
    // 200 ml read as 20 000 g instead of 100 g, a 200x over-count that made
    // predictServings() report absurd serving counts for any recipe using
    // millilitres.
    else if (u === 'l') grams = ing.qty * 1000 * 0.5;
    else if (u === 'ml') grams = ing.qty * 0.5;
    else if (!['g', 'gm', 'grams'].includes(u)) grams *= 100;
    if (grams > mainGrams) {
      mainGrams = grams;
      mainName = ing.name;
    }
  }
  if (mainGrams > 0) {
    return { serves: Math.max(1, Math.round(mainGrams / 250)), basis: `main mass ${Math.round(mainGrams)}g (${mainName})` };
  }
  // 3) Fallback: ingredient-count heuristic — 4 ingredients ≈ 2 servings.
  return { serves: Math.min(6, Math.max(1, Math.ceil(ingredients.length / 2))), basis: 'ingredient-count heuristic' };
}

/** Bulk-cook batching advice for ×10+ scale mode (FR-10.3). */
export function batchingAdvice(scaleFactor: number): { batches: number; note: string } | null {
  if (scaleFactor < 10) return null;
  const batches = Math.min(8, Math.ceil(scaleFactor / 10));
  return {
    batches,
    note:
      scaleFactor > 30
        ? `Commercial scale ×${scaleFactor}: cook in ~${batches} batches, stagger starts 15 min apart, and verify pan capacity before starting.`
        : `Cook in ~${batches} batches for even results at ×${scaleFactor}.`,
  };
}

type BaseKind = 'mass' | 'volume' | 'count';

const MASS_TO_G: Record<string, number> = {
  g: 1, gm: 1, gram: 1, grams: 1, kg: 1000, mg: 0.001, lb: 453.592, lbs: 453.592,
  oz: 28.3495, tola: 11.66, paav: 250,
};
const VOLUME_TO_ML: Record<string, number> = {
  ml: 1, l: 1000, litre: 1000, liter: 1000, tsp: 5, tbsp: 15, cup: 240,
  katori: 150, glass: 250, chatak: 50, 'fl oz': 29.5735, floz: 29.5735,
};
const COUNT_UNITS = new Set(['piece', 'pieces', 'pcs', 'pc', 'whole', 'egg', 'eggs', 'roti', 'rotis', 'clove', 'cloves', 'slice', 'slices']);

/**
 * FR-8.4 unit conversion for pantry consumption: normalize any supported
 * unit to its base (g / ml / piece). Returns null when either side is an
 * unknown unit — callers fall back to raw subtraction (previous behavior).
 */
export function toBaseUnit(value: number, unit: string): { value: number; base: 'g' | 'ml' | 'piece'; kind: BaseKind } | null {
  const u = unit.trim().toLowerCase();
  if (MASS_TO_G[u] !== undefined) return { value: value * MASS_TO_G[u]!, base: 'g', kind: 'mass' };
  if (VOLUME_TO_ML[u] !== undefined) return { value: value * VOLUME_TO_ML[u]!, base: 'ml', kind: 'volume' };
  if (COUNT_UNITS.has(u)) return { value, base: 'piece', kind: 'count' };
  return null;
}

/**
 * Convert `value` from one unit into another when both map to the same base
 * kind (e.g. 1 katori → 150 ml, 0.5 kg → 500 g). Returns null when the units
 * are incompatible — callers keep the legacy same-unit assumption.
 */
export function convertToUnit(value: number, fromUnit: string, toUnit: string): number | null {
  const a = toBaseUnit(value, fromUnit);
  const b = toBaseUnit(1, toUnit);
  if (!a || !b || a.kind !== b.kind) return null;
  return a.value / (b.value || 1);
}
/** "2 katori" → "≈ 300 ml", so a household measure stays visible beside it. */
export function metricHint(quantity: number, unit: string | null | undefined): string | null {
  const known = unit ? INDIAN_UNITS[unit.trim().toLowerCase()] : undefined;
  // Spoons and cups are understood as they are.
  if (!known || ['tsp', 'tbsp', 'cup'].includes(unit!.trim().toLowerCase())) return null;
  const value = Math.round((known.ml ?? known.g ?? 0) * quantity);
  return value > 0 ? `≈ ${value} ${known.type === 'volume' ? 'ml' : 'g'}` : null;
}
