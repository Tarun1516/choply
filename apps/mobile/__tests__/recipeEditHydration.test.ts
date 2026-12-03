// Regression guard for the hydration race found by the browser E2E: the edit
// form rendered its inputs before fetchRecipe() resolved, so text entered
// quickly after opening was overwritten by the async setTitle()/setDescription()
// hydration callbacks. The PATCH then saved the OLD title with a 200.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, '../app/recipe/edit.tsx'), 'utf8');

describe('RecipeEditScreen hydration gate', () => {
  it('shows loading instead of the editable form until an existing recipe is hydrated', () => {
    const gate = source.indexOf('if (isEdit && hydrating)');
    const firstInput = source.indexOf('<Input');
    expect(gate).toBeGreaterThan(0);
    expect(firstInput).toBeGreaterThan(0);
    expect(gate).toBeLessThan(firstInput);
    expect(source.slice(gate, firstInput)).toMatch(/LoadingLine/);
  });
});
