import { describe, expect, it } from 'vitest';
import { parseIngredientLines, serializeIngredientLines } from '../lib/recipeDraft';

describe('ingredient group lines (FR-1.5)', () => {
  it('assigns following ingredients to a group until the next header', () => {
    expect(parseIngredientLines('[For the sauce]\n2 tomatoes\n1 tsp salt\n[Serve]\nrice')).toEqual([
      { name: '2 tomatoes', group: 'For the sauce' },
      { name: '1 tsp salt', group: 'For the sauce' },
      { name: 'rice', group: 'Serve' },
    ]);
  });

  it('ignores blank lines and empty headers', () => {
    expect(parseIngredientLines('\n[]\nsalt\n\n')).toEqual([{ name: 'salt' }]);
  });

  it('round-trips saved ingredients with groups and amounts', () => {
    const text = serializeIngredientLines([
      { name: 'tomatoes', quantity: 2 },
      { name: 'salt', quantity: 1, unit: 'tsp' },
      { name: 'rice', group: 'Serve' },
    ]);
    expect(text).toBe('tomatoes — 2\nsalt — 1 tsp\n[Serve]\nrice');
    expect(parseIngredientLines(text)).toEqual([
      { name: 'tomatoes — 2' },
      { name: 'salt — 1 tsp' },
      { name: 'rice', group: 'Serve' },
    ]);
  });
});
