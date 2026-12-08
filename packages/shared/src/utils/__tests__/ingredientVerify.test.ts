import { describe, expect, it } from 'vitest';
import { verifyIngredientList, normalizeForMatch } from '../ingredientVerify';

describe('normalizeForMatch', () => {
  it('casefolds and strips punctuation without mangling Indic scripts', () => {
    expect(normalizeForMatch('Garam-Masala,  fine!')).toBe('garam masala fine');
    // NFC keeps the conjunct intact (प्याज़ must not split into प य ज).
    expect(normalizeForMatch('प्याज़')).toBe('प्याज़');
    expect(normalizeForMatch('தக்காளி')).toBe('தக்காளி');
  });
});

describe('verifyIngredientList', () => {
  const source = 'Mix 2 cups basmati rice with 1 tsp ghee. Add salt.';

  it('marks a line grounded only when both name and amount are in the source', () => {
    const { lines, grounded, inferred } = verifyIngredientList(
      [{ name: 'basmati rice', quantity: 2, unit: 'cup' }],
      source,
    );
    expect(lines[0]!.grounded).toBe(true);
    expect(lines[0]!.inferredQuantity).toBe(false);
    expect(grounded).toBe(1);
    expect(inferred).toBe(0);
  });

  it('flags an invented ingredient', () => {
    const { lines, inferred } = verifyIngredientList([{ name: 'saffron', quantity: 1, unit: 'pinch' }], source);
    expect(lines[0]!.grounded).toBe(false);
    expect(lines[0]!.note).toContain('Not found');
    expect(inferred).toBe(1);
  });

  it('flags an ingredient named without an amount as an inferred quantity', () => {
    const { lines, grounded } = verifyIngredientList([{ name: 'salt', quantity: 3, unit: 'tsp' }], source);
    expect(lines[0]!.grounded).toBe(true);
    expect(lines[0]!.inferredQuantity).toBe(true);
    expect(lines[0]!.note).toContain('Amount not stated');
    expect(grounded).toBe(0);
  });

  it('treats a bare ingredient with no quantity as grounded when named', () => {
    const { lines } = verifyIngredientList([{ name: 'salt', quantity: null, unit: null }], source);
    expect(lines[0]!.grounded).toBe(true);
    expect(lines[0]!.inferredQuantity).toBe(false);
  });

  it('never matches a name against a longer word', () => {
    const { lines } = verifyIngredientList([{ name: 'rice', quantity: null }], 'water only, no basmati rice here');
    expect(lines[0]!.grounded).toBe(true);
    const strict = verifyIngredientList([{ name: 'ice', quantity: null }], 'water only, no basmati rice here');
    expect(strict.lines[0]!.grounded).toBe(false);
  });

  it('returns zero counts for an empty list', () => {
    expect(verifyIngredientList([], source)).toEqual({ lines: [], grounded: 0, inferred: 0 });
  });
});
