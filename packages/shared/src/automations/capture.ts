// Turning what just happened into records: a saved recipe, a finished cook, a
// shop receipt.
import { assess } from './guardian';
import { words } from './match';
import { pantryKeeper } from './builders';
import { addDays, list, needText, rupees } from './stock';
import type { AutomationContext, AutoRecipe, CardAction, CardDraft } from './types';

const FILLER = new Set(['style', 'restaurant', 'recipe', 'easy', 'best', 'homemade', 'quick', 'dhaba', 'authentic', 'simple', 'the', 'how', 'to', 'make']);

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const both = [...a].filter((x) => b.has(x)).length;
  return both / (a.size + b.size - both);
}

/** The same dish saved twice, say from two different videos. */
export function findDuplicate(recipe: AutoRecipe, others: AutoRecipe[]): AutoRecipe | null {
  const title = (r: AutoRecipe) => new Set(words(r.title).filter((w) => !FILLER.has(w)));
  const items = (r: AutoRecipe) => new Set(r.ingredients.map((i) => words(i.name).join(' ')).filter(Boolean));
  return others.find((o) => o.id !== recipe.id && overlap(title(o), title(recipe)) >= 0.6 && overlap(items(o), items(recipe)) >= 0.5) ?? null;
}

/** Diets the ingredient list allows. No ingredients means no claim. */
export function dietTagsFor(recipe: AutoRecipe): string[] {
  if (recipe.ingredients.length === 0) return [];
  return ['vegetarian', 'vegan', 'jain', 'satvik'].filter((diet) => assess(recipe, [{ member: '', allergens: [], conditions: [diet] }]).blocked.length === 0);
}

export interface DebriefInput { recipeId: string; rating?: number; changed?: string; servings?: number; takeStock?: boolean }

/** After a cook: log it, take the stock, keep the lesson. */
export function debrief(ctx: AutomationContext, input: DebriefInput): CardDraft | null {
  const r = ctx.recipes.find((x) => x.id === input.recipeId);
  if (!r) return null;
  const servings = input.servings ?? r.servings ?? 2;
  const actions: CardAction[] = [{ type: 'cook.log', recipeId: r.id, date: ctx.today, servings, ...(input.rating ? { rating: input.rating } : {}) }];
  const lines: CardDraft['lines'] = [{ text: `${r.title}, ${servings} servings`, detail: input.rating ? `rated ${input.rating} of 5` : 'cooked' }];

  // Marking the calendar entry cooked already took the stock.
  const taken = ctx.meals.some((m) => m.recipeId === r.id && m.date === ctx.today && m.cooked);
  if (!taken && input.takeStock !== false) {
    const stock = pantryKeeper(ctx, { recipeId: r.id, servings })?.actions ?? [];
    for (const a of stock) {
      if (a.type === 'pantry.set' && a.quantity !== a.from) {
        actions.push(a);
        lines.push({ text: a.name, detail: `${a.from} → ${a.quantity} ${a.unit}` });
      }
    }
    for (const a of stock) {
      if (a.type === 'shopping.add') {
        actions.push(a);
        lines.push(...a.items.map((i) => ({ text: needText(i), detail: 'to restock' })));
      }
    }
  }
  const changed = input.changed?.trim();
  if (changed) {
    actions.push({ type: 'note.add', recipeId: r.id, text: changed }, { type: 'recipe.version', recipeId: r.id, summary: changed });
    lines.push({ text: `For next time: ${changed}`, detail: 'saved as your version' });
  }
  return {
    kind: 'debrief',
    title: `How ${r.title} went`,
    summary: changed ? `Logged, with your note: ${changed}` : 'Logged.',
    lines,
    actions,
    dedupeKey: `debrief:${ctx.today}:${r.id}`,
  };
}

/** Typical days a thing keeps once bought. Unlisted food gets no date. */
const SHELF_LIFE: Array<[RegExp, number]> = [
  [/\b(chicken|mutton|fish|prawn)/i, 2],
  [/\b(milk|spinach|palak|coriander|mint|greens|leaves)\b/i, 3],
  [/\b(bread|banana)/i, 4],
  [/\b(curd|dahi|paneer|cream|mushroom)/i, 5],
  [/\b(tomato|capsicum|cucumber|beans)/i, 7],
  [/\begg/i, 14],
  [/\b(onion|potato|garlic|apple|butter)/i, 30],
  [/\b(rice|atta|dal|flour|sugar|salt|oil|lentil)/i, 180],
];

export interface ReceiptLine { name: string; quantity: number; unit: string; priceMinor?: number | null }

export function receiptCard(ctx: AutomationContext, bought: ReceiptLine[]): CardDraft | null {
  const items = bought.filter((b) => b.name.trim() && b.quantity > 0);
  if (items.length === 0) return null;
  const actions: CardAction[] = items.map((b) => {
    const days = SHELF_LIFE.find(([re]) => re.test(b.name))?.[1];
    return {
      type: 'pantry.add', name: b.name.trim(), quantity: b.quantity, unit: b.unit,
      ...(b.priceMinor ? { priceMinor: b.priceMinor } : {}),
      ...(days ? { expiryDate: addDays(ctx.today, days) } : {}),
    };
  });
  const total = items.reduce((sum, b) => sum + (b.priceMinor ?? 0), 0);
  if (total > 0) actions.push({ type: 'budget.add', amountMinor: total, label: 'Receipt' });
  return {
    kind: 'receipt',
    title: 'Add your shopping',
    summary: `${items.length} items${total ? `, ${rupees(total)}` : ''}. Expiry dates are estimates.`,
    lines: actions.flatMap((a) => (a.type === 'pantry.add'
      ? [{ text: needText(a), detail: a.expiryDate ? `use by about ${a.expiryDate}` : 'no expiry date' }]
      : [])),
    actions,
    dedupeKey: `receipt:${ctx.today}:${list(items.map((i) => `${i.name} ${i.quantity}`))}:${total}`,
  };
}
