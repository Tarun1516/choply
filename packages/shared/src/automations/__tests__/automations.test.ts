import { describe, expect, it } from 'vitest';
import {
  allergyHits, coverage, matchesPantry, suggestFromPantry,
  cookFromPantry, useItFirst, weekPlanner, pantryKeeper, prepWatch, recipeInbox,
  hostHelper, cooksNote, parseCookReply, weeklyRecap, kitchenOps,
  isDue, parseRoutineRequest, ROUTINES, expandMeals, requiredPermissions,
  scheduleMeal, inferStep, createWhistleDetector, whistleMessage,
  type AutomationContext, type AutoRecipe, type PantryStock,
} from '..';

const TODAY = '2026-12-26';
const line = (name: string, quantity: number | null = 1, unit: string | null = 'pc') => ({ name, quantity, unit });
const recipe = (id: string, title: string, names: string[], extra: Partial<AutoRecipe> = {}): AutoRecipe => ({
  id, title, servings: 2, createdAt: '2026-11-01T00:00:00Z', ingredients: names.map((n) => line(n)), steps: [], ...extra,
});
const stock = (name: string, quantity = 5, extra: Partial<PantryStock> = {}): PantryStock => ({
  id: `p-${name}`, name, quantity, unit: 'pc', expiryDate: null, lowThreshold: null, ...extra,
});
const ctx = (over: Partial<AutomationContext> = {}): AutomationContext => ({
  today: TODAY, recipes: [], pantry: [], meals: [], dietary: [], collections: [], waste: [], spendMinor: 0, ...over,
});

const omelette = recipe('r1', 'Omelette', ['egg', 'onion', 'salt']);
const curry = recipe('r2', 'Tomato Curry', ['tomatoes', 'onion', 'chilli']);
const peanutRice = recipe('r3', 'Peanut Rice', ['rice', 'groundnuts']);

describe('matching', () => {
  it('matches plurals and a more specific pantry name', () => {
    expect(matchesPantry('tomatoes', 'Tomato')).toBe(true);
    expect(matchesPantry('rice', 'basmati rice')).toBe(true);
    expect(matchesPantry('onion, finely chopped', 'onion')).toBe(true);
  });
  it('does not let a generic item stand in for a specific one', () => {
    expect(matchesPantry('coconut milk', 'milk')).toBe(false);
  });
  it('ignores expired food', () => {
    const c = coverage(omelette, [stock('egg'), stock('onion', 2, { expiryDate: '2026-12-01' })], TODAY);
    expect(c.missing.map((m) => m.name)).toEqual(['onion']);
  });
  it('reports the shortfall when there is not enough', () => {
    const r = recipe('r', 'Rice', []);
    r.ingredients = [line('rice', 500, 'g')];
    const c = coverage(r, [stock('rice', 0.2, { unit: 'kg' })], TODAY);
    expect(c.missing).toEqual([{ name: 'rice', quantity: 300, unit: 'g' }]);
  });
  it('finds allergens by family and by local name', () => {
    expect(allergyHits(peanutRice, [{ member: 'A', allergens: ['peanut'] }])).toHaveLength(1);
    expect(allergyHits(recipe('x', 'Paneer', ['paneer']), [{ member: 'A', allergens: ['dairy'] }])).toHaveLength(1);
    expect(allergyHits(recipe('x', 'Bharta', ['eggplant']), [{ member: 'A', allergens: ['egg'] }])).toEqual([]);
  });
});

describe('cook from pantry', () => {
  it('ranks dishes by how little is missing and never offers an allergen', () => {
    const out = suggestFromPantry(ctx({
      recipes: [curry, omelette, peanutRice],
      pantry: [stock('egg'), stock('onion'), stock('rice'), stock('groundnut')],
      dietary: [{ member: 'A', allergens: ['peanut'] }],
    }));
    expect(out.map((s) => s.recipeId)).toEqual(['r1']);
    expect(out[0]!.missing).toEqual([]);
  });
  it('turns a chosen dish into calendar and shopping actions', () => {
    const card = cookFromPantry(ctx({ recipes: [curry], pantry: [stock('onion'), stock('tomato')] }), { recipeId: 'r2' })!;
    expect(card.actions.map((a) => a.type)).toEqual(['calendar.add', 'shopping.add']);
  });
  it('says nothing when there is nothing to suggest', () => {
    expect(suggestFromPantry(ctx())).toEqual([]);
    expect(cookFromPantry(ctx(), { recipeId: 'nope' })).toBeNull();
  });
});

