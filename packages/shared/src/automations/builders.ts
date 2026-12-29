// One builder per routine. Each returns a card, or null when there is nothing
// worth interrupting the cook for. No model call, no invented prices.
import { convertToUnit } from '../utils/units';
import { allergyHits, assess, safeRecipes } from './guardian';
import { scheduleMeal, inferStep } from './mealSchedule';
import { coverage, matchesPantry, round, words } from './match';
import { costOf, planRules, planWeek } from './planner';
import { findDuplicate } from './capture';
import {
  addDays, dayName, expiringWithin, list, needText, reservedPantry, rupees, savedBeforeExpiry, weekShopping,
} from './stock';
import type { AutomationContext, AutoRecipe, CardAction, CardDraft, ShoppingNeed } from './types';

export { addDays };

export interface Suggestion {
  recipeId: string;
  title: string;
  ratio: number;
  have: string[];
  missing: ShoppingNeed[];
  usesExpiring: string[];
}

/** Saved dishes ranked by what is already in the kitchen. */
export function suggestFromPantry(ctx: AutomationContext, limit = 10): Suggestion[] {
  const soon = new Set(expiringWithin(ctx.pantry, ctx.today, 3).map((p) => p.id));
  const recent = addDays(ctx.today, -5);
  return safeRecipes(ctx.recipes, ctx.dietary)
    .map((r) => {
      const c = coverage(r, ctx.pantry, ctx.today);
      return {
        recipeId: r.id,
        title: r.title,
        ratio: c.ratio,
        have: c.have.map((p) => p.name),
        missing: c.missing,
        usesExpiring: c.have.filter((p) => soon.has(p.id)).map((p) => p.name),
        recentlyCooked: !!r.lastCookedAt && r.lastCookedAt.slice(0, 10) >= recent,
      };
    })
    .filter((s) => s.have.length > 0 && s.ratio >= 0.5)
    .sort((a, b) =>
      a.missing.length - b.missing.length
      || b.usesExpiring.length - a.usesExpiring.length
      || Number(a.recentlyCooked) - Number(b.recentlyCooked)
      || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map(({ recentlyCooked: _, ...s }) => s);
}

function dishActions(ctx: AutomationContext, r: AutoRecipe, date: string): { actions: CardAction[]; missing: ShoppingNeed[] } {
  const { missing } = coverage(r, ctx.pantry, ctx.today);
  const actions: CardAction[] = [{ type: 'calendar.add', recipeId: r.id, date, slot: 'dinner', servings: r.servings ?? 2 }];
  if (missing.length > 0) actions.push({ type: 'shopping.add', items: missing });
  return { actions, missing };
}

export function cookFromPantry(ctx: AutomationContext, input: { recipeId?: string } = {}): CardDraft | null {
  const chosen = input.recipeId ?? suggestFromPantry(ctx, 1)[0]?.recipeId;
  const r = safeRecipes(ctx.recipes, ctx.dietary).find((x) => x.id === chosen);
  if (!r) return null;
  const { actions, missing } = dishActions(ctx, r, ctx.today);
  return {
    kind: 'cook_from_pantry',
    title: `Cook ${r.title} tonight`,
    summary: missing.length ? `You need ${list(missing.map((m) => m.name))}.` : 'You already have everything.',
    lines: missing.map((m) => ({ text: needText(m), detail: 'to buy' })),
    actions,
    dedupeKey: `cook_from_pantry:${ctx.today}:${r.id}`,
  };
}

export function useItFirst(ctx: AutomationContext): CardDraft | null {
  const expiring = expiringWithin(ctx.pantry, ctx.today, 3);
  const emptyTonight = !ctx.meals.some((m) => m.date === ctx.today && m.slot === 'dinner');
  if (expiring.length === 0 && !emptyTonight) return null;
  // Stock already promised to planned meals is not offered twice.
  const free = { ...ctx, pantry: reservedPantry(ctx) };
  const safe = safeRecipes(ctx.recipes, ctx.dietary);
  const ranked = expiring.length
    ? safe
      .map((r) => ({ r, uses: expiring.filter((p) => r.ingredients.some((i) => matchesPantry(i.name, p.name))), c: coverage(r, free.pantry, ctx.today) }))
      .filter((x) => x.uses.length > 0)
      .sort((a, b) => b.uses.length - a.uses.length || a.c.missing.length - b.c.missing.length)
    : suggestFromPantry(free, 3).map((s) => ({ r: safe.find((r) => r.id === s.recipeId)!, uses: [], c: coverage(safe.find((r) => r.id === s.recipeId)!, free.pantry, ctx.today) }));
  const picks = ranked.slice(0, 3);
  if (picks.length === 0 && expiring.length === 0) return null;
  const options = picks.map((p) => ({ label: p.r.title, actions: dishActions(free, p.r, ctx.today).actions }));
  const lines: CardDraft['lines'] = picks.length
    ? picks.map((p) => ({
      text: p.r.title,
      detail: [p.uses.length ? `uses ${list(p.uses.map((u) => u.name))}` : '', p.c.missing.length ? `need ${list(p.c.missing.map((m) => m.name))}` : 'you have everything'].filter(Boolean).join('; '),
    }))
    : expiring.map((p) => ({ text: p.name, detail: `expires ${p.expiryDate}. No saved recipe uses it.` }));
  const saved = savedBeforeExpiry(ctx);
  if (saved.minor > 0) lines.push({ text: `${rupees(saved.minor)} of ${list(saved.names)} used before expiry this week` });
  return {
    kind: 'use_it_first',
    title: expiring.length ? 'Use these first' : 'Dinner tonight?',
    summary: expiring.length ? `Expiring within three days: ${list(expiring.slice(0, 4).map((p) => p.name))}.` : 'Nothing is planned. These fit what you have.',
    lines,
    actions: options[0]?.actions ?? [],
    options,
    dedupeKey: `use_it_first:${ctx.today}`,
  };
}

export const weekPlanner = (ctx: AutomationContext): CardDraft | null => planWeek(ctx);

/**
 * Scheduled runs only restock. Stock is deducted just when the cook names a dish
 * they made, because the calendar's "I cooked it" already deducts its own.
 */
export function pantryKeeper(ctx: AutomationContext, input: { recipeId?: string; servings?: number; deduct?: boolean } = {}): CardDraft | null {
  const r = ctx.recipes.find((x) => x.id === input.recipeId);
  const recipeId = r?.id;
  const actions: CardAction[] = [];
  const buy = new Map<string, ShoppingNeed>();
  if (r && input.deduct !== false) {
    const servings = input.servings ?? r.servings ?? 1;
    const scale = servings / (r.servings || servings);
    for (const line of r.ingredients) {
      if (line.quantity == null) continue;
      const item = ctx.pantry.find((p) => p.quantity > 0 && matchesPantry(line.name, p.name));
      if (!item) continue;
      const unit = line.unit ?? 'pc';
      const used = unit === item.unit ? line.quantity * scale : convertToUnit(line.quantity * scale, unit, item.unit);
      if (used == null) continue;
      const left = Math.max(0, round(item.quantity - used));
      actions.push({ type: 'pantry.set', pantryItemId: item.id, name: item.name, quantity: left, from: item.quantity, unit: item.unit });
      if (left <= (item.lowThreshold ?? 0)) buy.set(item.id, { name: item.name, quantity: round(Math.max(used, item.lowThreshold ?? 1)), unit: item.unit });
    }
  }
  for (const p of ctx.pantry) {
    if (p.lowThreshold != null && p.quantity <= p.lowThreshold && !buy.has(p.id)) {
      buy.set(p.id, { name: p.name, quantity: p.lowThreshold || 1, unit: p.unit });
    }
  }
  const items = [...buy.values()];
  if (actions.length === 0 && items.length === 0) return null;
  const changes = actions.map((a) => a as Extract<CardAction, { type: 'pantry.set' }>);
  if (items.length) actions.push({ type: 'shopping.add', items });
  return {
    kind: 'pantry_keeper',
    title: r && changes.length ? `Update stock after ${r.title}` : 'Restock list',
    summary: `${changes.length} stock changes, ${items.length} to restock.`,
    lines: [
      ...changes.map((c) => ({ text: c.name, detail: `${c.from} → ${c.quantity} ${c.unit}` })),
      ...items.map((i) => ({ text: needText(i), detail: 'to restock' })),
    ],
    actions,
    dedupeKey: `pantry_keeper:${ctx.today}:${recipeId ?? 'low'}`,
  };
}

const SOAK = /\b(rajma|chana|chickpeas?|chole|kabuli|lobia|soak\w*)\b/i;
const PREP: Array<[RegExp, string]> = [
  [SOAK, 'Soak'],
  [/marinat/i, 'Marinate'],
  [/\b(thaw|defrost|frozen)\b/i, 'Thaw'],
  [/\b(ferment\w*|overnight)\b/i, 'Start the overnight step'],
];

export function prepTasks(r: AutoRecipe): string[] {
  const text = [...r.ingredients.map((i) => i.name), ...r.steps.map((s) => s.text)];
  const out: string[] = [];
  for (const [pattern, verb] of PREP) {
    const found = text.find((t) => pattern.test(t));
    if (!found) continue;
    const item = r.ingredients.find((i) => pattern.test(i.name))?.name;
    out.push(item ? `${verb}: ${item}` : `${verb} for ${r.title}`);
  }
  return out;
}

export function prepWatch(ctx: AutomationContext): CardDraft | null {
  const tomorrow = addDays(ctx.today, 1);
  const lines = ctx.meals
    .filter((m) => m.date === tomorrow)
    .flatMap((m) => {
      const r = ctx.recipes.find((x) => x.id === m.recipeId);
      return r ? prepTasks(r).map((text) => ({ text, detail: `for ${r.title} (${m.slot})` })) : [];
    });
  if (lines.length === 0) return null;
  return {
    kind: 'prep_watch',
    title: 'Get ready for tomorrow',
    summary: lines.map((l) => l.text).join(', '),
    lines,
    actions: [],
    dedupeKey: `prep_watch:${tomorrow}`,
  };
}

export function recipeInbox(ctx: AutomationContext, input: { recipeId?: string } = {}): CardDraft | null {
  const since = addDays(ctx.today, -1);
  const r = input.recipeId
    ? ctx.recipes.find((x) => x.id === input.recipeId)
    : [...ctx.recipes].filter((x) => x.createdAt.slice(0, 10) >= since).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!r) return null;
  const hits = allergyHits(r, ctx.dietary);
  const splits = assess(r, ctx.dietary).split;
  const { missing } = coverage(r, ctx.pantry, ctx.today);
  const haystack = new Set(words([r.title, r.cuisine ?? '', r.course ?? '', ...(r.tags ?? [])].join(' ')));
  const folder = ctx.collections.find((c) => !c.recipeIds.includes(r.id) && words(c.name).some((w) => haystack.has(w)));
  const actions: CardAction[] = [];
  // Only an older recipe counts as the original.
  const twin = findDuplicate(r, ctx.recipes.filter((x) => x.createdAt < r.createdAt));
  if (twin) actions.push({ type: 'recipe.merge', keepId: twin.id, dropId: r.id, title: r.title });
  if (!twin && !hits.length && missing.length) actions.push({ type: 'shopping.add', items: missing });
  if (!twin && folder) actions.push({ type: 'folder.add', collectionId: folder.id, recipeId: r.id });
  const gaps = [
    ...(r.steps.length === 0 ? ['No steps yet'] : []),
    ...(r.ingredients.length === 0 ? ['No ingredients yet'] : []),
    ...(r.ingredients.length > 0 && r.ingredients.every((i) => i.quantity == null) ? ['No quantities yet'] : []),
  ];
  return {
    kind: 'recipe_inbox',
    title: `New recipe: ${r.title}`,
    summary: twin
      ? `This looks like “${twin.title}”, which you already have.`
      : hits.length
      ? `Not safe for ${list([...new Set(hits.map((h) => h.member))])}: contains ${list([...new Set(hits.map((h) => h.ingredient))])}.`
      : missing.length ? `You are missing ${missing.length} items.` : 'You have everything for this.',
    lines: [
      ...(twin ? [{ text: `Keep it as a version of ${twin.title}` }] : []),
      ...(hits.length || twin ? [] : missing.map((m) => ({ text: needText(m), detail: 'to buy' }))),
      ...gaps.map((text) => ({ text, detail: 'worth adding before you share it' })),
      ...splits.map((p) => ({ text: `Take out ${p.member}'s portion before step ${p.step}`, detail: p.ingredient })),
      ...(folder && !twin ? [{ text: `File under ${folder.name}` }] : []),
    ],
    actions,
    dedupeKey: `recipe_inbox:${r.id}`,
  };
}

