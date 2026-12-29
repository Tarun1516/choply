// What is really in the kitchen: dates, reservations for planned meals, shopping
// needs and money saved. Everything else builds on these.
import { convertToUnit } from '../utils/units';
import { coverage, matchesPantry, round, usable, words } from './match';
import type { AutomationContext, AutoRecipe, CalendarMeal, PantryStock, ShoppingNeed } from './types';

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
export const needText = (n: ShoppingNeed) => `${n.name} (${n.quantity} ${n.unit})`;
export const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
export const rupees = (minor: number) => `₹${Math.round(minor / 100)}`;

export function expiringWithin(pantry: PantryStock[], today: string, days: number): PantryStock[] {
  const last = addDays(today, days);
  return pantry
    .filter((p) => usable(p, today) && p.expiryDate != null && p.expiryDate <= last)
    .sort((a, b) => a.expiryDate!.localeCompare(b.expiryDate!));
}

/** Meals still to be cooked, soonest first. */
export function upcomingMeals(ctx: AutomationContext, days = 7): CalendarMeal[] {
  const last = addDays(ctx.today, days);
  return ctx.meals.filter((m) => !m.cooked && m.date >= ctx.today && m.date <= last).sort((a, b) => a.date.localeCompare(b.date));
}

/** The pantry minus what planned meals will take. */
export function reservedPantry(ctx: AutomationContext, days = 7): PantryStock[] {
  const left = ctx.pantry.map((p) => ({ ...p }));
  for (const m of upcomingMeals(ctx, days)) {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    if (!r) continue;
    const scale = m.servings / (r.servings || m.servings);
    for (const line of r.ingredients) {
      if (line.quantity == null) continue;
      const item = left.find((p) => p.quantity > 0 && matchesPantry(line.name, p.name));
      if (!item) continue;
      const unit = line.unit ?? 'pc';
      const used = unit === item.unit ? line.quantity * scale : convertToUnit(line.quantity * scale, unit, item.unit);
      if (used != null) item.quantity = Math.max(0, round(item.quantity - used));
    }
  }
  return left;
}

/** Everything several dishes need together, one line per ingredient. */
export function combinedNeeds(dishes: Array<{ r: AutoRecipe; servings: number }>): ShoppingNeed[] {
  const total = new Map<string, ShoppingNeed>();
  for (const { r, servings } of dishes) {
    const scale = servings / (r.servings || servings);
    for (const line of r.ingredients) {
      if (line.optional) continue;
      const unit = line.unit ?? 'pc';
      const key = `${words(line.name).join(' ')}|${unit}`;
      const prev = total.get(key);
      const quantity = round((line.quantity ?? 1) * scale);
      if (prev) prev.quantity = round(prev.quantity + quantity);
      else total.set(key, { name: line.name, quantity, unit });
    }
  }
  return [...total.values()];
}

/** Subtract the pantry once from the combined needs. */
export function weekShopping(ctx: AutomationContext, dishes: Array<{ r: AutoRecipe; servings: number }>): ShoppingNeed[] {
  const combined: AutoRecipe = { id: 'combined', title: '', servings: 1, createdAt: ctx.today, steps: [], ingredients: combinedNeeds(dishes) };
  return coverage(combined, ctx.pantry, ctx.today).missing;
}

export function notInCart(ctx: AutomationContext, items: ShoppingNeed[]): ShoppingNeed[] {
  return items.filter((i) => !ctx.cart?.some((name) => matchesPantry(i.name, name) || matchesPantry(name, i.name)));
}

/** Rupees' worth of food cooked in its last three days. */
export function savedBeforeExpiry(ctx: AutomationContext): { minor: number; names: string[] } {
  let minor = 0;
  const names = new Set<string>();
  const from = addDays(ctx.today, -7);
  for (const c of ctx.consumption ?? []) {
    if (c.date < from || !c.expiryDate || !c.priceMinor) continue;
    if (c.date > c.expiryDate || addDays(c.date, 3) < c.expiryDate) continue;
    minor += Math.round((c.priceMinor * c.quantity) / (c.quantity + c.remaining));
    names.add(c.name);
  }
  return { minor, names: [...names] };
}

export interface Runout { name: string; unit: string; perDay: number; daysLeft: number }

/** Staples that will be gone within a week at the rate they have been used. */
export function runoutForecast(ctx: AutomationContext): Runout[] {
  const used = new Map<string, { name: string; unit: string; total: number; count: number; first: string }>();
  for (const c of ctx.consumption ?? []) {
    const key = `${words(c.name).join(' ')}|${c.unit}`;
    const prev = used.get(key);
    if (!prev) used.set(key, { name: c.name, unit: c.unit, total: c.quantity, count: 1, first: c.date });
    else {
      prev.total += c.quantity;
      prev.count += 1;
      if (c.date < prev.first) prev.first = c.date;
    }
  }
  const out: Runout[] = [];
  for (const u of used.values()) {
    // Once is not a habit.
    if (u.count < 2) continue;
    const span = Math.max(7, Math.round((Date.parse(ctx.today) - Date.parse(u.first)) / 86_400_000));
    const perDay = u.total / span;
    const have = ctx.pantry.filter((p) => p.unit === u.unit && matchesPantry(u.name, p.name)).reduce((sum, p) => sum + p.quantity, 0);
    const daysLeft = Math.floor(have / perDay);
    if (daysLeft <= 7) out.push({ name: u.name, unit: u.unit, perDay: round(perDay), daysLeft });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}
