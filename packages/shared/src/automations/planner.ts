// Planning a week inside real limits, reworking it when life happens, and
// drafting the shopping it needs.
import { convertToUnit } from '../utils/units';
import { assess, safeRecipes } from './guardian';
import { coverage, matchesPantry, words } from './match';
import {
  addDays, combinedNeeds, dayName, expiringWithin, needText, notInCart, rupees, runoutForecast,
  upcomingMeals, weekShopping,
} from './stock';
import type { AutomationContext, AutoRecipe, CardAction, CardDraft, DietRule, ShoppingNeed } from './types';

export interface Constraints {
  diets?: string[];
  maxMinutes?: number;
  weekdaysOnly?: boolean;
  budgetMinor?: number;
  highProtein?: boolean;
  /** An ingredient the cook wants used up. */
  use?: string;
  days?: number;
  guests?: number;
  date?: string;
  serveAt?: number;
  burners?: number;
}

const PROTEIN = /\b(paneer|dal|chana|chickpeas?|rajma|egg|anda|chicken|fish|mutton|soya?|tofu|curd|sprouts?|lentils?|peanut)\b/i;

export const planRules = (ctx: AutomationContext, diets: string[] = []): DietRule[] =>
  diets.length ? [...ctx.dietary, { member: 'this plan', allergens: [], conditions: diets }] : ctx.dietary;

/** What buying these would cost at the last prices paid. */
export function costOf(ctx: AutomationContext, items: ShoppingNeed[]): { minor: number; unpriced: number } {
  let minor = 0;
  let unpriced = 0;
  for (const item of items) {
    const price = Object.entries(ctx.prices ?? {}).find(([name]) => matchesPantry(item.name, name))?.[1];
    const quantity = !price ? null : item.unit === price.unit ? item.quantity : convertToUnit(item.quantity, item.unit, price.unit);
    if (!price || quantity == null) unpriced += 1;
    else minor += Math.round(quantity * price.minorPerUnit);
  }
  return { minor, unpriced };
}

const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

export function planWeek(ctx: AutomationContext, want: Constraints = {}): CardDraft | null {
  const days = Array.from({ length: want.days ?? 7 }, (_, i) => addDays(ctx.today, i + 1));
  const taken = new Set(ctx.meals.filter((m) => m.slot === 'dinner').map((m) => m.date));
  const rules = planRules(ctx, want.diets);
  const expiring = expiringWithin(ctx.pantry, ctx.today, 7);
  const recent = addDays(ctx.today, -5);
  const household = Math.max(2, new Set(ctx.dietary.map((d) => d.member)).size);

  const used = new Set<string>();
  const unused = new Set(expiring.map((p) => p.name));
  let asked = want.use;
  let spent = 0;
  let unpriced = 0;
  let previous = '';
  const dishes: Array<{ date: string; r: AutoRecipe; servings: number }> = [];
  const lines: CardDraft['lines'] = [];

  for (const date of days) {
    if (taken.has(date)) continue;
    const limited = want.maxMinutes != null && !(want.weekdaysOnly && isWeekend(date));
    const uses = (r: AutoRecipe, name: string) => r.ingredients.some((i) => matchesPantry(i.name, name) || matchesPantry(name, i.name));
    const candidates = safeRecipes(ctx.recipes, rules)
      .filter((r) => !used.has(r.id) && !(limited && r.minutes != null && r.minutes > want.maxMinutes!))
      .map((r) => {
        const cost = costOf(ctx, coverage(r, ctx.pantry, ctx.today).missing);
        const main = words(r.ingredients[0]?.name ?? r.title).join(' ');
        const score =
          (asked && uses(r, asked) ? 100 : 0)
          + 10 * [...unused].filter((name) => uses(r, name)).length
          + 5 * coverage(r, ctx.pantry, ctx.today).ratio
          + (want.highProtein && r.ingredients.some((i) => PROTEIN.test(i.name)) ? 8 : 0)
          - (r.lastCookedAt && r.lastCookedAt.slice(0, 10) >= recent ? 5 : 0)
          // The same main ingredient two nights running is dull.
          - (main === previous ? 20 : 0);
        return { r, cost, main, score };
      })
      .filter((x) => want.budgetMinor == null || spent + x.cost.minor <= want.budgetMinor)
      .sort((a, b) => b.score - a.score || (a.r.lastCookedAt ?? '').localeCompare(b.r.lastCookedAt ?? '') || a.r.title.localeCompare(b.r.title));
    const pick = candidates[0];
    if (!pick) continue;

    used.add(pick.r.id);
    spent += pick.cost.minor;
    unpriced += pick.cost.unpriced;
    previous = pick.main;
    for (const name of [...unused]) if (uses(pick.r, name)) unused.delete(name);
    if (asked && uses(pick.r, asked)) asked = undefined;

    const servings = pick.r.servings ?? household;
    dishes.push({ date, r: pick.r, servings });
    lines.push({ text: pick.r.title, detail: limited && pick.r.minutes == null ? `${dayName(date)}, time unknown` : dayName(date) });
    if (servings >= household * 2) lines.push({ text: `Leftover ${pick.r.title}`, detail: `${dayName(addDays(date, 1))} lunch` });
  }
  if (dishes.length === 0) return null;

  const items = notInCart(ctx, weekShopping(ctx, dishes));
  const actions: CardAction[] = dishes.map((d) => ({ type: 'calendar.add', recipeId: d.r.id, date: d.date, slot: 'dinner', servings: d.servings }));
  if (items.length) actions.push({ type: 'shopping.add', items });
  if (asked) lines.push({ text: `No saved recipe fits your limits and uses ${asked}` });
  const money = want.budgetMinor == null ? '' : ` About ${rupees(spent)} of ${rupees(want.budgetMinor)}${unpriced ? `, ${unpriced} items have no known price` : ''}.`;
  return {
    kind: 'week_planner',
    title: 'Your week of dinners',
    summary: `${dishes.length} dinners, ${items.length} items to buy.${money}`,
    lines,
    actions,
    dedupeKey: `week_planner:${days[0]}:${JSON.stringify(want)}`,
  };
}