const MEAT = /\b(chicken|mutton|lamb|beef|pork|fish|prawn|shrimp|crab|egg|keema|bacon|sausage|meat)s?\b/i;
export function isVegetarian(r: AutoRecipe): boolean {
  if (r.dietTags?.some((t) => /^(vegan|vegetarian)$/i.test(t))) return true;
  return !MEAT.test([r.title, ...r.ingredients.map((i) => i.name)].join(' '));
}

const PERISHABLE = /\b(milk|curd|paneer|cream|butter|cheese|chicken|fish|mutton|egg|spinach|palak|coriander|mint|tomato|gourd|greens|leaves|bread)\b/i;

export interface EventInput {
  date: string;
  guests: number;
  vegetarians?: number;
  dishes?: number;
  diets?: string[];
  serveAt?: number;
  burners?: number;
  budgetMinor?: number;
}

export function hostHelper(ctx: AutomationContext, input: EventInput): CardDraft | null {
  const wanted = input.dishes ?? 3;
  const vegWanted = input.vegetarians ? Math.max(1, Math.ceil((wanted * input.vegetarians) / input.guests)) : 0;
  const ranked = safeRecipes(ctx.recipes, planRules(ctx, input.diets))
    .map((r) => ({ r, ratio: coverage(r, ctx.pantry, ctx.today).ratio }))
    .sort((a, b) => b.ratio - a.ratio || a.r.title.localeCompare(b.r.title))
    .map((x) => x.r);
  const veg = ranked.filter(isVegetarian).slice(0, vegWanted);
  // Prefer a different course each time, then fill with whatever is left.
  const menu = [...veg];
  for (const distinct of [true, false]) {
    for (const r of ranked) {
      if (menu.length >= wanted) break;
      if (menu.includes(r)) continue;
      if (distinct && r.course && menu.some((m) => m.course === r.course)) continue;
      menu.push(r);
    }
  }
  if (menu.length === 0) return null;
  const items = weekShopping(ctx, menu.map((r) => ({ r, servings: input.guests })));
  const actions: CardAction[] = menu.map((r) => ({ type: 'calendar.add', recipeId: r.id, date: input.date, slot: 'dinner', servings: input.guests }));
  if (items.length) actions.push({ type: 'shopping.add', items });
  const vegCount = menu.filter(isVegetarian).length;
  const lines: CardDraft['lines'] = [
    ...menu.map((r) => ({ text: r.title, detail: isVegetarian(r) ? 'vegetarian' : undefined })),
    ...menu.flatMap((r) => prepTasks(r).map((text) => ({ text, detail: 'the day before' }))),
    ...items.map((i) => ({ text: needText(i), detail: PERISHABLE.test(i.name) ? 'buy the day before' : 'buy now' })),
  ];
  if (input.budgetMinor != null) {
    const { minor, unpriced } = costOf(ctx, items);
    lines.push({
      text: `About ${rupees(minor)} of ${rupees(input.budgetMinor)}${minor > input.budgetMinor ? ': over budget' : ''}`,
      detail: unpriced ? `${unpriced} items have no known price` : undefined,
    });
  }
  if (input.serveAt != null) {
    const plan = scheduleMeal({
      serveAt: input.serveAt,
      burners: input.burners ?? 2,
      cookers: 1,
      dishes: menu.map((r) => ({ id: r.id, title: r.title, steps: r.steps.map(inferStep).filter((x) => !x.ahead) })),
    });
    const at = ((plan.startAt % 1440) + 1440) % 1440;
    lines.push({ text: `Start cooking at ${Math.floor(at / 60) % 12 || 12}:${String(at % 60).padStart(2, '0')} ${at < 720 ? 'AM' : 'PM'}`, detail: `${input.burners ?? 2} burners` });
  }
  const members = ctx.members ?? [];
  if (members.length) {
    menu.forEach((r, i) => {
      const member = members[i % members.length]!;
      actions.push({ type: 'task.create', title: `Cook ${r.title} for ${input.guests}`, kind: 'prep', date: input.date, assigneeId: member.id });
      lines.push({ text: `${r.title} → ${member.name}` });
    });
  }
  return {
    kind: 'host_helper',
    title: `Menu for ${input.guests} guests`,
    summary: `${menu.length} dishes (${vegCount} vegetarian), ${items.length} items to buy.`,
    lines,
    actions,
    dedupeKey: `host_helper:${input.date}:${input.guests}`,
  };
}

