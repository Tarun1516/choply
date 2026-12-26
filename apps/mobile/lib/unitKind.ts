// Which glyph a unit gets. Recipes and scans spell units many ways.

export type UnitKind =
  | 'g' | 'kg' | 'ml' | 'l' | 'cup' | 'tsp' | 'tbsp' | 'pcs' | 'dozen'
  | 'pinch' | 'bunch' | 'packet' | 'can' | 'slice';

const ALIASES: Record<UnitKind, string[]> = {
  g: ['g', 'gm', 'gms', 'gram', 'grams', 'mg', 'oz', 'ounce', 'ounces'],
  kg: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'lb', 'lbs', 'pound', 'pounds'],
  ml: ['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters', 'fl oz', 'drop', 'drops'],
  l: ['l', 'ltr', 'litre', 'litres', 'liter', 'liters'],
  cup: ['cup', 'cups', 'glass', 'glasses'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'],
  tbsp: ['tbsp', 'tbs', 'tablespoon', 'tablespoons'],
  pcs: ['pcs', 'pc', 'piece', 'pieces', 'nos', 'no', 'unit', 'units', 'whole', 'clove', 'cloves'],
  dozen: ['dozen', 'dozens'],
  pinch: ['pinch', 'pinches', 'dash'],
  bunch: ['bunch', 'bunches', 'sprig', 'sprigs', 'leaves'],
  packet: ['packet', 'packets', 'pack', 'packs', 'box', 'boxes'],
  can: ['can', 'cans', 'tin', 'tins', 'jar', 'jars', 'bottle', 'bottles'],
  slice: ['slice', 'slices'],
};

const BY_NAME = new Map<string, UnitKind>(
  (Object.entries(ALIASES) as [UnitKind, string[]][]).flatMap(([kind, names]) => names.map((n) => [n, kind] as const)),
);

/** Null for no unit; an unknown word counts as pieces. */
export function unitKind(unit: string | null | undefined): UnitKind | null {
  const name = (unit ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!name) return null;
  return BY_NAME.get(name) ?? 'pcs';
}
