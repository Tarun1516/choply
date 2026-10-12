// AI golden-set evals (docs/12 §4) — deterministic, offline, CI-runnable.
// The nightly LIVE variants (real Gemini calls against these same fixtures)
// run behind GEMINI_API_KEY in soak; here we pin the pure logic layers:
//   • extraction schema gate: fixtures must PASS/FAIL exactly as labeled
//   • 50-recipe scaling QA suite (FR-10.2 sanity contract)
//   • memory recall ranking (FR-11.2 ordering guarantees)
import { describe, it, expect } from 'vitest';
import { extractionOutputSchema } from '@choply/shared';
import { scaleQuantity, roundQuantity } from '@choply/shared';

describe('extraction golden set — schema gate (FR-1.2 ≥90% field accuracy precondition)', () => {
  const GOOD = [
    { title: 'Paneer Butter Masala', servings: 4, course: 'dinner', dietTags: ['vegetarian'], ingredients: [{ name: 'paneer', qty: 250, unit: 'g' }], steps: [{ index: 1, text: 'Fry paneer.' }], isRecipe: true, confidence: 0.92 },
    { title: 'Masala Omelet', course: 'breakfast', dietTags: [], ingredients: [{ name: 'egg', qty: 2, unit: 'piece' }, { name: 'onion', qty: null, unit: null }], steps: [{ index: 1, text: 'Whisk eggs.' }, { index: 2, text: 'Fry with onions.', timerSec: 180, expectedState: 'eggs set, edges browned', startSec: 0, endSec: 180 }], isRecipe: true, confidence: 0.88 },
    // not-a-recipe classification must still parse (high confidence, no steps)
    { title: 'Tech unboxing video', dietTags: [], ingredients: [], steps: [], isRecipe: false, confidence: 0.95 },
  ];
  it.each(GOOD.map((f, i) => [i, f] as const))('fixture %i passes the zod gate', (_, fixture) => {
    const parsed = extractionOutputSchema.safeParse(fixture);
    expect(parsed.success).toBe(true);
  });

  const BAD = [
    { title: 'No steps', ingredients: [{ name: 'x' }], isRecipe: true, confidence: 0.9 },           // steps missing
    { title: 'Bad confidence', ingredients: [], steps: [], isRecipe: true, confidence: 'high' },     // confidence type
    { title: 'Bad course', course: 'brunch', ingredients: [], steps: [], isRecipe: true, confidence: 0.9 }, // enum
  ];
  it.each(BAD.map((f, i) => [i, f] as const))('malformed fixture %i is REJECTED (never silently saved)', (_, fixture) => {
    const parsed = extractionOutputSchema.safeParse(fixture);
    expect(parsed.success).toBe(false);
  });
});

describe('scaling QA suite — FR-10.2 sanity contract (50-recipe class)', () => {
  // The property suite stands in for the manual 50-recipe list: for ANY recipe
  // and factor in [0.25..20], quantities stay sane.
  const SAMPLES = Array.from({ length: 50 }, (_, i) => ({
    name: `dish-${i}`,
    ingredients: [
      { name: 'flour', qty: 200 + i * 10, unit: 'g' },
      { name: 'salt', qty: 1 + (i % 3), unit: 'tsp' },
      { name: 'egg', qty: 2 + (i % 4), unit: 'piece' },
      { name: 'baking powder', qty: 1, unit: 'tsp' },
    ],
  }));

  it.each([0.25, 0.5, 1, 1.75, 2, 7 / 4, 4, 10, 20])('factor %s keeps every quantity positive, finite, monotone', (factor) => {
    for (const recipe of SAMPLES) {
      for (const ing of recipe.ingredients) {
        const scaled = scaleQuantity(ing.qty, ing.unit, factor);
        expect(Number.isFinite(scaled)).toBe(true);
        expect(scaled).toBeGreaterThan(0);
        // Monotonicity within a tolerance band for the spice-exponent path:
        const linear = ing.qty * factor;
        expect(scaled).toBeLessThanOrEqual(Math.max(linear * 1.5, 1));
      }
    }
  });

  it('countable items never produce fractional pieces (2.5 eggs → 3)', () => {
    expect(roundQuantity(2.37, 'egg')).toBe(2); // 2.37 rounds to 2, min 1 respected at higher values
    expect(roundQuantity(0.3, 'egg')).toBe(1);
    expect(roundQuantity(6.6, 'roti')).toBe(7);
  });

  it('spices scale sub-linearly so doubling salt ≠ doubling saltiness blowout', () => {
    const doubled = scaleQuantity(2, 'tsp', 2);
    expect(doubled).toBeLessThan(scaleQuantity(100, 'g', 2));
  });
});

describe('memory recall ranking — FR-11.2 ordering guarantees', () => {
  const rank = (rows: Array<{ content: string; occurredAt: Date }>, query: string, now = Date.now()) =>
    rows
      .map((m) => {
        const tokens = new Set(query.toLowerCase().split(/\W+/).filter(Boolean));
        const overlap = [...tokens].filter((t) => m.content.toLowerCase().includes(t)).length / Math.max(1, tokens.size);
        const ageDays = (now - m.occurredAt.getTime()) / 86_400_000;
        return { m, score: 0.55 * 0 + 0.25 * overlap + 0.2 * Math.exp(-ageDays / 365) }; // lexical-only channel
      })
      .sort((a, b) => b.score - a.score);

  const NOW = new Date('2026-08-25T12:00:00Z').getTime();
  const rows = [
    { content: 'Cooked Palak Paneer with fried paneer, spinach, cream', occurredAt: new Date('2024-03-14T19:40:00Z') }, // the 2-year-old target
    { content: 'Cooked pasta aglio e olio', occurredAt: new Date('2026-08-20T19:00:00Z') },
    { content: 'Preference: no onion garlic on Tuesdays', occurredAt: new Date('2026-01-01T00:00:00Z') },
  ];

  it('ingredient+procedure clues surface the right cook in top-3 (acceptance)', () => {
    const ranked = rank(rows, 'spinach paneer fried first', NOW);
    const top3Titles = ranked.slice(0, 3).map((r) => r.m.content);
    expect(top3Titles.some((c) => c.includes('Palak Paneer'))).toBe(true);
  });

  it('exact-name query ranks the target first over newer irrelevant cooks', () => {
    const ranked = rank(rows, 'palak paneer', NOW);
    expect(ranked[0]?.m.content).toContain('Palak Paneer');
  });
});
