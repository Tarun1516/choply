// Regression guard: /pantry never called its loader, so the list always showed
// "Nothing here yet" and returning from /pantry/add never refreshed. Keep the
// focus-driven load wired.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('pantry list lifecycle', () => {
  const source = readFileSync(resolve(__dirname, '../app/pantry/index.tsx'), 'utf8');

  it('loads on focus, not only on manual retry', () => {
    expect(source).toMatch(/useFocusEffect\(/);
    expect(source).toMatch(/useFocusEffect\([\s\S]{0,160}void load\(/);
  });
});
