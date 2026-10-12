// Substitution replan unit tests (F3.5, plain-requirement #3).
import { describe, it, expect } from 'vitest';
import { replanSubstitution, type ReplanInputTask } from '../lib/substitutionReplan';

function makeTask(over: Partial<ReplanInputTask>): ReplanInputTask {
  return {
    taskOrder: 1,
    kind: 'process',
    label: 'Default label',
    status: 'pending',
    stepRef: 1,
    dependsOn: [],
    payload: null,
    replanGeneration: 0,
    ...over,
  };
}

describe('replanSubstitution', () => {
  it('rewrites ingredient_addition tasks and adjusts quantity by ratio', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add 100g vanilla', payload: { ingredientLineOrder: 1, quantity: 100, unit: 'g', name: 'vanilla' } }),
      makeTask({ taskOrder: 2, kind: 'process', label: 'Mix the vanilla into the batter' }),
    ];
    const out = replanSubstitution({
      tasks,
      fromIngredient: 'vanilla',
      toIngredient: 'chocolate',
      quantityRatio: 1.5,
    });
    const ing = out.tasks.find((t) => t.taskOrder === 1)!;
    expect(ing.label.toLowerCase()).toContain('chocolate');
    expect(ing.label.toLowerCase()).not.toContain('vanilla');
    expect(ing.payload?.quantity).toBe(150);
    expect(out.rewrittenOrders).toContain(1);
    expect(out.announcement).toContain('vanilla');
    expect(out.announcement).toContain('chocolate');
    expect(out.announcement).toContain('1.5');
  });

  it('does not touch completed tasks', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add vanilla', status: 'completed', payload: { quantity: 1 } }),
      makeTask({ taskOrder: 2, kind: 'process', label: 'Cook with vanilla', status: 'completed' }),
    ];
    const out = replanSubstitution({ tasks, fromIngredient: 'vanilla', toIngredient: 'chocolate' });
    expect(out.tasks.find((t) => t.taskOrder === 1)!.label).toBe('Add vanilla');
    expect(out.tasks.find((t) => t.taskOrder === 2)!.label).toBe('Cook with vanilla');
    expect(out.rewrittenOrders.length).toBe(0);
  });

  it('applies a technique note to later process tasks that match keywords', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'process', label: 'Add vanilla' }),
      makeTask({ taskOrder: 2, kind: 'process', label: 'Bake at 180°C for 30 minutes' }),
      makeTask({ taskOrder: 3, kind: 'process', label: 'Serve' }),
    ];
    const out = replanSubstitution({
      tasks,
      fromIngredient: 'vanilla',
      toIngredient: 'chocolate',
      technique: 'lower oven temperature by 20 degrees because chocolate browns faster',
    });
    const step2 = out.tasks.find((t) => t.taskOrder === 2)!;
    expect(step2.label.toLowerCase()).toContain('note:');
    expect(step2.label.toLowerCase()).toContain('lower oven temperature');
    expect(out.announcement.toLowerCase()).toContain('technique');
  });

  it('marks downstream pending tasks with the new replanGeneration via DAG', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add vanilla', payload: { quantity: 1 }, replanGeneration: 0 }),
      makeTask({ taskOrder: 2, kind: 'process', label: 'Cook the vanilla', dependsOn: [1] }),
      makeTask({ taskOrder: 3, kind: 'process', label: 'Plate it', dependsOn: [2] }),
    ];
    const out = replanSubstitution({ tasks, fromIngredient: 'vanilla', toIngredient: 'chocolate' });
    expect(out.tasks[1]!.replanGeneration).toBeGreaterThan(0);
    expect(out.tasks[2]!.replanGeneration).toBeGreaterThan(0);
  });

  it('rounds quantity to sensible cooking units (quarters for >=1, eighths for <1)', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add 1 egg', payload: { quantity: 1 } }),
    ];
    const out = replanSubstitution({ tasks, fromIngredient: 'egg', toIngredient: 'flax egg', quantityRatio: 1.5 });
    expect(out.tasks[0]!.payload?.quantity).toBe(1.5);
  });

  it('handles allergens in the announcement without rewriting tasks', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add almond milk', payload: { quantity: 1, name: 'almond milk' } }),
    ];
    const out = replanSubstitution({
      tasks,
      fromIngredient: 'almond milk',
      toIngredient: 'cashew milk',
      allergens: ['tree nuts'],
    });
    expect(out.announcement.toLowerCase()).toContain('tree nuts');
  });

  it('requires confirmation when the swap introduces an allergen (docs/09 §11)', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add cream', payload: { quantity: 100, name: 'cream' } }),
    ];
    const out = replanSubstitution({ tasks, fromIngredient: 'cream', toIngredient: 'cashew paste', allergens: ['tree nuts'] });
    expect(out.requiresConfirm).toBe(true);
    expect(out.announcement).toContain('confirm');
    const clean = replanSubstitution({ tasks, fromIngredient: 'cream', toIngredient: 'oat cream' });
    expect(clean.requiresConfirm).toBe(false);
  });

  it('invalidates timer tasks that name the swapped ingredient (docs/09 §4.4)', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add cream', payload: { quantity: 100, name: 'cream' } }),
      makeTask({ taskOrder: 2, kind: 'timer', label: 'Rest the cream sauce 5 min' }),
      makeTask({ taskOrder: 3, kind: 'timer', label: 'Boil pasta 8 min' }),
    ];
    const out = replanSubstitution({ tasks, fromIngredient: 'cream', toIngredient: 'cashew paste' });
    expect(out.invalidatedTimerOrders).toContain(2);
    expect(out.invalidatedTimerOrders).not.toContain(3);
    expect(out.tasks.find((t) => t.taskOrder === 2)!.status).toBe('skipped');
    expect(out.tasks.find((t) => t.taskOrder === 3)!.status).toBe('pending');
  });

  it('inserts forced prep tasks before rewritten tasks (FR-3.5 soak cashews)', () => {
    const tasks: ReplanInputTask[] = [
      makeTask({ taskOrder: 1, kind: 'ingredient_addition', label: 'Add cream', payload: { quantity: 100, name: 'cream' } }),
      makeTask({ taskOrder: 2, kind: 'process', label: 'Blend the sauce' }),
    ];
    const out = replanSubstitution({
      tasks,
      fromIngredient: 'cream',
      toIngredient: 'cashew paste',
      technique: 'soak cashews 20 min before blending for a smooth paste',
    });
    expect(out.insertedPrep.length).toBeGreaterThan(0);
    expect(out.insertedPrep[0]!.label.toLowerCase()).toContain('soak');
    expect(out.insertedPrep[0]!.insertBeforeOrder).toBe(1);
    expect(out.announcement.toLowerCase()).toContain('prep step');
  });
});
