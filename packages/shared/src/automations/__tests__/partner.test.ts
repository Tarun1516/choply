import { describe, expect, it } from 'vitest';
import {
  assess, allergyHits, safeRecipes, words, matchesPantry, canAutoApply, requiredPermissions,
  parseGoal, planWeek, replan, reservedPantry, useItFirst, savedBeforeExpiry,
  shoppingAgent, runoutForecast, findDuplicate, dietTagsFor, debrief, receiptCard,
  moneyAndNutrition, skillCoach, recallCooks, hostHelper, kitchenOps,
  type AutomationContext, type AutoRecipe, type PantryStock, type DietRule,
} from '..';

// 2026-12-26 is a Saturday.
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
const rule = (over: Partial<DietRule>): DietRule => ({ member: 'A', allergens: [], ...over });
const meal = (id: string, recipeId: string, date: string, cooked = false) => ({ id, recipeId, date, slot: 'dinner', servings: 2, cooked });

const eggBhurji = recipe('egg', 'Egg Bhurji', ['egg', 'onion']);
const paneer = recipe('paneer', 'Paneer Butter Masala', ['paneer', 'tomato', 'butter']);
const dal = recipe('dal', 'Dal Tadka', ['toor dal', 'garlic'], { steps: [{ text: 'Add the tadka', timerSeconds: null }] });
const lauki = recipe('lauki', 'Lauki Sabzi', ['bottle gourd', 'cumin']);

describe('guardian never misses', () => {
  const golden: Array<[string, string]> = [
    ['peanut', 'moongfali'], ['peanut', 'groundnut oil'], ['peanut', 'मूंगफली'], ['nut', 'kaju'], ['nut', 'badam milk'],
    ['dairy', 'dahi'], ['dairy', 'doodh'], ['dairy', 'ghee'], ['dairy', 'पनीर'], ['gluten', 'maida'], ['gluten', 'atta'],
    ['gluten', 'sooji'], ['egg', 'anda'], ['sesame', 'til'], ['shellfish', 'prawns'], ['soy', 'soya chunks'],
  ];
  it.each(golden)('%s is found in %s', (allergen, ingredient) => {
    expect(allergyHits(recipe('x', 'Dish', [ingredient]), [rule({ allergens: [allergen] })])).not.toHaveLength(0);
  });
  it('applies named diets', () => {
    expect(safeRecipes([eggBhurji, dal, lauki], [rule({ conditions: ['jain'] })]).map((r) => r.id)).toEqual(['lauki']);
    expect(safeRecipes([eggBhurji, paneer, lauki], [rule({ conditions: ['vegan'] })]).map((r) => r.id)).toEqual(['lauki']);
    expect(safeRecipes([recipe('r', 'Khichdi', ['chawal'])], [rule({ conditions: ['vrat'] })])).toEqual([]);
    expect(safeRecipes([recipe('b', 'Bacon', ['bacon'])], [rule({ conditions: ['halal'] })])).toEqual([]);
    expect(safeRecipes([recipe('s', 'Halwa', ['chini'])], [rule({ conditions: ['no sugar'] })])).toEqual([]);
  });
  it('suggests splitting the portion for a mild dislike added late', () => {
    const r = recipe('c', 'Curry', ['potato', 'chilli powder'], {
      steps: [{ text: 'Boil the potato', timerSeconds: null }, { text: 'Add chilli powder and simmer', timerSeconds: null }],
    });
    const out = assess(r, [rule({ member: 'Kid', conditions: ['no chilli'], severity: 'mild' })]);
    expect(out.blocked).toEqual([]);
    expect(out.split).toEqual([{ member: 'Kid', ingredient: 'chilli powder', step: 2 }]);
  });
  it('never splits an allergy', () => {
    const r = recipe('c', 'Chikki', ['jaggery', 'peanut'], { steps: [{ text: 'Add peanut', timerSeconds: null }] });
    expect(assess(r, [rule({ allergens: ['peanut'], severity: 'mild' })]).blocked).toHaveLength(1);
  });
  it('reads local names as the same food', () => {
    expect(words('Pyaaz')).toEqual(['onion']);
    expect(matchesPantry('onion', 'प्याज़')).toBe(true);
    expect(matchesPantry('curd', 'dahi')).toBe(true);
  });
});