describe('use it first', () => {
  it('is quiet when nothing is expiring and dinner is already planned', () => {
    const planned = [{ id: 'm', recipeId: 'r1', date: TODAY, slot: 'dinner', servings: 2, cooked: false }];
    expect(useItFirst(ctx({ recipes: [omelette], pantry: [stock('egg')], meals: planned }))).toBeNull();
  });
  it('offers dinner when tonight is empty', () => {
    expect(useItFirst(ctx({ recipes: [omelette], pantry: [stock('egg'), stock('onion')] }))!.title).toBe('Dinner tonight?');
  });
  it('offers a dish that uses the expiring item', () => {
    const card = useItFirst(ctx({ recipes: [curry, omelette], pantry: [stock('egg', 4, { expiryDate: '2026-12-28' }), stock('onion')] }))!;
    expect(card.summary).toContain('egg');
    expect(card.actions[0]).toMatchObject({ type: 'calendar.add', recipeId: 'r1', date: TODAY });
  });
});

describe('week planner', () => {
  it('fills free dinners without repeating and buys each shortage once', () => {
    const card = weekPlanner(ctx({
      recipes: [omelette, curry],
      pantry: [stock('onion', 1)],
      meals: [{ id: 'm', recipeId: 'r1', date: '2026-12-27', slot: 'dinner', servings: 2, cooked: false }],
    }))!;
    const added = card.actions.filter((a) => a.type === 'calendar.add');
    expect(added.map((a) => (a as { recipeId: string }).recipeId).sort()).toEqual(['r1', 'r2']);
    expect(added.every((a) => (a as { date: string }).date !== '2026-12-27')).toBe(true);
    const shop = card.actions.find((a) => a.type === 'shopping.add') as { items: { name: string; quantity: number }[] };
    expect(shop.items.find((i) => i.name === 'onion')!.quantity).toBe(1);
  });
});

describe('pantry keeper', () => {
  it('deducts what was cooked and restocks what ran out', () => {
    const card = pantryKeeper(ctx({ recipes: [omelette], pantry: [stock('egg', 1), stock('onion', 5)] }), { recipeId: 'r1' })!;
    expect(card.actions).toContainEqual({ type: 'pantry.set', pantryItemId: 'p-egg', name: 'egg', quantity: 0, from: 1, unit: 'pc' });
    const shop = card.actions.find((a) => a.type === 'shopping.add') as { items: { name: string }[] };
    expect(shop.items.map((i) => i.name)).toEqual(['egg']);
  });
  it('never deducts on its own: "I cooked it" already did', () => {
    const card = pantryKeeper(ctx({
      recipes: [omelette], pantry: [stock('egg', 1, { lowThreshold: 2 })],
      meals: [{ id: 'm', recipeId: 'r1', date: TODAY, slot: 'dinner', servings: 2, cooked: true }],
    }))!;
    expect(card.actions.map((a) => a.type)).toEqual(['shopping.add']);
  });
});

describe('prep watch', () => {
  it('reminds tonight about tomorrow soaking', () => {
    const rajma = recipe('r4', 'Rajma', ['rajma', 'onion']);
    const card = prepWatch(ctx({ recipes: [rajma], meals: [{ id: 'm', recipeId: 'r4', date: '2026-12-27', slot: 'lunch', servings: 4, cooked: false }] }))!;
    expect(card.lines[0]!.text).toMatch(/Soak/);
  });
  it('is quiet with nothing to prepare', () => {
    expect(prepWatch(ctx({ recipes: [omelette], meals: [{ id: 'm', recipeId: 'r1', date: '2026-12-27', slot: 'dinner', servings: 2, cooked: false }] }))).toBeNull();
  });
});

