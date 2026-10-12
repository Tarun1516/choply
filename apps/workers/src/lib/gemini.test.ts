// Extraction mapping (docs/09 §5.1 schema → persisted shape) — zod gate
// guarantees hallucinated/malformed model output never reaches the library.
import { describe, it, expect } from 'vitest';
import { mapExtraction } from './gemini';

const valid = {
  title: 'Masala Omelet',
  description: 'Spicy two-egg omelet',
  servings: 2,
  prepTimeMin: 5,
  cookTimeMin: 7,
  cuisine: 'Indian',
  course: 'breakfast' as const,
  dietTags: ['vegetarian', 'high-protein'],
  ingredients: [
    { name: 'eggs', qty: 2, unit: 'piece', prep: null, group: undefined },
    { name: 'onion', qty: 0.5, unit: 'cup' },
  ],
  steps: [
    { index: 1, text: 'Whisk eggs with salt.', timerSec: undefined, expectedState: 'frothy yellow mix' },
    { index: 2, text: 'Cook on medium flame until set.', startSec: 45, endSec: 130 },
  ],
  isRecipe: true,
  confidence: 0.92,
  sourceAttribution: { platform: 'youtube', author: 'Test Chef', originalUrl: 'https://youtube.com/watch?v=x', thumbnailUrl: 'https://img.example/t.jpg' },
};

describe('mapExtraction', () => {
  it('maps the full canonical shape', () => {
    const r = mapExtraction(valid as never);
    expect(r.title).toBe('Masala Omelet');
    expect(r.ingredients[0]).toEqual({ name: 'eggs', qty: 2, unit: 'piece', group: undefined });
    expect(r.steps[1]?.startSec).toBe(45);
    expect(r.thumbnailUrl).toContain('img.example');
    expect(r.confidence).toBeCloseTo(0.92);
  });

  it('fills nulls for missing optionals', () => {
    const minimal = { ...valid, servings: undefined, cuisine: undefined, sourceAttribution: undefined };
    const r = mapExtraction(minimal as never);
    expect(r.servings).toBeNull();
    expect(r.cuisine).toBeNull();
    expect(r.thumbnailUrl).toBeNull();
  });
});
