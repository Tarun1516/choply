// A shared kitchen's daily brief: prep by station, what to reorder, what to use
// first, where food is wasted and what was left undone.
import { usable } from './match';
import { addDays, expiringWithin, needText, runoutForecast } from './stock';
import type { AutomationContext, CardAction, CardDraft, ShoppingNeed } from './types';

export function kitchenOps(ctx: AutomationContext): CardDraft | null {
  const actions: CardAction[] = [];
  const lines: CardDraft['lines'] = [];
  const members = ctx.members ?? [];

  let station = 0;
  for (const m of ctx.meals.filter((x) => x.date === ctx.today && !x.cooked)) {
    const r = ctx.recipes.find((x) => x.id === m.recipeId);
    if (!r) continue;
    const who = members.length ? members[station++ % members.length]! : null;
    const title = `Prep ${r.title} for ${m.servings} (${m.slot})`;
    actions.push({ type: 'task.create', title, kind: 'prep', date: ctx.today, ...(who ? { assigneeId: who.id } : {}) });
    lines.push({ text: title, detail: who?.name });
  }

  // Below the par level, or about to run out at the rate it is being used.
  const order = new Map<string, ShoppingNeed>();
  for (const p of ctx.pantry) {
    if (p.lowThreshold != null && p.quantity <= p.lowThreshold) {
      order.set(p.name, { name: p.name, quantity: Math.max(p.lowThreshold, p.lowThreshold * 2 - p.quantity), unit: p.unit });
    }
  }
  for (const r of runoutForecast(ctx).filter((x) => x.daysLeft <= 3)) {
    if (!order.has(r.name)) order.set(r.name, { name: r.name, quantity: Math.ceil(r.perDay * 7), unit: r.unit });
  }
  if (order.size) {
    const items = [...order.values()];
    actions.push({ type: 'order.draft', items });
    lines.push(...items.map((i) => ({ text: needText(i), detail: 'purchase order' })));
  }

  for (const p of expiringWithin(ctx.pantry.filter((x) => usable(x, ctx.today)), ctx.today, 3)) {
    lines.push({ text: `Use first: ${p.name}`, detail: `expires ${p.expiryDate}` });
  }

  const from = addDays(ctx.today, -30);
  const wasted = new Map<string, { total: number; weekend: number }>();
  for (const w of ctx.waste.filter((x) => x.date >= from)) {
    const entry = wasted.get(w.name) ?? { total: 0, weekend: 0 };
    entry.total += w.quantity;
    if ([0, 6].includes(new Date(`${w.date}T00:00:00Z`).getUTCDay())) entry.weekend += w.quantity;
    wasted.set(w.name, entry);
  }
  for (const [name, w] of wasted) {
    const used = (ctx.consumption ?? []).filter((c) => c.name === name).reduce((sum, c) => sum + c.quantity, 0);
    const share = Math.round((w.total / (w.total + used)) * 100);
    lines.push({ text: `${share}% of ${name} was wasted this month`, detail: w.weekend * 2 >= w.total ? 'mostly on weekends' : undefined });
  }

  for (const t of (ctx.tasks ?? []).filter((x) => x.date < ctx.today && x.status !== 'done' && x.status !== 'cancelled')) {
    lines.push({ text: `Still open: ${t.title}`, detail: 'handover' });
  }

  if (lines.length === 0) return null;
  return {
    kind: 'kitchen_shift',
    title: 'Today’s kitchen list',
    summary: `${actions.filter((a) => a.type === 'task.create').length} prep tasks, ${order.size} items to order.`,
    lines,
    actions,
    dedupeKey: `kitchen_shift:${ctx.today}`,
  };
}
