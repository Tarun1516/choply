// Recipe improvement apply-diff tests (F4.6).
// We test the pure `applyDiffToBody` function (no DB needed). The DB write
// path is exercised through the agent run worker.
import { describe, it, expect } from 'vitest';
import { applyDiffToBody, type ImprovementDiffChange } from '../recipeImprovement';

describe('applyDiffToBody', () => {
  it('replaces a title', () => {
    const body = { title: 'Old title', ingredients: [], steps: [] };
    const out = applyDiffToBody(body, { section: 'title', before: 'Old title', after: 'New title' });
    expect(out.title).toBe('New title');
  });

  it('rewrites an ingredient by name', () => {
    const body = { title: 'r', ingredients: [{ name: 'butter', qty: 100, unit: 'g' }, { name: 'sugar', qty: 50, unit: 'g' }], steps: [] };
    const out = applyDiffToBody(body, { section: 'ingredients', before: 'butter', after: 'olive oil' });
    const ings = (out.ingredients as Array<{ name: string }>);
    expect(ings[0]!.name).toBe('olive oil');
    expect(ings[1]!.name).toBe('sugar');
  });

  it('rewrites a step whose text contains the "before" string', () => {
    const body = { title: 'r', ingredients: [], steps: [{ text: 'Sauté onions until golden' }, { text: 'Add salt' }] };
    const out = applyDiffToBody(body, { section: 'steps', before: 'until golden', after: 'until translucent' });
    const steps = out.steps as Array<{ text: string }>;
    expect(steps[0]!.text).toBe('Sauté onions until translucent');
    expect(steps[1]!.text).toBe('Add salt');
  });

  it('leaves body untouched when no match is found', () => {
    const body = { title: 'r', ingredients: [{ name: 'butter' }], steps: [{ text: 'cook' }] };
    const out = applyDiffToBody(body, { section: 'ingredients', before: 'nonexistent', after: 'whatever' });
    expect(out).toEqual(body);
  });

  it('chains multiple diffs via reduce', () => {
    const body: Record<string, unknown> = { title: 'Old', ingredients: [{ name: 'butter' }], steps: [] };
    const changes: ImprovementDiffChange[] = [
      { section: 'title', before: 'Old', after: 'New' },
      { section: 'ingredients', before: 'butter', after: 'oil' },
    ];
    const out: Record<string, unknown> = changes.reduce(
      (acc, change) => applyDiffToBody(acc, change),
      body,
    );
    expect(out.title).toBe('New');
    expect((out.ingredients as Array<{ name: string }>)[0]!.name).toBe('oil');
  });
});