describe('tiers', () => {
  const move = { type: 'calendar.move', entryId: 'e', title: 'x', from: TODAY, to: TODAY } as const;
  it('auto-applies only reversible writes', () => {
    expect(canAutoApply([move])).toBe(true);
    expect(canAutoApply([move, { type: 'recipe.merge', keepId: 'a', dropId: 'b', title: 't' }])).toBe(false);
    expect(canAutoApply([{ type: 'order.draft', items: [] }])).toBe(false);
    expect(canAutoApply([])).toBe(false);
  });
  it('role-gates deleting and ordering', () => {
    expect(requiredPermissions([{ type: 'order.draft', items: [] }])).toEqual(['team.manage']);
    expect(requiredPermissions([{ type: 'recipe.merge', keepId: 'a', dropId: 'b', title: 't' }])).toEqual(['recipes.delete']);
  });
});

describe('goals', () => {
  it('reads a constrained plan request', () => {
    const g = parseGoal('Plan my week: veg, 30 min on weekdays, ₹3,000 budget, high protein, use the paneer', TODAY);
    expect(g.capability).toBe('week_planner');
    expect(g.constraints).toMatchObject({ diets: ['vegetarian'], maxMinutes: 30, weekdaysOnly: true, budgetMinor: 300000, highProtein: true, use: 'paneer' });
  });
  it('reads an event', () => {
    const g = parseGoal('Diwali dinner for 20 people, veg, no onion garlic, ₹8000, 2 burners at 8pm tomorrow', TODAY);
    expect(g.capability).toBe('host_helper');
    expect(g.constraints).toMatchObject({ guests: 20, budgetMinor: 800000, burners: 2, serveAt: 20 * 60, date: '2026-12-27' });
    expect(g.constraints.diets).toEqual(expect.arrayContaining(['vegetarian', 'no onion garlic']));
  });
  it('routes other wishes and admits when it cannot', () => {
    expect(parseGoal('what should I buy', TODAY).capability).toBe('shopping_agent');
    expect(parseGoal('I ate out, rework my plan', TODAY).capability).toBe('replanner');
    expect(parseGoal('that thing with raw mango last summer', TODAY).capability).toBe('recall');
    expect(parseGoal('qwerty', TODAY).capability).toBeNull();
  });
});

describe('planning', () => {
  it('honours diet, weekday time limit and the ingredient asked for', () => {
    const card = planWeek(ctx({
      recipes: [
        recipe('slow', 'Slow Biryani', ['rice'], { minutes: 90 }),
        recipe('pp', 'Palak Paneer', ['paneer', 'spinach'], { minutes: 25 }),
        recipe('egg', 'Egg Curry', ['egg'], { minutes: 20 }),
      ],
    }), { diets: ['vegetarian'], maxMinutes: 30, weekdaysOnly: true, use: 'paneer' })!;
    const planned = card.actions.flatMap((a) => (a.type === 'calendar.add' ? [a] : []));
    expect(planned[0]).toMatchObject({ recipeId: 'pp', date: '2026-12-27' });
    expect(planned.map((a) => a.recipeId)).not.toContain('egg');
    // The slow dish may only land on a weekend day.
    for (const a of planned.filter((x) => x.recipeId === 'slow')) expect([0, 6]).toContain(new Date(`${a.date}T00:00:00Z`).getUTCDay());
  });
  it('stays inside the budget and says what it could not price', () => {
    const card = planWeek(ctx({
      recipes: [recipe('a', 'Saffron Rice', ['saffron']), recipe('b', 'Plain Dal', ['dal'])],
      prices: { saffron: { minorPerUnit: 500000, unit: 'pc' }, dal: { minorPerUnit: 1000, unit: 'pc' } },
    }), { budgetMinor: 5000 })!;
    expect(card.actions.flatMap((a) => (a.type === 'calendar.add' ? [a.recipeId] : []))).toEqual(['b']);
    expect(card.summary).toContain('₹10');
  });
  it('moves a skipped dinner and pulls expiring food earlier', () => {
    const card = replan(ctx({
      recipes: [dal, paneer],
      pantry: [stock('paneer', 2, { expiryDate: '2026-12-27' }), stock('toor dal'), stock('garlic'), stock('tomato'), stock('butter')],
      meals: [meal('m1', 'dal', '2026-12-25'), meal('m2', 'paneer', '2026-12-30')],
    }))!;
    const moves = card.actions.flatMap((a) => (a.type === 'calendar.move' ? [a] : []));
    expect(moves.find((m) => m.entryId === 'm2')!.to <= '2026-12-27').toBe(true);
    expect(moves.find((m) => m.entryId === 'm1')!.to >= TODAY).toBe(true);
    expect(new Set(moves.map((m) => m.to)).size).toBe(moves.length);
  });
  it('has nothing to say when the plan still works', () => {
    expect(replan(ctx({ recipes: [lauki], pantry: [stock('bottle gourd'), stock('cumin')], meals: [meal('m', 'lauki', '2026-12-28')] }))).toBeNull();
  });
});

