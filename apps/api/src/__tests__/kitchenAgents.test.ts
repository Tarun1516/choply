// Kitchen agent maths: scaling, unit conversion, pantry reconciliation,
// shopping diffs, and the self-critique pass. Each of these decides a number
// a cook will act on, so the tests pin the arithmetic, not just the shape.
import { describe, expect, it } from 'vitest';
import {
  aisleFor,
  buildPlanSteps,
  convertOvenTemperature,
  convertUnit,
  diffShopping,
  leftoverHints,
  planWeek,
  rankSubstitutes,
  reconcilePantry,
  ruleSubstitutes,
  scaleRecipe,
  verifyIngredientList,
} from '../lib/kitchenAgents';

describe('convertUnit', () => {
  it('converts within a family and shows the maths', () => {
    const out = convertUnit(500, 'g', 'kg')!;
    expect(out.value).toBeCloseTo(0.5, 5);
    expect(out.unit).toBe('kg');
    expect(out.math).toContain('500');
  });

  it('crosses mass and volume only when the ingredient has a known density', () => {
    const milk = convertUnit(1, 'cup', 'g', 'milk')!;
    expect(milk.value).toBeGreaterThan(230);
    expect(milk.value).toBeLessThan(250);
    expect(convertUnit(1, 'cup', 'g', 'rocket leaves')).toBeNull();
  });

  it('refuses count ↔ mass rather than guessing a weight per clove', () => {
    expect(convertUnit(3, 'clove', 'g', 'garlic')).toBeNull();
  });
});

describe('scaleRecipe', () => {
  it('multiplies quantified lines and records the arithmetic', () => {
    const out = scaleRecipe([{ name: 'rice', quantity: 250, unit: 'g' }], 2, 3);
    expect(out.factor).toBe(1.5);
    expect(out.lines[0]!.scaledQuantity).toBe(375);
    expect(out.lines[0]!.math).toBe('250 g × 1.5 = 375 g');
  });

  it('leaves "to taste" lines alone instead of inventing a number', () => {
    const out = scaleRecipe([{ name: 'salt', quantity: null, unit: null }], 2, 8);
    expect(out.lines[0]!.unquantified).toBe(true);
    expect(out.lines[0]!.scaledQuantity).toBeNull();
  });

  it('warns about batch size instead of silently doubling cook time', () => {
    const out = scaleRecipe([{ name: 'rice', quantity: 100, unit: 'g' }], 1, 6);
    expect(out.notes.join(' ')).toMatch(/pan size/i);
  });
});

describe('convertOvenTemperature', () => {
  it('maps the oven marks a recipe actually uses', () => {
    expect(convertOvenTemperature(180, 'C').f).toBe(350);
    expect(convertOvenTemperature(350, 'F').c).toBe(175);
    expect(convertOvenTemperature(180, 'C').math).toContain('°C');
  });
});

describe('aisleFor', () => {
  it('files Indian groceries under the right aisle', () => {
    expect(aisleFor('onion')).toBe('produce');
    expect(aisleFor('paneer')).toBe('dairy');
    expect(aisleFor('garam masala')).toBe('spices');
    expect(aisleFor('chicken')).toBe('meat');
    expect(aisleFor('basmati rice')).toBe('pantry');
  });
});

describe('reconcilePantry', () => {
  const pantry = [
    { id: 'p1', name: 'Onion', quantity: 3, unit: 'pc' },
    { id: 'p2', name: 'Basmati Rice', quantity: 1, unit: 'kg', lowThreshold: 0.5 },
  ];

  it('deducts matched lines in the pantry unit', () => {
    const out = reconcilePantry([{ name: 'onion', quantity: 2, unit: 'pc' }], pantry);
    expect(out.deductions).toHaveLength(1);
    expect(out.deductions[0]!.after).toBe(1);
    expect(out.deductions[0]!.math).toContain('−');
  });

  it('converts the recipe amount before subtracting', () => {
    const out = reconcilePantry([{ name: 'basmati rice', quantity: 600, unit: 'g' }], pantry);
    expect(out.deductions[0]!.quantity).toBeCloseTo(0.6, 5);
    expect(out.deductions[0]!.after).toBeCloseTo(0.4, 5);
  });

  it('flags a row that drops to or below its low threshold', () => {
    const out = reconcilePantry([{ name: 'basmati rice', quantity: 600, unit: 'g' }], pantry);
    expect(out.runOuts).toHaveLength(1);
    expect(out.runOuts[0]!.name).toBe('Basmati Rice');
  });

  it('never deducts mass from a count row — it asks for a look', () => {
    const out = reconcilePantry([{ name: 'onion', quantity: 200, unit: 'g' }], pantry);
    expect(out.deductions).toHaveLength(0);
    expect(out.needsReview).toHaveLength(1);
  });

  it('lists lines the pantry does not stock', () => {
    const out = reconcilePantry([{ name: 'saffron', quantity: 1, unit: 'pinch' }], pantry);
    expect(out.unmatched).toHaveLength(1);
  });
});