describe('recipe inbox', () => {
  const fresh = recipe('n1', 'Paneer Tikka', ['paneer', 'curd'], { createdAt: '2026-12-26T01:00:00Z', cuisine: 'Punjabi' });
  it('lists missing items and suggests a folder', () => {
    const card = recipeInbox(ctx({ recipes: [fresh], collections: [{ id: 'c1', name: 'Punjabi', recipeIds: [] }] }))!;
    expect(card.actions.map((a) => a.type)).toEqual(['shopping.add', 'folder.add']);
  });
  it('warns and buys nothing for an allergen', () => {
    const card = recipeInbox(ctx({ recipes: [fresh], dietary: [{ member: 'Ravi', allergens: ['dairy'] }] }))!;
    expect(card.summary).toContain('Ravi');
    expect(card.actions.some((a) => a.type === 'shopping.add')).toBe(false);
  });
});

describe('host, cook note, recap, shift', () => {
  const chicken = recipe('r5', 'Chicken Fry', ['chicken']);
  it('includes vegetarian dishes and scales to the guests', () => {
    const card = hostHelper(ctx({ recipes: [chicken, curry, omelette] }), { date: '2026-12-31', guests: 6, vegetarians: 3, dishes: 2 })!;
    const added = card.actions.filter((a) => a.type === 'calendar.add') as { recipeId: string; servings: number }[];
    expect(added.map((a) => a.recipeId)).toContain('r2');
    expect(added.every((a) => a.servings === 6)).toBe(true);
  });
  it('writes a note for tomorrow', () => {
    const card = cooksNote(ctx({ recipes: [curry], meals: [{ id: 'm', recipeId: 'r2', date: '2026-12-27', slot: 'dinner', servings: 3, cooked: false }] }))!;
    expect(card.message).toContain('Tomato Curry');
    expect(card.message).toContain('3');
  });
  it('reads missing items out of a reply', () => {
    expect(parseCookReply('No tomatoes, need curd and onions').map((i) => i.name)).toEqual(['tomatoes', 'curd', 'onions']);
    expect(parseCookReply('ok')).toEqual([]);
  });
  it('recaps the week', () => {
    const card = weeklyRecap(ctx({
      meals: [{ id: 'm', recipeId: 'r2', date: '2026-12-24', slot: 'dinner', servings: 2, cooked: true }],
      waste: [{ name: 'spinach', quantity: 1, unit: 'bunch', date: '2026-12-23' }], spendMinor: 45000,
    }))!;
    expect(card.lines.map((l) => l.text).join(' ')).toContain('spinach');
  });
  it('turns today into team tasks', () => {
    const card = kitchenOps(ctx({ recipes: [curry], meals: [{ id: 'm', recipeId: 'r2', date: TODAY, slot: 'lunch', servings: 40, cooked: false }] }))!;
    expect(card.actions[0]).toMatchObject({ type: 'task.create' });
  });
});

describe('routines', () => {
  it('runs once at the chosen local hour', () => {
    const r = { kind: 'week_planner' as const, enabled: true, weekday: 6, hour: 18, utcOffsetMinutes: 330, lastRunDate: null };
    const sat1830ist = new Date('2026-12-26T13:00:00Z');
    expect(isDue(r, sat1830ist)).toBe(true);
    expect(isDue({ ...r, lastRunDate: TODAY }, sat1830ist)).toBe(false);
    expect(isDue({ ...r, enabled: false }, sat1830ist)).toBe(false);
  });
  it('understands a typed request', () => {
    expect(parseRoutineRequest('plan my week every sunday at 6pm')).toEqual({ kind: 'week_planner', weekday: 0, hour: 18 });
    expect(parseRoutineRequest('remind me to soak things every night')).toMatchObject({ kind: 'prep_watch', hour: 20 });
    expect(parseRoutineRequest('tell me what is expiring every morning at 8')).toMatchObject({ kind: 'use_it_first', hour: 8 });
    expect(parseRoutineRequest('book a flight')).toBeNull();
  });
  it('lists only routines that can run alone', () => {
    expect(ROUTINES.map((r) => r.kind)).not.toContain('host_helper');
  });
});

describe('repeating meals', () => {
  it('shows a weekly meal on the day it falls', () => {
    const out = expandMeals(ctx({ meals: [{ id: 'm', recipeId: 'r', date: '2026-12-13', slot: 'dinner', servings: 2, cooked: true, recurrenceRule: 'FREQ=WEEKLY;BYDAY=SU' }] }));
    expect(out.meals.map((m) => m.date)).toEqual(['2026-12-20', '2026-12-27', '2027-01-03']);
  });
});