describe('pantry to plate and shopping', () => {
  it('reserves stock for meals already planned', () => {
    const left = reservedPantry(ctx({ recipes: [eggBhurji], pantry: [stock('egg', 3), stock('onion', 3)], meals: [meal('m', 'egg', '2026-12-28')] }));
    expect(left.find((p) => p.name === 'egg')!.quantity).toBe(2);
  });
  it('offers up to three dishes to choose from', () => {
    const card = useItFirst(ctx({
      recipes: [eggBhurji, recipe('o', 'Omelette', ['egg']), recipe('f', 'Fried Egg', ['egg']), recipe('g', 'Egg Toast', ['egg'])],
      pantry: [stock('egg', 6, { expiryDate: '2026-12-27' })],
    }))!;
    expect(card.options).toHaveLength(3);
    expect(card.actions).toEqual(card.options![0]!.actions);
  });
  it('counts the money saved by using food before it expired', () => {
    expect(savedBeforeExpiry(ctx({
      consumption: [{ name: 'paneer', unit: 'g', quantity: 100, date: '2026-12-24', expiryDate: '2026-12-25', priceMinor: 20000, remaining: 100 }],
    }))).toEqual({ minor: 10000, names: ['paneer'] });
  });
  it('drafts only what the plan is short of and not already listed', () => {
    const card = shoppingAgent(ctx({
      recipes: [paneer], meals: [meal('m', 'paneer', '2026-12-28')], pantry: [stock('tomato', 9)], cart: ['butter'],
    }))!;
    expect(card.actions).toEqual([{ type: 'shopping.add', items: [{ name: 'paneer', quantity: 1, unit: 'pc' }] }]);
    expect(card.lines.some((l) => l.detail === 'already at home')).toBe(true);
  });
  it('predicts a staple running out from how fast it is used', () => {
    const consumption = [0, 1, 2, 3].map((i) => ({ name: 'atta', unit: 'g', quantity: 500, date: `2026-12-${20 + i * 2}`, expiryDate: null, priceMinor: null, remaining: 1000 }));
    const [first] = runoutForecast(ctx({ pantry: [stock('atta', 1000, { unit: 'g' })], consumption }));
    expect(first).toMatchObject({ name: 'atta' });
    expect(first!.daysLeft).toBeLessThanOrEqual(4);
  });
});

describe('capture', () => {
  it('spots the same dish saved twice', () => {
    const a = recipe('a', 'Paneer Butter Masala', ['paneer', 'tomato', 'butter', 'cream']);
    const b = recipe('b', 'Restaurant style Paneer Butter Masala', ['paneer', 'tomato', 'butter', 'cashew']);
    expect(findDuplicate(b, [a, lauki])?.id).toBe('a');
    expect(findDuplicate(lauki, [a])).toBeNull();
  });
  it('tags diets from the ingredients', () => {
    expect(dietTagsFor(lauki)).toEqual(expect.arrayContaining(['vegetarian', 'vegan', 'jain', 'satvik']));
    expect(dietTagsFor(eggBhurji)).toEqual([]);
    expect(dietTagsFor(recipe('n', 'Empty', []))).toEqual([]);
  });
  it('turns a debrief into stock, a note, a version and a log', () => {
    const card = debrief(ctx({ recipes: [eggBhurji], pantry: [stock('egg', 6), stock('onion', 3)] }),
      { recipeId: 'egg', rating: 4, changed: 'half the chilli next time', servings: 2 })!;
    expect(card.actions.map((a) => a.type)).toEqual(['cook.log', 'pantry.set', 'pantry.set', 'note.add', 'recipe.version']);
  });
  it('does not take stock twice for a meal already marked cooked', () => {
    const card = debrief(ctx({ recipes: [eggBhurji], pantry: [stock('egg', 6)], meals: [meal('m', 'egg', TODAY, true)] }), { recipeId: 'egg' })!;
    expect(card.actions.map((a) => a.type)).toEqual(['cook.log']);
  });
  it('turns a receipt into stock with an estimated expiry and the spend', () => {
    const card = receiptCard(ctx(), [{ name: 'Milk', quantity: 1, unit: 'l', priceMinor: 6800 }, { name: 'Rice', quantity: 5, unit: 'kg', priceMinor: 40000 }])!;
    expect(card.actions[0]).toMatchObject({ type: 'pantry.add', name: 'Milk', expiryDate: '2026-12-29' });
    expect(card.actions.at(-1)).toMatchObject({ type: 'budget.add', amountMinor: 46800 });
  });
});

