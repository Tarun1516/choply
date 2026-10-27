// Import contract (changes.md §7): null quantities are VALID, never invented,
// and per-field confidence rides the extraction without breaking old outputs.
import { describe, it, expect } from 'vitest';
import { extractionOutputSchema, recipeSourceSchema } from '../recipe';

describe('extractionOutputSchema (changes.md §7)', () => {
  it('accepts null quantities — "add some turmeric" must not fail the import', () => {
    const parsed = extractionOutputSchema.parse({
      title: 'Street-Style Chowmein',
      isRecipe: true,
      confidence: 0.9,
      ingredients: [
        { name: 'turmeric', qty: null, unit: null },
        { name: 'garlic', qty: 3, unit: 'cloves' },
      ],
      steps: [{ index: 1, text: 'Boil the noodles' }],
    });
    expect(parsed.ingredients[0]!.qty).toBeNull();
    expect(parsed.ingredients[1]!.qty).toBe(3);
  });

  it('fieldConfidence is optional (outputs that predate it stay valid)', () => {
    const base = {
      title: 'x',
      isRecipe: true,
      confidence: 0.8,
      ingredients: [],
      steps: [],
    };
    expect(extractionOutputSchema.parse(base).fieldConfidence).toBeUndefined();
    const withFields = extractionOutputSchema.parse({
      ...base,
      fieldConfidence: { title: 0.95, ingredients: 0.6, steps: 0.4, servings: 0.9, timing: 0.7 },
    });
    expect(withFields.fieldConfidence).toMatchObject({ ingredients: 0.6, steps: 0.4 });
  });

  it('rejects per-field confidence outside 0-1', () => {
    expect(
      extractionOutputSchema.safeParse({
        title: 'x',
        isRecipe: true,
        confidence: 0.8,
        ingredients: [],
        steps: [],
        fieldConfidence: { ingredients: 1.5 },
      }).success,
    ).toBe(false);
  });
});

describe('recipeSourceSchema — attribution + confidence on the read model', () => {
  it('accepts the import pipeline\u2019s extended attribution block', () => {
    const src = recipeSourceSchema.parse({
      type: 'import',
      platform: 'yt-dlp',
      url: 'https://www.youtube.com/shorts/abc123',
      author: '@chef',
      extractedViaVideo: true,
      fieldConfidence: { ingredients: 0.7 },
    });
    expect(src.extractedViaVideo).toBe(true);
    expect(src.fieldConfidence).toEqual({ ingredients: 0.7 });
  });

  it('manual recipes need none of the import extras', () => {
    expect(recipeSourceSchema.parse({ type: 'manual' }).extractedViaVideo).toBeUndefined();
  });
});
