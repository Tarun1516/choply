// Regression guard for the recipe-detail crash found in the browser E2E:
// `findSimilar` and `doDelete` were declared with useCallback AFTER the
// loading/not-found early returns, so the first loaded render executed more
// hooks than the loading render and React threw
// "Rendered more hooks than during the previous render".
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(resolve(__dirname, '../app/recipe/[id].tsx'), 'utf8');

describe('RecipeDetailScreen hook order', () => {
  it('declares every hook before the loading/error early returns', () => {
    const firstEarlyReturn = source.indexOf('if (loading) return');
    expect(firstEarlyReturn).toBeGreaterThan(0);

    for (const hookName of ['findSimilar', 'doDelete']) {
      const declaration = source.indexOf(`const ${hookName} = useCallback`);
      expect(declaration, `${hookName} must use useCallback`).toBeGreaterThan(0);
      expect(declaration, `${hookName} must be declared before the first early return`).toBeLessThan(firstEarlyReturn);
    }

    // A nested child component declared later in the same file legitimately
    // uses hooks after the return — it is its own component, not more hooks on
    // this one. Only top-level (two-space indented) hooks would break the
    // count, so scope the check to them.
    const afterReturn = source.slice(firstEarlyReturn);
    expect(afterReturn).not.toMatch(/\n {2}use(?:State|Effect|Callback|Memo|Ref|Context|Reducer|LayoutEffect)\s*\(/);
  });
});