export function cooksNote(ctx: AutomationContext, input: { date?: string } = {}): CardDraft | null {
  const date = input.date ?? addDays(ctx.today, 1);
  const meals = ctx.meals.filter((m) => m.date === date);
  const parts: string[] = [];
  const lines: CardDraft['lines'] = [];
  for (const m of meals) {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    if (!r) continue;
    const scale = m.servings / (r.servings || m.servings);
    const ingredients = r.ingredients.map((i) => (i.quantity == null ? i.name : `${i.name} ${round(i.quantity * scale)}${i.unit ? ` ${i.unit}` : ''}`));
    parts.push([`${m.slot.toUpperCase()}: ${r.title} (for ${m.servings})`, `Ingredients: ${ingredients.join(', ')}`, ...r.steps.map((s, i) => `${i + 1}. ${s.text}`), ...prepTasks(r)].join('\n'));
    lines.push({ text: r.title, detail: `${m.slot}, for ${m.servings}` });
  }
  if (parts.length === 0) return null;
  return {
    kind: 'cooks_note',
    title: `Note for the cook: ${dayName(date)}`,
    summary: `${parts.length} dish${parts.length > 1 ? 'es' : ''} to send.`,
    lines,
    actions: [],
    message: [`${dayName(date)}, ${date}`, ...parts, 'Please reply with anything that is missing.'].join('\n\n'),
    dedupeKey: `cooks_note:${date}`,
  };
}

