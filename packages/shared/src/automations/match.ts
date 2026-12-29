// Matching pantry rows to recipe lines, and keeping allergens out.
import { convertToUnit } from '../utils/units';
import type { AutoRecipe, PantryStock, ShoppingNeed } from './types';

const DESCRIPTORS = new Set(['chopped', 'sliced', 'diced', 'minced', 'finely', 'roughly', 'fresh', 'large', 'small', 'medium', 'ripe', 'crushed', 'grated', 'peeled', 'optional']);
/** Assumed to be in every kitchen. */
const STAPLES = new Set(['water', 'salt']);

export function singular(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('oes')) return word.slice(0, -2);
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** The same food under a local name, so one pantry word serves every language. */
const ALIASES: Record<string, string> = {
  pyaz: 'onion', pyaaz: 'onion', kanda: 'onion', lahsun: 'garlic', lehsun: 'garlic', aloo: 'potato', alu: 'potato',
  tamatar: 'tomato', doodh: 'milk', dahi: 'curd', yogurt: 'curd', yoghurt: 'curd', moongfali: 'peanut', moongphali: 'peanut',
  groundnut: 'peanut', kaju: 'cashew', badam: 'almond', mirch: 'chilli', mirchi: 'chilli', chili: 'chilli', haldi: 'turmeric',
  jeera: 'cumin', dhania: 'coriander', adrak: 'ginger', chawal: 'rice', chini: 'sugar', shakkar: 'sugar', gur: 'jaggery',
  anda: 'egg', murgh: 'chicken', gosht: 'mutton', suji: 'semolina', sooji: 'semolina', rava: 'semolina', til: 'sesame',
  soya: 'soy', aam: 'mango',
  'प्याज': 'onion', 'लहसुन': 'garlic', 'आलू': 'potato', 'टमाटर': 'tomato', 'दूध': 'milk', 'दही': 'curd', 'पनीर': 'paneer',
  'मूंगफली': 'peanut', 'काजू': 'cashew', 'बादाम': 'almond', 'चावल': 'rice', 'अंडा': 'egg', 'घी': 'ghee',
};

export function words(name: string): string[] {
  return name
    // Drop the Devanagari nukta, which is typed inconsistently (प्याज़ / प्याज).
    .normalize('NFD')
    .replace(/\u093c/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !DESCRIPTORS.has(w))
    .map(singular)
    .map((w) => ALIASES[w] ?? w);
}

/**
 * A more specific pantry item satisfies a generic line ("basmati rice" for
 * "rice"). Never the other way round: milk is not coconut milk.
 */
export function matchesPantry(ingredient: string, pantryName: string): boolean {
  const need = words(ingredient);
  const have = new Set(words(pantryName));
  return need.length > 0 && need.every((w) => have.has(w));
}

export function usable(item: PantryStock, today: string): boolean {
  return item.quantity > 0 && (!item.expiryDate || item.expiryDate >= today);
}

export interface Coverage {
  have: PantryStock[];
  missing: ShoppingNeed[];
  /** 0 to 1: the share of required lines already covered. */
  ratio: number;
}

export function coverage(recipe: AutoRecipe, pantry: PantryStock[], today: string, scale = 1): Coverage {
  const have: PantryStock[] = [];
  const missing: ShoppingNeed[] = [];
  let required = 0;
  for (const line of recipe.ingredients) {
    const w = words(line.name);
    if (line.optional || w.length === 0 || (w.length === 1 && STAPLES.has(w[0]!))) continue;
    required += 1;
    const need = line.quantity == null ? null : line.quantity * scale;
    const unit = line.unit ?? 'pc';
    const item = pantry.find((p) => usable(p, today) && matchesPantry(line.name, p.name));
    if (!item) {
      missing.push({ name: line.name, quantity: need ?? 1, unit });
      continue;
    }
    have.push(item);
    // A shortfall is only claimed when the two units can really be compared.
    const stocked = item.unit === unit ? item.quantity : convertToUnit(item.quantity, item.unit, unit);
    if (need != null && stocked != null && stocked + 1e-9 < need) {
      missing.push({ name: line.name, quantity: round(need - stocked), unit });
    }
  }
  return { have, missing, ratio: required === 0 ? 0 : (required - missing.length) / required };
}

export function round(value: number): number {
  return Math.round(value * 100) / 100;
}