describe('diffShopping', () => {
  it('subtracts pantry stock and groups the shortfall by aisle', () => {
    const plan = diffShopping(
      [
        { name: 'onion', quantity: 2, unit: 'pc' },
        { name: 'onion', quantity: 3, unit: 'pc' },
        { name: 'paneer', quantity: 200, unit: 'g' },
      ],
      [{ id: 'p1', name: 'onion', quantity: 4, unit: 'pc' }],
    );
    const produce = plan.aisles.find((a) => a.aisle === 'produce')!;
    expect(produce.items[0]!.quantity).toBe(1);
    expect(produce.items[0]!.math).toContain('buy 1');
    expect(plan.aisles.find((a) => a.aisle === 'dairy')!.items).toHaveLength(1);
    expect(plan.coveredByPantry).toBe(0);
  });

  it('drops items the pantry already covers', () => {
    const plan = diffShopping([{ name: 'onion', quantity: 1, unit: 'pc' }], [{ id: 'p1', name: 'onion', quantity: 4, unit: 'pc' }]);
    expect(plan.totalItems).toBe(0);
    expect(plan.coveredByPantry).toBe(1);
  });
});

describe('verifyIngredientList', () => {
  it('marks quantities the source never stated', () => {
    const source = 'Paneer butter masala. Ingredients: 200 g paneer, 2 tomatoes, butter.';
    const out = verifyIngredientList(
      [
        { name: 'paneer', quantity: 200, unit: 'g' },
        { name: 'tomatoes', quantity: 2, unit: 'pc' },
        { name: 'cardamom', quantity: 2, unit: 'pc' },
      ],
      source,
    );
    expect(out.lines[0]!.grounded).toBe(true);
    expect(out.lines[2]!.grounded).toBe(false);
    expect(out.inferred).toBe(1);
  });
});

describe('buildPlanSteps', () => {
  it('orders steps and forces approval on every mutating action', () => {
    const steps = buildPlanSteps([
      { kind: 'order_items', title: 'Order 4 items' },
      { kind: 'add_recipe', title: 'Add 3 recipes' },
    ]);
    expect(steps.map((s) => s.kind)).toEqual(['add_recipe', 'order_items']);
    expect(steps.every((s) => s.requiresApproval)).toBe(true);
    expect(steps[0]!.status).toBe('pending');
  });
});

describe('leftoverHints', () => {
  it('names the perishables that should go first', () => {
    const hints = leftoverHints('Lemon rice', [
      { id: 'p1', name: 'curd', quantity: 1, unit: 'cup' },
      { id: 'p2', name: 'rice', quantity: 2, unit: 'kg' },
    ]);
    expect(hints.join(' ')).toMatch(/fried rice|lemon rice/i);
    expect(hints.join(' ')).toContain('curd');
  });
});

describe('planWeek', () => {
  const candidates = [
    { id: 'a', title: 'Lemon rice', prepMinutes: 10, cookMinutes: 15, dietTags: ['vegan', 'gluten-free'], servings: 4 },
    { id: 'b', title: 'Palak paneer', prepMinutes: 20, cookMinutes: 20, dietTags: ['vegetarian'], servings: 2 },
    { id: 'c', title: 'Slow biryani', prepMinutes: 60, cookMinutes: 45, dietTags: ['vegetarian'], servings: 6 },
  ];

  it('fills every day from recipes that fit the prep budget', () => {
    const plan = planWeek(candidates, { days: 3, prepTimeBudgetMin: 15 });
    expect(plan.days).toHaveLength(3);
    expect(plan.days.every((d) => d.prepMinutes <= 15)).toBe(true);
  });

  it('honours diet tags', () => {
    const plan = planWeek(candidates, { days: 1, prepTimeBudgetMin: 30, dietTags: ['vegetarian'] });
    expect(plan.days[0]!.recipeId).toBe('b');
  });

  it('does not cook the same dish twice when the pool is big enough', () => {
    const plan = planWeek(candidates, { days: 2, prepTimeBudgetMin: 120 });
    expect(new Set(plan.days.map((d) => d.recipeId)).size).toBe(2);
  });

  it('chains a big-batch cook into tomorrow as leftovers', () => {
    const plan = planWeek(
      [{ id: 'x', title: 'Dal', prepMinutes: 10, cookMinutes: 20, dietTags: [], servings: 6 }],
      { days: 2, prepTimeBudgetMin: 20, householdServings: 2 },
    );
    expect(plan.days[1]!.leftoverOf).toBe('x');
    expect(plan.totalPrepMinutes).toBe(10);
  });

  it('says so when nothing fits the budget', () => {
    const plan = planWeek(candidates, { days: 2, prepTimeBudgetMin: 5 });
    expect(plan.days).toHaveLength(0);
    expect(plan.notes.join(' ')).toMatch(/raising the budget/i);
  });
});

describe('ruleSubstitutes', () => {
  it('knows the everyday swaps', () => {
    const ghee = ruleSubstitutes('ghee');
    expect(ghee[0]!.name).toBe('butter');
    expect(ghee[0]!.ratio).toBe('1:1');
    expect(ghee[0]!.source).toBe('rules');
  });

  it('returns nothing rather than guessing for an unknown ingredient', () => {
    expect(ruleSubstitutes('asafoetida')).toHaveLength(0);
  });

  it('ranks a merged list by confidence and drops duplicates', () => {
    const merged = rankSubstitutes([
      [{ name: 'butter', ratio: '1:1', tasteImpact: 'rich', confidence: 0.9, source: 'graph' }],
      [{ name: 'Butter', ratio: '1:1', tasteImpact: 'rich', confidence: 0.95, source: 'model' }],
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.source).toBe('graph');
  });
});