const FILLER = /\b(no|not|need|needs|missing|finished|over|khatam|buy|get|we|the|is|are|have|please|some|ok|okay|yes|thanks|thank you|done|sure)\b/gi;

/** "No tomatoes, need curd and onions" → the three items. */
export function parseCookReply(reply: string): ShoppingNeed[] {
  return reply
    .split(/[,;\n+&]|\band\b/i)
    .map((part) => part.replace(FILLER, ' ').replace(/[^\p{L}\p{M}\s]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter((name) => name.length > 1 && name.split(' ').length <= 3)
    .map((name) => ({ name, quantity: 1, unit: 'pc' }));
}

export function replyCard(ctx: AutomationContext, reply: string): CardDraft | null {
  const items = parseCookReply(reply);
  if (items.length === 0) return null;
  return {
    kind: 'cooks_note',
    title: 'Missing items from the cook',
    summary: list(items.map((i) => i.name)),
    lines: items.map((i) => ({ text: i.name, detail: 'to buy' })),
    actions: [{ type: 'shopping.add', items }],
    dedupeKey: `cooks_note:reply:${ctx.today}:${items.map((i) => i.name).join('|')}`,
  };
}

export function weeklyRecap(ctx: AutomationContext): CardDraft | null {
  const from = addDays(ctx.today, -7);
  const cooked = ctx.meals.filter((m) => m.cooked && m.date >= from && m.date <= ctx.today);
  const waste = ctx.waste.filter((w) => w.date >= from);
  if (cooked.length === 0 && waste.length === 0 && ctx.spendMinor === 0) return null;
  const top = [...waste].sort((a, b) => b.quantity - a.quantity)[0];
  const lines: CardDraft['lines'] = [
    ...cooked.flatMap((m) => ctx.recipes.filter((r) => r.id === m.recipeId).map((r) => ({ text: r.title, detail: 'cooked' }))),
    ...waste.map((w) => ({ text: w.name, detail: `${w.quantity} ${w.unit} wasted` })),
  ];
  if (ctx.spendMinor > 0) lines.push({ text: `₹${Math.round(ctx.spendMinor / 100)} on groceries` });
  const saved = savedBeforeExpiry(ctx);
  if (saved.minor > 0) lines.push({ text: `${rupees(saved.minor)} of ${list(saved.names)} used before expiry` });
  if (top) lines.push({ text: `Buy less ${top.name} next week` });
  return {
    kind: 'weekly_recap',
    title: 'Your week in the kitchen',
    summary: `${cooked.length} meals cooked, ${waste.length} items wasted.`,
    lines,
    actions: [],
    dedupeKey: `weekly_recap:${ctx.today}`,
  };
}