describe('coaching', () => {
  const cooks = [{ recipeId: 'dal', date: '2026-12-24', rating: 4, servings: 2, note: 'garlic burnt' }];
  it('reports spend, cost per serving and nutrition only from what it knows', () => {
    const card = moneyAndNutrition(ctx({
      recipes: [recipe('p', 'Paneer Bhurji', [], { ingredients: [line('paneer', 200, 'g'), line('mystery', 1, 'pc')] })],
      meals: [], cooks: [{ recipeId: 'p', date: TODAY, servings: 2 }], spendMonthMinor: 250000,
      nutrition: { paneer: { kcal: 265, protein: 18 } }, prices: { paneer: { minorPerUnit: 40, unit: 'g' } },
    }))!;
    const text = card.lines.map((l) => `${l.text} ${l.detail ?? ''}`).join('\n');
    expect(text).toContain('₹2500');
    expect(text).toContain('18 g protein');
    expect(text).toMatch(/1 of 2 ingredients/);
    expect(text).toContain('tofu');
  });
  it('warns from past mistakes and picks the next step up', () => {
    const card = skillCoach(ctx({
      recipes: [dal, recipe('bread', 'Phulka', ['atta'], { steps: [{ text: 'Knead the dough', timerSeconds: null }] })],
      cooks,
    }))!;
    expect(card.lines.map((l) => l.text).join(' ')).toContain('garlic burnt');
    expect(card.actions.flatMap((a) => (a.type === 'calendar.add' ? [a.recipeId] : []))).toEqual(['bread']);
  });
  it('recalls a dish from a vague memory', () => {
    const c = ctx({ recipes: [recipe('am', 'Aam Panna', ['raw mango']), dal], cooks: [{ recipeId: 'am', date: '2026-05-12', servings: 2 }, ...cooks] });
    expect(recallCooks(c, 'that thing with raw mango last summer')!.lines[0]!.text).toBe('Aam Panna');
    expect(recallCooks(c, 'something with jackfruit')).toBeNull();
  });
});

describe('events and kitchens', () => {
  it('keeps the event diet, splits the shopping and shares out the work', () => {
    const card = hostHelper(ctx({ recipes: [dal, lauki, eggBhurji], members: [{ id: 'u1', name: 'Asha' }, { id: 'u2', name: 'Ravi' }] }),
      { date: '2026-12-28', guests: 20, diets: ['vegetarian', 'no onion garlic'], serveAt: 20 * 60, burners: 2 })!;
    expect(card.actions.flatMap((a) => (a.type === 'calendar.add' ? [a.recipeId] : []))).toEqual(['lauki']);
    expect(card.lines.some((l) => l.detail?.startsWith('buy '))).toBe(true);
    expect(card.actions.some((a) => a.type === 'task.create' && a.assigneeId === 'u1')).toBe(true);
    expect(card.lines.some((l) => l.text.startsWith('Start cooking at'))).toBe(true);
  });
  it('raises a purchase order, flags waste and hands over', () => {
    const card = kitchenOps(ctx({
      pantry: [stock('tomato', 1, { unit: 'kg', lowThreshold: 4 }), stock('cream', 2, { expiryDate: '2026-12-27' })],
      waste: [{ name: 'tomato', quantity: 2, unit: 'kg', date: '2026-12-20' }],
      consumption: [{ name: 'tomato', unit: 'kg', quantity: 8, date: '2026-12-22', expiryDate: null, priceMinor: null, remaining: 1 }],
      tasks: [{ title: 'Soak rajma', status: 'todo', date: '2026-12-25' }],
    }))!;
    const text = card.lines.map((l) => `${l.text} ${l.detail ?? ''}`).join('\n');
    expect(card.actions.some((a) => a.type === 'order.draft')).toBe(true);
    expect(text).toContain('20% of tomato');
    expect(text).toContain('Use first');
    expect(text).toContain('Soak rajma');
  });
});
