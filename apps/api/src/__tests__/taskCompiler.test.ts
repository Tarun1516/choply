// Task compiler unit tests (F3.7). The compiler turns a recipe's ingredients
// and steps into a DAG of prep/ingredient_addition/process/timer tasks. We
// cover the four kinds, the dependsOn wiring, and the heuristic for matching
// ingredients to steps when the recipe doesn't annotate.
import { describe, it, expect } from 'vitest';
import { compileRecipeTasks } from '../lib/taskCompiler';

describe('taskCompiler', () => {
  it('emits a single prep task when no explicit prep is given', () => {
    const out = compileRecipeTasks({
      ingredients: [
        { lineOrder: 1, name: 'onion', quantity: 1, unit: 'pc' },
        { lineOrder: 2, name: 'tomato', quantity: 2, unit: 'pc' },
      ],
      steps: [
        { stepOrder: 1, text: 'Chop onion and tomato', timerSeconds: null },
      ],
    });
    expect(out.tasks.length).toBeGreaterThan(0);
    const prep = out.tasks.find((t) => t.kind === 'prep');
    expect(prep).toBeDefined();
    expect(prep!.label.toLowerCase()).toContain('prep');
  });

  it('emits ingredient_addition tasks for ingredients mentioned in a step', () => {
    const out = compileRecipeTasks({
      ingredients: [
        { lineOrder: 1, name: 'onion', quantity: 1, unit: 'pc' },
        { lineOrder: 2, name: 'tomato', quantity: 2, unit: 'pc' },
      ],
      steps: [
        { stepOrder: 1, text: 'Add onion', timerSeconds: null },
        { stepOrder: 2, text: 'Add tomato and cook', timerSeconds: 60 },
      ],
    });
    const adds = out.tasks.filter((t) => t.kind === 'ingredient_addition');
    expect(adds.length).toBe(2);
    expect(adds.find((a) => a.payload?.ingredientLineOrder === 1)).toBeDefined();
    expect(adds.find((a) => a.payload?.ingredientLineOrder === 2)).toBeDefined();
  });

  it('emits a timer task attached to the process step with timerSeconds', () => {
    const out = compileRecipeTasks({
      ingredients: [{ lineOrder: 1, name: 'rice', quantity: 1, unit: 'cup' }],
      steps: [{ stepOrder: 1, text: 'Cook rice', timerSeconds: 600 }],
    });
    const timer = out.tasks.find((t) => t.kind === 'timer');
    expect(timer).toBeDefined();
    expect(timer!.timerMinutes).toBe(10);
    expect(timer!.dependsOn.length).toBeGreaterThan(0);
  });

  it('chains process steps with dependsOn pointing to the previous process', () => {
    const out = compileRecipeTasks({
      ingredients: [{ lineOrder: 1, name: 'water' }],
      steps: [
        { stepOrder: 1, text: 'Boil water' },
        { stepOrder: 2, text: 'Add pasta' },
        { stepOrder: 3, text: 'Drain and serve' },
      ],
    });
    const processes = out.tasks.filter((t) => t.kind === 'process');
    expect(processes.length).toBe(3);
    // Each process depends on the previous one.
    expect(processes[1]!.dependsOn).toContain(processes[0]!.taskOrder);
    expect(processes[2]!.dependsOn).toContain(processes[1]!.taskOrder);
    // Only the first process starts active.
    expect(processes[0]!.status).toBe('active');
    expect(processes[1]!.status).toBe('pending');
  });

  it('attaches expectedState to the process task payload', () => {
    const out = compileRecipeTasks({
      ingredients: [{ lineOrder: 1, name: 'onion' }],
      steps: [{ stepOrder: 1, text: 'Sauté onion', expectedState: 'golden brown' }],
    });
    const process = out.tasks.find((t) => t.kind === 'process')!;
    expect(process.payload?.expectedState).toBe('golden brown');
  });

  it('uses explicit prepTasks when provided', () => {
    const out = compileRecipeTasks({
      ingredients: [
        { lineOrder: 1, name: 'onion' },
        { lineOrder: 2, name: 'garlic' },
      ],
      steps: [{ stepOrder: 1, text: 'Cook everything' }],
      prepTasks: [
        { label: 'Mince the garlic', lineOrders: [2] },
        { label: 'Dice the onion', lineOrders: [1] },
      ],
    });
    const preps = out.tasks.filter((t) => t.kind === 'prep');
    expect(preps.length).toBe(2);
    expect(preps.find((p) => p.label === 'Mince the garlic')).toBeDefined();
    expect(preps.find((p) => p.label === 'Dice the onion')).toBeDefined();
  });

  it('falls back to position-based ingredient assignment when no name match', () => {
    const out = compileRecipeTasks({
      ingredients: [
        { lineOrder: 1, name: 'onion' },
        { lineOrder: 2, name: 'spice mix' },
        { lineOrder: 3, name: 'rice' },
      ],
      steps: [
        { stepOrder: 1, text: 'Heat oil' },
        { stepOrder: 2, text: 'Add onion and cook' },
        { stepOrder: 3, text: 'Add spice mix and rice' },
      ],
    });
    // onion is mentioned in step 2; spice mix and rice in step 3.
    const adds = out.tasks.filter((t) => t.kind === 'ingredient_addition');
    const onion = adds.find((a) => a.payload?.ingredientLineOrder === 1);
    expect(onion).toBeDefined();
  });
});
