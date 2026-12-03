// Regression guard for F8: the API returns pantry `quantity` as
// { value, unit }, but the client typed it as a number and rendered it
// directly, crashing the list with "Objects are not valid as a React child".
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(__dirname, rel), 'utf8');

describe('pantry quantity wire shape', () => {
  it('types PantryItem.quantity as the API object', () => {
    expect(read('../lib/endpoints.ts')).toMatch(/quantity:\s*\{\s*value:\s*number;\s*unit:\s*string\s*\}/);
  });

  it('never renders the quantity object itself as a React child', () => {
    for (const rel of ['../app/pantry/index.tsx', '../app/(tabs)/pantry.tsx']) {
      const source = read(rel);
      expect(source, rel).not.toMatch(/\{item\.quantity\}/);
      expect(source, rel).toMatch(/item\.quantity\.value/);
    }
  });
});
