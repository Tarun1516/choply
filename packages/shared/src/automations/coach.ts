// Money, nutrition, skill and memory. Numbers come only from what was actually
// cooked, paid and recorded, and gaps are said out loud.
import { convertToUnit } from '../utils/units';
import { safeRecipes } from './guardian';
import { matchesPantry, words } from './match';
import { costOf } from './planner';
import { addDays, dayName, list, rupees, upcomingMeals } from './stock';
import type { AutomationContext, AutoRecipe, CardAction, CardDraft, CookRecord } from './types';

const SWAPS: Array<[RegExp, string]> = [
  [/\bpaneer\b/i, 'Try tofu for some of the paneer: less fat, similar bite.'],
  [/\b(cream|malai)\b/i, 'Whisked curd in place of cream keeps the richness with less fat.'],
  [/\b(maida|refined flour)\b/i, 'Swap some maida for atta for more fibre.'],
  [/\b(deep[- ]?fry|for frying)\b/i, 'Shallow-fry or bake to use less oil.'],
];

/** Everything known about cooks: debriefs plus dishes marked cooked. */
function allCooks(ctx: AutomationContext): CookRecord[] {
  const logged = ctx.cooks ?? [];
  const marked = ctx.meals
    .filter((m) => m.cooked && !logged.some((c) => c.recipeId === m.recipeId && c.date === m.date))
    .map((m) => ({ recipeId: m.recipeId, date: m.date, servings: m.servings }));
  return [...logged, ...marked];
}

export function moneyAndNutrition(ctx: AutomationContext): CardDraft | null {
  const from = addDays(ctx.today, -7);
  const cooked = allCooks(ctx).filter((c) => c.date >= from);
  const month = ctx.spendMonthMinor ?? 0;
  const planned = upcomingMeals(ctx).map((m) => m.recipeId);
  const dishes = [...new Set([...cooked.map((c) => c.recipeId), ...planned])]
    .flatMap((id) => ctx.recipes.filter((r) => r.id === id));
  if (cooked.length === 0 && month === 0 && dishes.length === 0) return null;

  const lines: CardDraft['lines'] = [];
  if (month > 0) lines.push({ text: `${rupees(month)} on food this month` });
  for (const r of dishes.slice(0, 4)) {
    const { minor, unpriced } = costOf(ctx, r.ingredients.flatMap((i) => (i.quantity == null ? [] : [{ name: i.name, quantity: i.quantity, unit: i.unit ?? 'pc' }])));
    if (minor > 0) lines.push({ text: r.title, detail: `about ${rupees(minor / (r.servings || 1))} a serving${unpriced ? `, ${unpriced} items unpriced` : ''}` });
  }

  let protein = 0;
  let kcal = 0;
  let servings = 0;
  let known = 0;
  let total = 0;
  for (const c of cooked) {
    const r = ctx.recipes.find((x) => x.id === c.recipeId);
    if (!r) continue;
    const eaten = c.servings ?? r.servings ?? 1;
    const scale = eaten / (r.servings || eaten);
    servings += eaten;
    for (const line of r.ingredients) {
      total += 1;
      const facts = Object.entries(ctx.nutrition ?? {}).find(([name]) => matchesPantry(line.name, name))?.[1];
      const grams = line.quantity == null ? null
        : line.unit === 'g' || line.unit === 'ml' ? line.quantity : convertToUnit(line.quantity, line.unit ?? 'pc', 'g');
      if (!facts || grams == null) continue;
      known += 1;
      protein += (facts.protein * grams * scale) / 100;
      kcal += (facts.kcal * grams * scale) / 100;
    }
  }
  if (known > 0 && servings > 0) {
    lines.push({ text: `${Math.round(protein / servings)} g protein per serving, ${Math.round(kcal / servings)} kcal`, detail: `this week, counted from ${known} of ${total} ingredients` });
  }
  for (const [pattern, advice] of SWAPS) {
    const hit = dishes.find((r) => r.ingredients.some((i) => pattern.test(i.name)));
    if (hit) lines.push({ text: advice, detail: hit.title });
  }
  if (lines.length === 0) return null;
  return {
    kind: 'money_nutrition',
    title: 'Money and nutrition',
    summary: 'Estimates from what you cooked and paid. Not medical advice.',
    lines,
    actions: [],
    dedupeKey: `money_nutrition:${ctx.today}`,
  };
}