/**
 * Rework what is already planned: skipped dinners move forward, food about to
 * expire is pulled earlier, and the shopping list catches up.
 */
export function replan(ctx: AutomationContext): CardDraft | null {
  const last = addDays(ctx.today, 7);
  const single = ctx.meals.filter((m) => !m.cooked && !m.recurrenceRule);
  const upcoming = single.filter((m) => m.date >= ctx.today && m.date <= last);
  const missed = single.filter((m) => m.date < ctx.today && m.date >= addDays(ctx.today, -2) && m.slot === 'dinner');

  const busy = new Set(ctx.meals.filter((m) => m.date >= ctx.today).map((m) => `${m.date}|${m.slot}`));
  const freeDay = (slot: string, until: string) => {
    for (let day = ctx.today; day <= until; day = addDays(day, 1)) if (!busy.has(`${day}|${slot}`)) return day;
    return null;
  };
  const moves: Array<Extract<CardAction, { type: 'calendar.move' }>> = [];
  const why: CardDraft['lines'] = [];
  const move = (m: (typeof single)[number], to: string, reason: string) => {
    const title = ctx.recipes.find((r) => r.id === m.recipeId)?.title ?? 'A meal';
    busy.add(`${to}|${m.slot}`);
    moves.push({ type: 'calendar.move', entryId: m.id, title, from: m.date, to });
    why.push({ text: `${title} → ${dayName(to)}`, detail: reason });
  };

  for (const m of [...upcoming].sort((a, b) => a.date.localeCompare(b.date))) {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    if (!r) continue;
    const spoiling = expiringWithin(ctx.pantry, ctx.today, 7)
      .find((p) => p.expiryDate! < m.date && r.ingredients.some((i) => matchesPantry(i.name, p.name)));
    if (!spoiling) continue;
    const to = freeDay(m.slot, spoiling.expiryDate!);
    if (to) move(m, to, `${spoiling.name} expires ${spoiling.expiryDate}`);
  }
  for (const m of missed) {
    const to = freeDay(m.slot, last);
    if (to) move(m, to, `not cooked on ${dayName(m.date)}`);
  }

  const dishes = [...upcoming, ...missed.filter((m) => moves.some((x) => x.entryId === m.id))].flatMap((m) => {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    return r ? [{ r, servings: m.servings }] : [];
  });
  const items = notInCart(ctx, weekShopping(ctx, dishes));
  if (moves.length === 0 && items.length === 0) return null;
  const actions: CardAction[] = [...moves];
  if (items.length) actions.push({ type: 'shopping.add', items });
  const unsafe = upcoming.flatMap((m) => {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    return r ? assess(r, ctx.dietary).blocked.map((h) => ({ text: `${r.title} is not safe for ${h.member}`, detail: h.ingredient })) : [];
  });
  return {
    kind: 'replanner',
    title: 'Your plan needs a change',
    summary: `${moves.length} meals moved, ${items.length} items to buy.`,
    lines: [...why, ...items.map((i) => ({ text: needText(i), detail: 'to buy' })), ...unsafe],
    actions,
    dedupeKey: `replanner:${ctx.today}:${moves.map((m) => `${m.entryId}>${m.to}`).join(',')}:${items.map((i) => i.name).join(',')}`,
  };
}

/** A cart draft for the plan and the staples running out. Never places an order. */
export function shoppingAgent(ctx: AutomationContext): CardDraft | null {
  const dishes = upcomingMeals(ctx).flatMap((m) => {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    return r ? [{ r, servings: m.servings }] : [];
  });
  const needed = combinedNeeds(dishes);
  const short = weekShopping(ctx, dishes);
  const items = notInCart(ctx, short);
  const runouts = runoutForecast(ctx);
  for (const out of notInCart(ctx, runouts.map((r) => ({ name: r.name, quantity: Math.ceil(r.perDay * 14), unit: r.unit })))) {
    if (!items.some((i) => matchesPantry(i.name, out.name))) items.push(out);
  }
  if (items.length === 0) return null;
  const covered = needed.filter((n) => !short.some((s) => s.name === n.name));
  const { minor, unpriced } = costOf(ctx, items);
  return {
    kind: 'shopping_agent',
    title: 'Your shopping draft',
    summary: `${items.length} items${minor ? `, about ${rupees(minor)}${unpriced ? ` plus ${unpriced} unpriced` : ''}` : ''}. Nothing is ordered.`,
    lines: [
      ...items.map((i) => {
        const out = runouts.find((r) => matchesPantry(i.name, r.name));
        return { text: needText(i), detail: out ? `runs out in about ${out.daysLeft} days` : 'to buy' };
      }),
      ...covered.map((n) => ({ text: n.name, detail: 'already at home' })),
      ...short.filter((s) => !items.includes(s)).map((s) => ({ text: s.name, detail: 'already on your list' })),
    ],
    actions: [{ type: 'shopping.add', items }],
    dedupeKey: `shopping_agent:${ctx.today}:${items.map((i) => i.name).join(',')}`,
  };
}
