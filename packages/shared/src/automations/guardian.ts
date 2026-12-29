// The safety layer every capability passes through: allergies, named diets and
// per-person dislikes. Rules and data only, so it behaves the same every time.
import { words } from './match';
import type { AutoRecipe, DietRule } from './types';

const MEAT = ['chicken', 'mutton', 'lamb', 'beef', 'pork', 'bacon', 'ham', 'keema', 'sausage', 'meat', 'fish', 'anchovy', 'tuna', 'salmon', 'prawn', 'shrimp', 'crab', 'lobster', 'mussel', 'egg', 'mayonnaise', 'gelatin', 'gelatine', 'lard'];
const DAIRY = ['milk', 'curd', 'paneer', 'cheese', 'butter', 'ghee', 'cream', 'khoya', 'buttermilk'];
const NUTS = ['nut', 'peanut', 'cashew', 'almond', 'walnut', 'pistachio', 'hazelnut'];
const GRAINS = ['wheat', 'atta', 'maida', 'semolina', 'bread', 'pasta', 'barley', 'roti', 'naan'];
const SWEET = ['sugar', 'jaggery', 'honey', 'syrup'];
const ONION_GARLIC = ['onion', 'garlic', 'shallot'];

/** What an allergy or intolerance word covers. */
const FAMILIES: Record<string, string[]> = {
  dairy: DAIRY, lactose: DAIRY.filter((f) => f !== 'ghee' && f !== 'butter'), nut: NUTS, peanut: ['peanut'], gluten: GRAINS,
  shellfish: ['shellfish', 'prawn', 'shrimp', 'crab', 'lobster', 'mussel'], egg: ['egg', 'mayonnaise'],
  soy: ['soy', 'tofu'], fish: ['fish', 'anchovy', 'tuna', 'salmon'], sesame: ['sesame', 'gingelly', 'tahini'],
  sugar: SWEET, chilli: ['chilli'], onion: ['onion', 'shallot'], garlic: ['garlic'],
};

const DIETS: Record<string, string[]> = {
  vegetarian: MEAT,
  vegan: [...MEAT, ...DAIRY, 'honey'],
  jain: [...MEAT, ...ONION_GARLIC, 'potato', 'carrot', 'radish', 'beetroot', 'ginger', 'mushroom', 'honey'],
  satvik: [...MEAT, ...ONION_GARLIC, 'mushroom', 'alcohol', 'wine', 'rum'],
  vrat: [...MEAT, ...ONION_GARLIC, ...GRAINS, 'rice', 'dal', 'lentil', 'chana', 'rajma', 'bean'],
  halal: ['pork', 'bacon', 'ham', 'lard', 'alcohol', 'wine', 'rum', 'beer', 'gelatin', 'gelatine'],
  'no onion garlic': ONION_GARLIC,
};
const DIET_NAMES: Record<string, string> = { veg: 'vegetarian', sattvic: 'satvik', fasting: 'vrat', upvas: 'vrat' };
/** "Coconut milk" and "peanut butter" are not dairy. */
const PLANT = new Set(['coconut', 'soy', 'almond', 'oat', 'cashew', 'peanut', 'cocoa', 'shea']);

export interface AllergyHit { member: string; allergen: string; ingredient: string }
export interface Assessment {
  /** Do not offer this dish. */
  blocked: AllergyHit[];
  /** Take this person's share out before the step. */
  split: Array<{ member: string; ingredient: string; step: number }>;
  /** Worth saying, not worth hiding the dish for. */
  warnings: AllergyHit[];
}

function contains(name: string, family: string[]): boolean {
  const w = words(name);
  return family.some((food) => {
    const at = w.indexOf(food);
    if (at < 0) return false;
    return !(DAIRY.includes(food) && at > 0 && PLANT.has(w[at - 1]!));
  });
}

export function assess(recipe: AutoRecipe, rules: DietRule[]): Assessment {
  const out: Assessment = { blocked: [], split: [], warnings: [] };
  const names = [...recipe.ingredients.map((i) => i.name), recipe.title];

  for (const rule of rules) {
    const block = (allergen: string, family: string[], into = out.blocked) => {
      const ingredient = names.find((n) => contains(n, family));
      if (ingredient) into.push({ member: rule.member, allergen, ingredient });
      return ingredient;
    };
    // An allergy is never split or warned about: the dish is out.
    for (const token of rule.allergens) {
      const key = words(token).join(' ') || token.trim().toLowerCase();
      block(token, FAMILIES[key] ?? [key]);
    }
    for (const token of rule.conditions ?? []) {
      const plain = token.trim().toLowerCase().replace(/[_-]/g, ' ');
      const diet = DIET_NAMES[plain] ?? plain;
      if (DIETS[diet]) { block(token, DIETS[diet]!); continue; }
      if (diet === 'diabetic') { block(token, SWEET, out.warnings); continue; }
      const avoid = diet.match(/^(?:no|without|avoid) (.+)$/)?.[1] ?? diet.match(/^(.+) free$/)?.[1];
      if (!avoid) continue;
      const key = words(avoid).join(' ');
      const family = FAMILIES[key] ?? [key];
      const ingredient = names.find((n) => contains(n, family));
      if (!ingredient) continue;
      const step = recipe.steps.findIndex((s) => contains(s.text, family));
      if (rule.severity === 'mild' && step >= 0) out.split.push({ member: rule.member, ingredient, step: step + 1 });
      else out.blocked.push({ member: rule.member, allergen: token, ingredient });
    }
  }
  return out;
}

export function allergyHits(recipe: AutoRecipe, rules: DietRule[]): AllergyHit[] {
  return assess(recipe, rules).blocked;
}

export function safeRecipes(recipes: AutoRecipe[], rules: DietRule[]): AutoRecipe[] {
  return recipes.filter((r) => allergyHits(r, rules).length === 0);
}

/** Is this single ingredient off limits for anyone? For shopping and swaps. */
export function ingredientHits(name: string, rules: DietRule[]): AllergyHit[] {
  return allergyHits({ id: '', title: '', servings: null, createdAt: '', steps: [], ingredients: [{ name, quantity: null, unit: null }] }, rules);
}