const SKILLS: Array<[string, RegExp]> = [
  ['Tempering (tadka)', /\b(tadka|temper|chhaunk|baghar)/i],
  ['Knife work', /\b(julienne|finely chop|dice|mince)/i],
  ['Kneading dough', /\b(knead|dough)/i],
  ['Fermenting', /\bferment/i],
  ['Deep frying', /\bdeep[- ]?fry/i],
  ['Baking', /\b(bake|oven)\b/i],
  ['Browning onions', /\b(caramelise|caramelize|brown the onion|golden brown)/i],
  ['Pressure cooking', /\b(pressure cook|whistle)/i],
];
const MISTAKE = /\b(burn(t|ed)?|raw|under ?cooked|over ?cooked|soggy|too (salty|spicy|sweet|thin|thick)|split|curdled|stuck|hard|chewy)\b/i;

const skillsIn = (r: AutoRecipe) => {
  const text = [r.title, ...r.steps.map((s) => s.text)].join(' ');
  return SKILLS.filter(([, re]) => re.test(text)).map(([name]) => name);
};

export function skillCoach(ctx: AutomationContext): CardDraft | null {
  const cooks = allCooks(ctx);
  const level = new Map<string, number>();
  for (const c of cooks) {
    const r = ctx.recipes.find((x) => x.id === c.recipeId);
    for (const skill of r ? skillsIn(r) : []) level.set(skill, (level.get(skill) ?? 0) + 1);
  }
  const done = new Set(cooks.map((c) => c.recipeId));
  // Just above the current level: exactly one skill that is new.
  const next = safeRecipes(ctx.recipes, ctx.dietary)
    .filter((r) => !done.has(r.id))
    .map((r) => ({ r, fresh: skillsIn(r).filter((s) => !level.has(s)) }))
    .find((x) => x.fresh.length === 1);
  const mistakes = cooks
    .filter((c) => c.note && MISTAKE.test(c.note))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 3)
    .map((c) => ({ text: `Last time: ${c.note}`, detail: ctx.recipes.find((r) => r.id === c.recipeId)?.title }));
  if (!next && mistakes.length === 0 && level.size === 0) return null;

  const busy = new Set(ctx.meals.filter((m) => m.slot === 'dinner').map((m) => m.date));
  const day = Array.from({ length: 7 }, (_, i) => addDays(ctx.today, i + 1)).find((d) => !busy.has(d));
  const actions: CardAction[] = next && day
    ? [{ type: 'calendar.add', recipeId: next.r.id, date: day, slot: 'dinner', servings: next.r.servings ?? 2 }]
    : [];
  return {
    kind: 'skill_coach',
    title: next ? `Next to learn: ${next.fresh[0]}` : 'Your cooking skills',
    summary: next ? `${next.r.title} teaches it.` : `${level.size} skills practised.`,
    lines: [
      ...mistakes,
      ...(next && day ? [{ text: next.r.title, detail: dayName(day) }] : []),
      ...[...level].map(([skill, times]) => ({ text: skill, detail: `cooked ${times} times` })),
    ],
    actions,
    dedupeKey: `skill_coach:${ctx.today}`,
  };
}

const VAGUE = new Set(['that', 'thing', 'with', 'last', 'something', 'dish', 'we', 'i', 'made', 'had', 'cooked', 'the', 'a', 'an', 'in', 'of', 'what', 'was', 'from', 'summer', 'winter', 'monsoon', 'week', 'month', 'year', 'remember', 'find']);
const SEASONS: Record<string, number[]> = { summer: [3, 4, 5, 6], monsoon: [7, 8, 9], winter: [11, 12, 1, 2] };

/** "That thing with raw mango last summer." */
export function recallCooks(ctx: AutomationContext, query: string): CardDraft | null {
  const wanted = words(query).filter((w) => !VAGUE.has(w));
  if (wanted.length === 0) return null;
  const months = Object.entries(SEASONS).find(([season]) => query.toLowerCase().includes(season))?.[1];
  const cooks = allCooks(ctx);
  const found = ctx.recipes
    .map((r) => {
      const have = new Set(words([r.title, r.cuisine ?? '', ...r.ingredients.map((i) => i.name)].join(' ')));
      const match = wanted.filter((w) => have.has(w)).length;
      const times = cooks.filter((c) => c.recipeId === r.id).sort((a, b) => b.date.localeCompare(a.date));
      const inSeason = !!months && times.some((c) => months.includes(Number(c.date.slice(5, 7))));
      return { r, last: times[0], score: match === 0 ? 0 : match * 2 + (inSeason ? 1 : 0) + (times.length ? 0.5 : 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
  if (found.length === 0) return null;
  return {
    kind: 'recall',
    title: `Found: ${list(found.slice(0, 2).map((f) => f.r.title))}`,
    summary: `For “${query.trim()}”.`,
    lines: found.map((f) => ({ text: f.r.title, detail: f.last ? `last cooked ${f.last.date}` : 'saved, not cooked yet' })),
    actions: [],
    dedupeKey: `recall:${ctx.today}:${wanted.join(' ')}`,
  };
}