describe('workspace permissions', () => {
  it('asks only for what the card changes', () => {
    expect(requiredPermissions([
      { type: 'calendar.add', recipeId: 'r', date: TODAY, slot: 'dinner', servings: 2 },
      { type: 'calendar.add', recipeId: 'r', date: TODAY, slot: 'lunch', servings: 2 },
      { type: 'shopping.add', items: [] },
    ])).toEqual(['calendar.write']);
  });
});

describe('dinner at 8', () => {
  const dish = (id: string, resource: 'burner' | 'cooker' | 'hands', minutes: number) => ({ id, title: id, steps: [{ text: id, minutes, resource }] });
  it('ends every dish by serving time without sharing a burner', () => {
    const plan = scheduleMeal({ serveAt: 1200, burners: 1, cookers: 1, dishes: [dish('a', 'burner', 20), dish('b', 'burner', 15)] });
    const [x, y] = [...plan.events].sort((p, q) => p.start - q.start);
    expect(x!.end).toBeLessThanOrEqual(y!.start);
    expect(y!.end).toBe(1200);
    expect(plan.startAt).toBe(1165);
  });
  it('runs dishes together when there are two burners', () => {
    const plan = scheduleMeal({ serveAt: 1200, burners: 2, cookers: 1, dishes: [dish('a', 'burner', 20), dish('b', 'burner', 15)] });
    expect(plan.startAt).toBe(1180);
  });
  it('a cooker step holds a burner too', () => {
    const plan = scheduleMeal({ serveAt: 1200, burners: 1, cookers: 1, dishes: [dish('a', 'cooker', 20), dish('b', 'burner', 10)] });
    expect(plan.startAt).toBe(1170);
  });
  it('keeps step order inside a dish', () => {
    const plan = scheduleMeal({ serveAt: 600, burners: 2, cookers: 1, dishes: [{ id: 'd', title: 'd', steps: [{ text: 'chop', minutes: 5, resource: 'hands' }, { text: 'fry', minutes: 10, resource: 'burner' }] }] });
    expect(plan.events.map((e) => [e.text, e.start])).toEqual([['chop', 585], ['fry', 590]]);
  });
  it('reads time and equipment from a step', () => {
    expect(inferStep({ text: 'Pressure cook for 3 whistles', timerSeconds: null })).toMatchObject({ resource: 'cooker' });
    expect(inferStep({ text: 'Simmer for 15 minutes', timerSeconds: null })).toEqual({ text: 'Simmer for 15 minutes', resource: 'burner', minutes: 15, ahead: false });
    expect(inferStep({ text: 'Soak the rajma for 8 hours', timerSeconds: null }).ahead).toBe(true);
  });
});

describe('whistle detector', () => {
  const RATE = 16000;
  const tone = (hz: number, seconds: number, amp = 12000) =>
    Int16Array.from({ length: Math.round(RATE * seconds) }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * hz * i) / RATE)));
  const quiet = (seconds: number) => tone(100, seconds, 60);
  const count = (...parts: Int16Array[]) => {
    const d = createWhistleDetector();
    let n = 0;
    for (const p of parts) for (let i = 0; i < p.length; i += 320) n += d.push(p.subarray(i, i + 320));
    return n;
  };
  it('counts separate whistles', () => {
    expect(count(quiet(2), tone(3200, 2), quiet(3), tone(3200, 2), quiet(3), tone(3200, 2), quiet(2))).toBe(3);
  });
  it('counts one long whistle once', () => {
    expect(count(quiet(1), tone(3200, 7), quiet(1))).toBe(1);
  });
  it('ignores talking-pitch sound and short clinks', () => {
    expect(count(quiet(1), tone(220, 3), quiet(1), tone(3200, 0.2), quiet(1))).toBe(0);
  });
});

describe('whistle message', () => {
  it('counts towards the number the step asks for', () => {
    expect(whistleMessage(2, 'Pressure cook for 4 whistles')).toBe('Whistle 2 of 4.');
    expect(whistleMessage(4, 'Pressure cook for 4 whistles')).toBe('That is 4 whistles. Turn the heat off.');
  });
  it('just counts when the step names no number', () => {
    expect(whistleMessage(1, 'Cook the dal')).toBe('Whistle 1.');
    expect(whistleMessage(3, null)).toBe('Whistle 3.');
  });
});
