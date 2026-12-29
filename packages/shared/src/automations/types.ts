// Shared vocabulary for the agent routines. Every routine is the same shape:
// read what the cook already has, decide, and hand back a card that does
// nothing until it is approved.

export interface IngredientLine { name: string; quantity: number | null; unit: string | null; optional?: boolean }

export interface AutoRecipe {
  id: string;
  title: string;
  servings: number | null;
  cuisine?: string | null;
  course?: string | null;
  tags?: string[];
  dietTags?: string[];
  createdAt: string;
  lastCookedAt?: string | null;
  ingredients: IngredientLine[];
  steps: Array<{ text: string; timerSeconds: number | null }>;
  /** Prep plus cooking time, when the recipe says. */
  minutes?: number | null;
}

export interface PantryStock {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  expiryDate: string | null;
  lowThreshold: number | null;
  priceMinor?: number | null;
}

export interface CalendarMeal { id: string; recipeId: string; date: string; slot: string; servings: number; cooked: boolean; recurrenceRule?: string | null }
export interface DietRule { member: string; allergens: string[]; conditions?: string[]; severity?: string | null }
/** Stock used up by cooking. */
export interface Consumption { name: string; quantity: number; unit: string; date: string; expiryDate: string | null; priceMinor: number | null; remaining: number }
export interface CookRecord { recipeId: string; date: string; servings?: number | null; rating?: number | null; note?: string | null }
export interface FolderInfo { id: string; name: string; recipeIds: string[] }
export interface WasteEntry { name: string; quantity: number; unit: string; date: string }

export interface AutomationContext {
  /** The cook's local date, YYYY-MM-DD. */
  today: string;
  recipes: AutoRecipe[];
  pantry: PantryStock[];
  meals: CalendarMeal[];
  dietary: DietRule[];
  collections: FolderInfo[];
  waste: WasteEntry[];
  /** Grocery spend in the last seven days, in paise. */
  spendMinor: number;
  spendMonthMinor?: number;
  /** Names already on the draft shopping list. */
  cart?: string[];
  /** The last 30 days. */
  consumption?: Consumption[];
  cooks?: CookRecord[];
  /** Last price paid, by ingredient name. */
  prices?: Record<string, { minorPerUnit: number; unit: string }>;
  /** Per 100 g, by ingredient name. */
  nutrition?: Record<string, { kcal: number; protein: number }>;
  /** People in a shared workspace. */
  members?: Array<{ id: string; name: string }>;
  tasks?: Array<{ title: string; status: string; date: string }>;
}

export interface ShoppingNeed { name: string; quantity: number; unit: string }

export type CardAction =
  | { type: 'calendar.add'; recipeId: string; date: string; slot: string; servings: number }
  | { type: 'calendar.move'; entryId: string; title: string; from: string; to: string }
  | { type: 'shopping.add'; items: ShoppingNeed[] }
  /** A purchase list that someone with authority signs off. */
  | { type: 'order.draft'; items: ShoppingNeed[] }
  | { type: 'pantry.set'; pantryItemId: string; name: string; quantity: number; from: number; unit: string }
  | { type: 'pantry.add'; name: string; quantity: number; unit: string; priceMinor?: number; expiryDate?: string }
  | { type: 'budget.add'; amountMinor: number; label: string }
  | { type: 'folder.add'; collectionId: string; recipeId: string }
  | { type: 'task.create'; title: string; kind: 'prep' | 'restock'; date: string; assigneeId?: string }
  | { type: 'cook.log'; recipeId: string; date: string; servings: number; rating?: number }
  | { type: 'note.add'; recipeId: string; text: string }
  | { type: 'recipe.version'; recipeId: string; summary: string }
  /** Keep one recipe, file the other as a version of it. */
  | { type: 'recipe.merge'; keepId: string; dropId: string; title: string };

/**
 * The only ways an agent can change anything. Reversible tools may run on their
 * own and be undone; confirm tools always wait for a person.
 */
export const TOOLS: Record<CardAction['type'], { tier: 'reversible' | 'confirm'; permission?: string }> = {
  'calendar.add': { tier: 'reversible', permission: 'calendar.write' },
  'calendar.move': { tier: 'reversible', permission: 'calendar.write' },
  'shopping.add': { tier: 'reversible' },
  'order.draft': { tier: 'confirm', permission: 'team.manage' },
  'pantry.set': { tier: 'reversible', permission: 'pantry.write' },
  'pantry.add': { tier: 'reversible', permission: 'pantry.write' },
  'budget.add': { tier: 'reversible' },
  'folder.add': { tier: 'reversible', permission: 'recipes.write' },
  'task.create': { tier: 'reversible' },
  'cook.log': { tier: 'reversible' },
  'note.add': { tier: 'reversible' },
  'recipe.version': { tier: 'reversible', permission: 'recipes.write' },
  'recipe.merge': { tier: 'confirm', permission: 'recipes.delete' },
};

export function canAutoApply(actions: CardAction[]): boolean {
  return actions.length > 0 && actions.every((a) => TOOLS[a.type].tier === 'reversible');
}

export type AutomationKind =
  | 'cook_from_pantry' | 'use_it_first' | 'week_planner' | 'pantry_keeper' | 'prep_watch' | 'recipe_inbox'
  | 'host_helper' | 'cooks_note' | 'weekly_recap' | 'kitchen_shift'
  | 'replanner' | 'shopping_agent' | 'debrief' | 'receipt' | 'money_nutrition' | 'skill_coach' | 'recall';

export interface CardDraft {
  kind: AutomationKind;
  title: string;
  summary: string;
  lines: Array<{ text: string; detail?: string }>;
  actions: CardAction[];
  /** Alternatives: approving applies the one picked. `actions` is the first. */
  options?: Array<{ label: string; actions: CardAction[] }>;
  /** Text the cook can send from their own phone. */
  message?: string;
  /** The same situation must not produce a second card. */
  dedupeKey: string;
}

/** What a member needs to hold to approve or undo these actions in a shared workspace. */
export function requiredPermissions(actions: CardAction[]): string[] {
  return [...new Set(actions.map((a) => TOOLS[a.type].permission).filter((p): p is string => !!p))];
}
