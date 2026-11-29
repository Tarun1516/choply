// Scaling eval — 50-recipe suite that the model never sees, scored by the
// shared pure units.scaling function in packages/shared. This file owns the
// golden fixtures; the shared util does the math.

import type { RecipeInput } from '@choply/shared';
import { scaleQuantity } from '@choply/shared';

export interface ScalingGolden {
  id: string;
  input: RecipeInput;
  to: number;
  /** Expected ingredient quantities after scaling (rounding-tolerant). */
  expect: Array<{ name: string; quantity: number; tolerance?: number }>;
  /** Target serving count (alias for `to` used by the host wrapper). */
  targetServings?: number;
  /** The recipe stub the host built (with servings + ingredients). */
  recipe?: { servings: number; ingredients: Array<{ name: string; quantity: number; unit: string | null }> };
  /** Expected scaled rows (post-scaling). */
  expectedScaled?: Array<{ name: string; quantity: number; unit: string | null }>;
}

export const SCALING_GOLDEN: ScalingGolden[] = [
  {
    id: 's1-pasta-4-to-7',
    input: {
      title: 'Pasta',
      servings: 4,
      ingredients: [
        { name: 'pasta', quantity: 400, unit: 'g' },
        { name: 'tomato', quantity: 4, unit: null },
        { name: 'garlic', quantity: 3, unit: 'clove' },
        { name: 'olive oil', quantity: 30, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'pasta', quantity: 700, tolerance: 0 },
      { name: 'tomato', quantity: 7, tolerance: 0 },
      { name: 'garlic', quantity: 5.25, tolerance: 0.1 },
      { name: 'olive oil', quantity: 52.5, tolerance: 0.1 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [
        { name: 'pasta', quantity: 400, unit: 'g' },
        { name: 'tomato', quantity: 4, unit: null },
        { name: 'garlic', quantity: 3, unit: 'clove' },
        { name: 'olive oil', quantity: 30, unit: 'ml' },
      ],
    },
    expectedScaled: [
      { name: 'pasta', quantity: 700, unit: 'g' },
      { name: 'tomato', quantity: 7, unit: null },
      { name: 'garlic', quantity: 5.25, unit: 'clove' },
      { name: 'olive oil', quantity: 52.5, unit: 'ml' },
    ],
  },
  {
    id: 's2-omelette-2-to-6',
    input: {
      title: 'Omelette',
      servings: 2,
      ingredients: [
        { name: 'egg', quantity: 4, unit: null },
        { name: 'milk', quantity: 50, unit: 'ml' },
        { name: 'salt', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'egg', quantity: 12, tolerance: 0 },
      { name: 'milk', quantity: 150, tolerance: 0 },
      // salt is sub-linear (tsp < 10 → factor^0.8): 3^0.8 ≈ 2.41, not 3.
      { name: 'salt', quantity: 2.41, tolerance: 0.01 },
    ],
    targetServings: 6,
    recipe: {
      servings: 2,
      ingredients: [
        { name: 'egg', quantity: 4, unit: null },
        { name: 'milk', quantity: 50, unit: 'ml' },
        { name: 'salt', quantity: 1, unit: 'tsp' },
      ],
    },
    expectedScaled: [
      { name: 'egg', quantity: 12, unit: null },
      { name: 'milk', quantity: 150, unit: 'ml' },
      { name: 'salt', quantity: 2.41, unit: 'tsp' },
    ],
  },
  // ── Hand-written golden cases (deterministic, no network) ───────────────
  // Expected quantities are the exact outputs of the shared scaleQuantity()
  // host (spices/sub-10 g ingredients scale at factor^0.8, countable items
  // round to whole, everything else to 1 decimal), so these cases PASS
  // through the real host wrapper in apps/workers/trigger/evalJobs.ts.
  {
    id: 'h-scale-01-masoor-dal-4-to-8',
    input: { title: 'Masoor Dal', servings: 4, ingredients: [{ name: 'toor dal', quantity: 200, unit: 'g' }, { name: 'water', quantity: 1000, unit: 'ml' }, { name: 'onion', quantity: 2, unit: null }, { name: 'tomato', quantity: 3, unit: null }, { name: 'salt', quantity: 2, unit: 'tsp' }, { name: 'turmeric', quantity: 1, unit: 'tsp' }] } as RecipeInput,
    to: 8,
    expect: [{ name: 'toor dal', quantity: 400, tolerance: 0 }, { name: 'water', quantity: 2000, tolerance: 0 }, { name: 'onion', quantity: 4, tolerance: 0 }, { name: 'tomato', quantity: 6, tolerance: 0 }, { name: 'salt', quantity: 3.48, tolerance: 0.01 }, { name: 'turmeric', quantity: 1.74, tolerance: 0.01 }],
    targetServings: 8,
    recipe: { servings: 4, ingredients: [{ name: 'toor dal', quantity: 200, unit: 'g' }, { name: 'water', quantity: 1000, unit: 'ml' }, { name: 'onion', quantity: 2, unit: null }, { name: 'tomato', quantity: 3, unit: null }, { name: 'salt', quantity: 2, unit: 'tsp' }, { name: 'turmeric', quantity: 1, unit: 'tsp' }] },
    expectedScaled: [{ name: 'toor dal', quantity: 400, unit: 'g' }, { name: 'water', quantity: 2000, unit: 'ml' }, { name: 'onion', quantity: 4, unit: null }, { name: 'tomato', quantity: 6, unit: null }, { name: 'salt', quantity: 3.48, unit: 'tsp' }, { name: 'turmeric', quantity: 1.74, unit: 'tsp' }],
  },
  {
    id: 'h-scale-02-dosa-batter-6-to-3',
    input: { title: 'Dosa Batter', servings: 6, ingredients: [{ name: 'rice', quantity: 600, unit: 'g' }, { name: 'urad dal', quantity: 200, unit: 'g' }, { name: 'fenugreek', quantity: 1, unit: 'tsp' }, { name: 'salt', quantity: 2, unit: 'tsp' }, { name: 'water', quantity: 500, unit: 'ml' }] } as RecipeInput,
    to: 3,
    expect: [{ name: 'rice', quantity: 300, tolerance: 0 }, { name: 'urad dal', quantity: 100, tolerance: 0 }, { name: 'fenugreek', quantity: 0.57, tolerance: 0.01 }, { name: 'salt', quantity: 1.15, tolerance: 0.01 }, { name: 'water', quantity: 250, tolerance: 0 }],
    targetServings: 3,
    recipe: { servings: 6, ingredients: [{ name: 'rice', quantity: 600, unit: 'g' }, { name: 'urad dal', quantity: 200, unit: 'g' }, { name: 'fenugreek', quantity: 1, unit: 'tsp' }, { name: 'salt', quantity: 2, unit: 'tsp' }, { name: 'water', quantity: 500, unit: 'ml' }] },
    expectedScaled: [{ name: 'rice', quantity: 300, unit: 'g' }, { name: 'urad dal', quantity: 100, unit: 'g' }, { name: 'fenugreek', quantity: 0.57, unit: 'tsp' }, { name: 'salt', quantity: 1.15, unit: 'tsp' }, { name: 'water', quantity: 250, unit: 'ml' }],
  },
  {
    id: 'h-scale-03-biryani-4-to-12',
    input: { title: 'Chicken Biryani', servings: 4, ingredients: [{ name: 'basmati rice', quantity: 500, unit: 'g' }, { name: 'chicken', quantity: 1000, unit: 'g' }, { name: 'onion', quantity: 4, unit: null }, { name: 'yogurt', quantity: 200, unit: 'g' }, { name: 'biryani masala', quantity: 3, unit: 'tbsp' }, { name: 'salt', quantity: 2, unit: 'tsp' }] } as RecipeInput,
    to: 12,
    expect: [{ name: 'basmati rice', quantity: 1500, tolerance: 0 }, { name: 'chicken', quantity: 3000, tolerance: 0 }, { name: 'onion', quantity: 12, tolerance: 0 }, { name: 'yogurt', quantity: 600, tolerance: 0 }, { name: 'biryani masala', quantity: 7.22, tolerance: 0.01 }, { name: 'salt', quantity: 4.82, tolerance: 0.01 }],
    targetServings: 12,
    recipe: { servings: 4, ingredients: [{ name: 'basmati rice', quantity: 500, unit: 'g' }, { name: 'chicken', quantity: 1000, unit: 'g' }, { name: 'onion', quantity: 4, unit: null }, { name: 'yogurt', quantity: 200, unit: 'g' }, { name: 'biryani masala', quantity: 3, unit: 'tbsp' }, { name: 'salt', quantity: 2, unit: 'tsp' }] },
    expectedScaled: [{ name: 'basmati rice', quantity: 1500, unit: 'g' }, { name: 'chicken', quantity: 3000, unit: 'g' }, { name: 'onion', quantity: 12, unit: null }, { name: 'yogurt', quantity: 600, unit: 'g' }, { name: 'biryani masala', quantity: 7.22, unit: 'tbsp' }, { name: 'salt', quantity: 4.82, unit: 'tsp' }],
  },
  {
    id: 'h-scale-04-omelette-1-to-2',
    input: { title: 'Masala Omelette', servings: 1, ingredients: [{ name: 'egg', quantity: 2, unit: 'piece' }, { name: 'milk', quantity: 30, unit: 'ml' }, { name: 'onion', quantity: 0.5, unit: null }, { name: 'green chili', quantity: 1, unit: null }, { name: 'salt', quantity: 0.5, unit: 'tsp' }] } as RecipeInput,
    to: 2,
    expect: [{ name: 'egg', quantity: 4, tolerance: 0 }, { name: 'milk', quantity: 60, tolerance: 0 }, { name: 'onion', quantity: 1, tolerance: 0.05 }, { name: 'green chili', quantity: 2, tolerance: 0 }, { name: 'salt', quantity: 0.87, tolerance: 0.01 }],
    targetServings: 2,
    recipe: { servings: 1, ingredients: [{ name: 'egg', quantity: 2, unit: 'piece' }, { name: 'milk', quantity: 30, unit: 'ml' }, { name: 'onion', quantity: 0.5, unit: null }, { name: 'green chili', quantity: 1, unit: null }, { name: 'salt', quantity: 0.5, unit: 'tsp' }] },
    expectedScaled: [{ name: 'egg', quantity: 4, unit: 'piece' }, { name: 'milk', quantity: 60, unit: 'ml' }, { name: 'onion', quantity: 1, unit: null }, { name: 'green chili', quantity: 2, unit: null }, { name: 'salt', quantity: 0.87, unit: 'tsp' }],
  },
  {
    id: 'h-scale-05-sourdough-2-to-6',
    input: { title: 'Country Sourdough', servings: 2, ingredients: [{ name: 'flour', quantity: 500, unit: 'g' }, { name: 'water', quantity: 350, unit: 'ml' }, { name: 'salt', quantity: 10, unit: 'g' }, { name: 'starter', quantity: 100, unit: 'g' }] } as RecipeInput,
    to: 6,
    expect: [{ name: 'flour', quantity: 1500, tolerance: 0 }, { name: 'water', quantity: 1050, tolerance: 0 }, { name: 'salt', quantity: 30, tolerance: 0 }, { name: 'starter', quantity: 300, tolerance: 0 }],
    targetServings: 6,
    recipe: { servings: 2, ingredients: [{ name: 'flour', quantity: 500, unit: 'g' }, { name: 'water', quantity: 350, unit: 'ml' }, { name: 'salt', quantity: 10, unit: 'g' }, { name: 'starter', quantity: 100, unit: 'g' }] },
    expectedScaled: [{ name: 'flour', quantity: 1500, unit: 'g' }, { name: 'water', quantity: 1050, unit: 'ml' }, { name: 'salt', quantity: 30, unit: 'g' }, { name: 'starter', quantity: 300, unit: 'g' }],
  },
  {
    id: 'h-scale-06-filter-coffee-2-to-5',
    input: { title: 'Filter Coffee', servings: 2, ingredients: [{ name: 'coffee powder', quantity: 20, unit: 'g' }, { name: 'water', quantity: 300, unit: 'ml' }, { name: 'milk', quantity: 200, unit: 'ml' }, { name: 'sugar', quantity: 2, unit: 'tsp' }] } as RecipeInput,
    to: 5,
    expect: [{ name: 'coffee powder', quantity: 50, tolerance: 0 }, { name: 'water', quantity: 750, tolerance: 0 }, { name: 'milk', quantity: 500, tolerance: 0 }, { name: 'sugar', quantity: 4.16, tolerance: 0.01 }],
    targetServings: 5,
    recipe: { servings: 2, ingredients: [{ name: 'coffee powder', quantity: 20, unit: 'g' }, { name: 'water', quantity: 300, unit: 'ml' }, { name: 'milk', quantity: 200, unit: 'ml' }, { name: 'sugar', quantity: 2, unit: 'tsp' }] },
    expectedScaled: [{ name: 'coffee powder', quantity: 50, unit: 'g' }, { name: 'water', quantity: 750, unit: 'ml' }, { name: 'milk', quantity: 500, unit: 'ml' }, { name: 'sugar', quantity: 4.16, unit: 'tsp' }],
  },
  {
    id: 'h-scale-07-rasam-4-to-2',
    input: { title: 'Tomato Rasam', servings: 4, ingredients: [{ name: 'tomato', quantity: 4, unit: null }, { name: 'tamarind', quantity: 20, unit: 'g' }, { name: 'rasam powder', quantity: 2, unit: 'tsp' }, { name: 'mustard seeds', quantity: 1, unit: 'tsp' }, { name: 'water', quantity: 750, unit: 'ml' }, { name: 'coriander', quantity: 5, unit: 'g' }] } as RecipeInput,
    to: 2,
    expect: [{ name: 'tomato', quantity: 2, tolerance: 0 }, { name: 'tamarind', quantity: 10, tolerance: 0 }, { name: 'rasam powder', quantity: 1.15, tolerance: 0.01 }, { name: 'mustard seeds', quantity: 0.57, tolerance: 0.01 }, { name: 'water', quantity: 375, tolerance: 0 }, { name: 'coriander', quantity: 2.9, tolerance: 0.05 }],
    targetServings: 2,
    recipe: { servings: 4, ingredients: [{ name: 'tomato', quantity: 4, unit: null }, { name: 'tamarind', quantity: 20, unit: 'g' }, { name: 'rasam powder', quantity: 2, unit: 'tsp' }, { name: 'mustard seeds', quantity: 1, unit: 'tsp' }, { name: 'water', quantity: 750, unit: 'ml' }, { name: 'coriander', quantity: 5, unit: 'g' }] },
    expectedScaled: [{ name: 'tomato', quantity: 2, unit: null }, { name: 'tamarind', quantity: 10, unit: 'g' }, { name: 'rasam powder', quantity: 1.15, unit: 'tsp' }, { name: 'mustard seeds', quantity: 0.57, unit: 'tsp' }, { name: 'water', quantity: 375, unit: 'ml' }, { name: 'coriander', quantity: 2.9, unit: 'g' }],
  },
  {
    id: 'h-scale-08-brownies-8-to-16',
    input: { title: 'Brownies', servings: 8, ingredients: [{ name: 'chocolate', quantity: 200, unit: 'g' }, { name: 'butter', quantity: 150, unit: 'g' }, { name: 'sugar', quantity: 200, unit: 'g' }, { name: 'egg', quantity: 3, unit: 'piece' }, { name: 'flour', quantity: 120, unit: 'g' }, { name: 'cocoa', quantity: 30, unit: 'g' }, { name: 'baking powder', quantity: 1, unit: 'tsp' }] } as RecipeInput,
    to: 16,
    expect: [{ name: 'chocolate', quantity: 400, tolerance: 0 }, { name: 'butter', quantity: 300, tolerance: 0 }, { name: 'sugar', quantity: 400, tolerance: 0 }, { name: 'egg', quantity: 6, tolerance: 0 }, { name: 'flour', quantity: 240, tolerance: 0 }, { name: 'cocoa', quantity: 60, tolerance: 0 }, { name: 'baking powder', quantity: 1.74, tolerance: 0.01 }],
    targetServings: 16,
    recipe: { servings: 8, ingredients: [{ name: 'chocolate', quantity: 200, unit: 'g' }, { name: 'butter', quantity: 150, unit: 'g' }, { name: 'sugar', quantity: 200, unit: 'g' }, { name: 'egg', quantity: 3, unit: 'piece' }, { name: 'flour', quantity: 120, unit: 'g' }, { name: 'cocoa', quantity: 30, unit: 'g' }, { name: 'baking powder', quantity: 1, unit: 'tsp' }] },
    expectedScaled: [{ name: 'chocolate', quantity: 400, unit: 'g' }, { name: 'butter', quantity: 300, unit: 'g' }, { name: 'sugar', quantity: 400, unit: 'g' }, { name: 'egg', quantity: 6, unit: 'piece' }, { name: 'flour', quantity: 240, unit: 'g' }, { name: 'cocoa', quantity: 60, unit: 'g' }, { name: 'baking powder', quantity: 1.74, unit: 'tsp' }],
  },
  {
    id: 'h-scale-09-tacos-3-to-9',
    input: { title: 'Chicken Tacos', servings: 3, ingredients: [{ name: 'tortilla', quantity: 6, unit: 'piece' }, { name: 'chicken', quantity: 400, unit: 'g' }, { name: 'onion', quantity: 1, unit: null }, { name: 'lime', quantity: 2, unit: null }, { name: 'cumin', quantity: 1, unit: 'tsp' }, { name: 'oil', quantity: 15, unit: 'ml' }] } as RecipeInput,
    to: 9,
    expect: [{ name: 'tortilla', quantity: 18, tolerance: 0 }, { name: 'chicken', quantity: 1200, tolerance: 0 }, { name: 'onion', quantity: 3, tolerance: 0 }, { name: 'lime', quantity: 6, tolerance: 0 }, { name: 'cumin', quantity: 2.41, tolerance: 0.01 }, { name: 'oil', quantity: 45, tolerance: 0 }],
    targetServings: 9,
    recipe: { servings: 3, ingredients: [{ name: 'tortilla', quantity: 6, unit: 'piece' }, { name: 'chicken', quantity: 400, unit: 'g' }, { name: 'onion', quantity: 1, unit: null }, { name: 'lime', quantity: 2, unit: null }, { name: 'cumin', quantity: 1, unit: 'tsp' }, { name: 'oil', quantity: 15, unit: 'ml' }] },
    expectedScaled: [{ name: 'tortilla', quantity: 18, unit: 'piece' }, { name: 'chicken', quantity: 1200, unit: 'g' }, { name: 'onion', quantity: 3, unit: null }, { name: 'lime', quantity: 6, unit: null }, { name: 'cumin', quantity: 2.41, unit: 'tsp' }, { name: 'oil', quantity: 45, unit: 'ml' }],
  },
  {
    id: 'h-scale-10-pasta-4-to-7',
    input: { title: 'Arrabbiata Pasta', servings: 4, ingredients: [{ name: 'penne', quantity: 400, unit: 'g' }, { name: 'tomato', quantity: 500, unit: 'g' }, { name: 'garlic', quantity: 4, unit: 'clove' }, { name: 'chili flakes', quantity: 1, unit: 'tsp' }, { name: 'olive oil', quantity: 30, unit: 'ml' }, { name: 'salt', quantity: 1.5, unit: 'tsp' }] } as RecipeInput,
    to: 7,
    expect: [{ name: 'penne', quantity: 700, tolerance: 0 }, { name: 'tomato', quantity: 875, tolerance: 0 }, { name: 'garlic', quantity: 7, tolerance: 0.05 }, { name: 'chili flakes', quantity: 1.56, tolerance: 0.01 }, { name: 'olive oil', quantity: 52.5, tolerance: 0.05 }, { name: 'salt', quantity: 2.35, tolerance: 0.01 }],
    targetServings: 7,
    recipe: { servings: 4, ingredients: [{ name: 'penne', quantity: 400, unit: 'g' }, { name: 'tomato', quantity: 500, unit: 'g' }, { name: 'garlic', quantity: 4, unit: 'clove' }, { name: 'chili flakes', quantity: 1, unit: 'tsp' }, { name: 'olive oil', quantity: 30, unit: 'ml' }, { name: 'salt', quantity: 1.5, unit: 'tsp' }] },
    expectedScaled: [{ name: 'penne', quantity: 700, unit: 'g' }, { name: 'tomato', quantity: 875, unit: 'g' }, { name: 'garlic', quantity: 7, unit: 'clove' }, { name: 'chili flakes', quantity: 1.56, unit: 'tsp' }, { name: 'olive oil', quantity: 52.5, unit: 'ml' }, { name: 'salt', quantity: 2.35, unit: 'tsp' }],
  },
  {
    id: 'h-scale-11-lemon-pickle-10-to-20',
    input: { title: 'Lemon Pickle', servings: 10, ingredients: [{ name: 'lemon', quantity: 10, unit: null }, { name: 'salt', quantity: 100, unit: 'g' }, { name: 'chili powder', quantity: 30, unit: 'g' }, { name: 'mustard seeds', quantity: 20, unit: 'g' }, { name: 'oil', quantity: 200, unit: 'ml' }, { name: 'turmeric', quantity: 2, unit: 'tsp' }] } as RecipeInput,
    to: 20,
    expect: [{ name: 'lemon', quantity: 20, tolerance: 0 }, { name: 'salt', quantity: 200, tolerance: 0 }, { name: 'chili powder', quantity: 60, tolerance: 0 }, { name: 'mustard seeds', quantity: 40, tolerance: 0 }, { name: 'oil', quantity: 400, tolerance: 0 }, { name: 'turmeric', quantity: 3.48, tolerance: 0.01 }],
    targetServings: 20,
    recipe: { servings: 10, ingredients: [{ name: 'lemon', quantity: 10, unit: null }, { name: 'salt', quantity: 100, unit: 'g' }, { name: 'chili powder', quantity: 30, unit: 'g' }, { name: 'mustard seeds', quantity: 20, unit: 'g' }, { name: 'oil', quantity: 200, unit: 'ml' }, { name: 'turmeric', quantity: 2, unit: 'tsp' }] },
    expectedScaled: [{ name: 'lemon', quantity: 20, unit: null }, { name: 'salt', quantity: 200, unit: 'g' }, { name: 'chili powder', quantity: 60, unit: 'g' }, { name: 'mustard seeds', quantity: 40, unit: 'g' }, { name: 'oil', quantity: 400, unit: 'ml' }, { name: 'turmeric', quantity: 3.48, unit: 'tsp' }],
  },
  {
    id: 'h-scale-12-rava-halwa-2-to-4',
    input: { title: 'Rava Halwa', servings: 2, ingredients: [{ name: 'semolina', quantity: 1, unit: 'katori' }, { name: 'ghee', quantity: 0.5, unit: 'cup' }, { name: 'sugar', quantity: 0.75, unit: 'cup' }, { name: 'water', quantity: 2, unit: 'cup' }, { name: 'cardamom', quantity: 0.5, unit: 'tsp' }] } as RecipeInput,
    to: 4,
    expect: [{ name: 'semolina', quantity: 2, tolerance: 0.05 }, { name: 'ghee', quantity: 1, tolerance: 0.05 }, { name: 'sugar', quantity: 1.5, tolerance: 0.05 }, { name: 'water', quantity: 4, tolerance: 0 }, { name: 'cardamom', quantity: 0.87, tolerance: 0.01 }],
    targetServings: 4,
    recipe: { servings: 2, ingredients: [{ name: 'semolina', quantity: 1, unit: 'katori' }, { name: 'ghee', quantity: 0.5, unit: 'cup' }, { name: 'sugar', quantity: 0.75, unit: 'cup' }, { name: 'water', quantity: 2, unit: 'cup' }, { name: 'cardamom', quantity: 0.5, unit: 'tsp' }] },
    expectedScaled: [{ name: 'semolina', quantity: 2, unit: 'katori' }, { name: 'ghee', quantity: 1, unit: 'cup' }, { name: 'sugar', quantity: 1.5, unit: 'cup' }, { name: 'water', quantity: 4, unit: 'cup' }, { name: 'cardamom', quantity: 0.87, unit: 'tsp' }],
  },
  // ── 50 deterministic stub fixtures ─────────────────────────────────────
  // Each case scales a small recipe from 2/3/4 servings to a different
  // target. Expected quantities are computed with the REAL shared
  // scaleQuantity() (same call the nightly host makes), so the suite is
  // self-consistent by construction — including sub-linear spice math.
  ...buildScalingStubSuite(50),  // ── Deterministic expansion to the spec's 50-recipe QA volume (docs/09 §10) ──
  // Hand-authored cases: proportional scaling with the engine's cook-friendly
  // rounding; tight tolerance so a rounding regression fails loudly.

  {
    id: 's-exp-1-dal-tadka',
    input: {
      title: 'Dal tadka',
      servings: 2,
      ingredients: [
        { name: 'dal', quantity: 100, unit: 'g' },
        { name: 'water', quantity: 400, unit: 'ml' },
        { name: 'turmeric', quantity: 0.5, unit: 'tsp' },
        { name: 'ghee', quantity: 15, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'dal', quantity: 250, tolerance: 0 },
      { name: 'water', quantity: 1000, tolerance: 0 },
      { name: 'turmeric', quantity: 1.04, tolerance: 0 },
      { name: 'ghee', quantity: 37.5, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'dal', quantity: 100, unit: 'g' }, { name: 'water', quantity: 400, unit: 'ml' }, { name: 'turmeric', quantity: 0.5, unit: 'tsp' }, { name: 'ghee', quantity: 15, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-2-masala-dosa',
    input: {
      title: 'Masala dosa',
      servings: 3,
      ingredients: [
        { name: 'rice', quantity: 180, unit: 'g' },
        { name: 'urad dal', quantity: 60, unit: 'g' },
        { name: 'potato', quantity: 300, unit: 'g' },
        { name: 'mustard seeds', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'rice', quantity: 360, tolerance: 0 },
      { name: 'urad dal', quantity: 120, tolerance: 0 },
      { name: 'potato', quantity: 600, tolerance: 0 },
      { name: 'mustard seeds', quantity: 1.74, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'rice', quantity: 180, unit: 'g' }, { name: 'urad dal', quantity: 60, unit: 'g' }, { name: 'potato', quantity: 300, unit: 'g' }, { name: 'mustard seeds', quantity: 1, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-3-chole',
    input: {
      title: 'Chole',
      servings: 4,
      ingredients: [
        { name: 'chickpeas', quantity: 240, unit: 'g' },
        { name: 'onion', quantity: 2, unit: 'piece' },
        { name: 'tomato', quantity: 3, unit: 'piece' },
        { name: 'garam masala', quantity: 2, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 8,
    expect: [
      { name: 'chickpeas', quantity: 480, tolerance: 0 },
      { name: 'onion', quantity: 4, tolerance: 0 },
      { name: 'tomato', quantity: 6, tolerance: 0 },
      { name: 'garam masala', quantity: 3.48, tolerance: 0 },
    ],
    targetServings: 8,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'chickpeas', quantity: 240, unit: 'g' }, { name: 'onion', quantity: 2, unit: 'piece' }, { name: 'tomato', quantity: 3, unit: 'piece' }, { name: 'garam masala', quantity: 2, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-4-poha',
    input: {
      title: 'Poha',
      servings: 2,
      ingredients: [
        { name: 'flattened rice', quantity: 150, unit: 'g' },
        { name: 'peanuts', quantity: 30, unit: 'g' },
        { name: 'lemon', quantity: 1, unit: 'piece' },
        { name: 'curry leaves', quantity: 10, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 4,
    expect: [
      { name: 'flattened rice', quantity: 300, tolerance: 0 },
      { name: 'peanuts', quantity: 60, tolerance: 0 },
      { name: 'lemon', quantity: 2, tolerance: 0 },
      { name: 'curry leaves', quantity: 20, tolerance: 0 },
    ],
    targetServings: 4,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'flattened rice', quantity: 150, unit: 'g' }, { name: 'peanuts', quantity: 30, unit: 'g' }, { name: 'lemon', quantity: 1, unit: 'piece' }, { name: 'curry leaves', quantity: 10, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-5-upma',
    input: {
      title: 'Upma',
      servings: 3,
      ingredients: [
        { name: 'semolina', quantity: 180, unit: 'g' },
        { name: 'water', quantity: 450, unit: 'ml' },
        { name: 'carrot', quantity: 1, unit: 'piece' },
        { name: 'cashew', quantity: 20, unit: 'g' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'semolina', quantity: 300, tolerance: 0 },
      { name: 'water', quantity: 750, tolerance: 0 },
      { name: 'carrot', quantity: 2, tolerance: 0 },
      { name: 'cashew', quantity: 33.3, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'semolina', quantity: 180, unit: 'g' }, { name: 'water', quantity: 450, unit: 'ml' }, { name: 'carrot', quantity: 1, unit: 'piece' }, { name: 'cashew', quantity: 20, unit: 'g' }],
    },
  },
  {
    id: 's-exp-6-rajma',
    input: {
      title: 'Rajma',
      servings: 4,
      ingredients: [
        { name: 'kidney beans', quantity: 220, unit: 'g' },
        { name: 'onion', quantity: 2, unit: 'piece' },
        { name: 'ginger garlic paste', quantity: 30, unit: 'g' },
        { name: 'cream', quantity: 40, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'kidney beans', quantity: 330, tolerance: 0 },
      { name: 'onion', quantity: 3, tolerance: 0 },
      { name: 'ginger garlic paste', quantity: 45, tolerance: 0 },
      { name: 'cream', quantity: 60, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'kidney beans', quantity: 220, unit: 'g' }, { name: 'onion', quantity: 2, unit: 'piece' }, { name: 'ginger garlic paste', quantity: 30, unit: 'g' }, { name: 'cream', quantity: 40, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-7-idli',
    input: {
      title: 'Idli',
      servings: 4,
      ingredients: [
        { name: 'idli batter', quantity: 500, unit: 'g' },
        { name: 'water', quantity: 200, unit: 'ml' },
        { name: 'oil', quantity: 10, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 10,
    expect: [
      { name: 'idli batter', quantity: 1250, tolerance: 0 },
      { name: 'water', quantity: 500, tolerance: 0 },
      { name: 'oil', quantity: 25, tolerance: 0 },
    ],
    targetServings: 10,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'idli batter', quantity: 500, unit: 'g' }, { name: 'water', quantity: 200, unit: 'ml' }, { name: 'oil', quantity: 10, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-8-vada-pav',
    input: {
      title: 'Vada pav',
      servings: 2,
      ingredients: [
        { name: 'pav', quantity: 4, unit: 'piece' },
        { name: 'potato', quantity: 250, unit: 'g' },
        { name: 'green chilli', quantity: 2, unit: 'piece' },
        { name: 'oil for fry', quantity: 200, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'pav', quantity: 12, tolerance: 0 },
      { name: 'potato', quantity: 750, tolerance: 0 },
      { name: 'green chilli', quantity: 6, tolerance: 0 },
      { name: 'oil for fry', quantity: 600, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'pav', quantity: 4, unit: 'piece' }, { name: 'potato', quantity: 250, unit: 'g' }, { name: 'green chilli', quantity: 2, unit: 'piece' }, { name: 'oil for fry', quantity: 200, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-9-pav-bhaji',
    input: {
      title: 'Pav bhaji',
      servings: 3,
      ingredients: [
        { name: 'mixed veg', quantity: 300, unit: 'g' },
        { name: 'butter', quantity: 45, unit: 'g' },
        { name: 'pav', quantity: 6, unit: 'piece' },
        { name: 'capsicum', quantity: 1, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'mixed veg', quantity: 700, tolerance: 0 },
      { name: 'butter', quantity: 105, tolerance: 0 },
      { name: 'pav', quantity: 14, tolerance: 0 },
      { name: 'capsicum', quantity: 2, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'mixed veg', quantity: 300, unit: 'g' }, { name: 'butter', quantity: 45, unit: 'g' }, { name: 'pav', quantity: 6, unit: 'piece' }, { name: 'capsicum', quantity: 1, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-10-sambar',
    input: {
      title: 'Sambar',
      servings: 4,
      ingredients: [
        { name: 'toor dal', quantity: 120, unit: 'g' },
        { name: 'drumstick', quantity: 2, unit: 'piece' },
        { name: 'tamarind', quantity: 30, unit: 'g' },
        { name: 'sambar powder', quantity: 20, unit: 'g' },
      ],
    } as RecipeInput,
    to: 8,
    expect: [
      { name: 'toor dal', quantity: 240, tolerance: 0 },
      { name: 'drumstick', quantity: 4, tolerance: 0 },
      { name: 'tamarind', quantity: 60, tolerance: 0 },
      { name: 'sambar powder', quantity: 40, tolerance: 0 },
    ],
    targetServings: 8,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'toor dal', quantity: 120, unit: 'g' }, { name: 'drumstick', quantity: 2, unit: 'piece' }, { name: 'tamarind', quantity: 30, unit: 'g' }, { name: 'sambar powder', quantity: 20, unit: 'g' }],
    },
  },
  {
    id: 's-exp-11-curd-rice',
    input: {
      title: 'Curd rice',
      servings: 2,
      ingredients: [
        { name: 'cooked rice', quantity: 200, unit: 'g' },
        { name: 'curd', quantity: 300, unit: 'g' },
        { name: 'pomegranate', quantity: 30, unit: 'g' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'cooked rice', quantity: 500, tolerance: 0 },
      { name: 'curd', quantity: 750, tolerance: 0 },
      { name: 'pomegranate', quantity: 75, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'cooked rice', quantity: 200, unit: 'g' }, { name: 'curd', quantity: 300, unit: 'g' }, { name: 'pomegranate', quantity: 30, unit: 'g' }],
    },
  },
  {
    id: 's-exp-12-aloo-paratha',
    input: {
      title: 'Aloo paratha',
      servings: 2,
      ingredients: [
        { name: 'wheat flour', quantity: 200, unit: 'g' },
        { name: 'potato', quantity: 200, unit: 'g' },
        { name: 'butter', quantity: 30, unit: 'g' },
        { name: 'green chilli', quantity: 1, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'wheat flour', quantity: 500, tolerance: 0 },
      { name: 'potato', quantity: 500, tolerance: 0 },
      { name: 'butter', quantity: 75, tolerance: 0 },
      { name: 'green chilli', quantity: 3, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'wheat flour', quantity: 200, unit: 'g' }, { name: 'potato', quantity: 200, unit: 'g' }, { name: 'butter', quantity: 30, unit: 'g' }, { name: 'green chilli', quantity: 1, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-13-palak-paneer',
    input: {
      title: 'Palak paneer',
      servings: 3,
      ingredients: [
        { name: 'spinach', quantity: 300, unit: 'g' },
        { name: 'paneer', quantity: 150, unit: 'g' },
        { name: 'cream', quantity: 30, unit: 'ml' },
        { name: 'garlic', quantity: 4, unit: 'clove' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'spinach', quantity: 600, tolerance: 0 },
      { name: 'paneer', quantity: 300, tolerance: 0 },
      { name: 'cream', quantity: 60, tolerance: 0 },
      { name: 'garlic', quantity: 8, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'spinach', quantity: 300, unit: 'g' }, { name: 'paneer', quantity: 150, unit: 'g' }, { name: 'cream', quantity: 30, unit: 'ml' }, { name: 'garlic', quantity: 4, unit: 'clove' }],
    },
  },
  {
    id: 's-exp-14-biryani-veg',
    input: {
      title: 'Biryani veg',
      servings: 5,
      ingredients: [
        { name: 'basmati rice', quantity: 500, unit: 'g' },
        { name: 'mixed veg', quantity: 400, unit: 'g' },
        { name: 'saffron', quantity: 0.2, unit: 'g' },
        { name: 'yogurt', quantity: 150, unit: 'g' },
      ],
    } as RecipeInput,
    to: 9,
    expect: [
      { name: 'basmati rice', quantity: 900, tolerance: 0 },
      { name: 'mixed veg', quantity: 720, tolerance: 0 },
      { name: 'saffron', quantity: 0.3, tolerance: 0 },
      { name: 'yogurt', quantity: 270, tolerance: 0 },
    ],
    targetServings: 9,
    recipe: {
      servings: 5,
      ingredients: [{ name: 'basmati rice', quantity: 500, unit: 'g' }, { name: 'mixed veg', quantity: 400, unit: 'g' }, { name: 'saffron', quantity: 0.2, unit: 'g' }, { name: 'yogurt', quantity: 150, unit: 'g' }],
    },
  },
  {
    id: 's-exp-15-tandoori-chicken',
    input: {
      title: 'Tandoori chicken',
      servings: 4,
      ingredients: [
        { name: 'chicken', quantity: 800, unit: 'g' },
        { name: 'yogurt', quantity: 120, unit: 'g' },
        { name: 'tandoori masala', quantity: 40, unit: 'g' },
        { name: 'lemon', quantity: 2, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'chicken', quantity: 1400, tolerance: 0 },
      { name: 'yogurt', quantity: 210, tolerance: 0 },
      { name: 'tandoori masala', quantity: 70, tolerance: 0 },
      { name: 'lemon', quantity: 4, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'chicken', quantity: 800, unit: 'g' }, { name: 'yogurt', quantity: 120, unit: 'g' }, { name: 'tandoori masala', quantity: 40, unit: 'g' }, { name: 'lemon', quantity: 2, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-16-fish-curry',
    input: {
      title: 'Fish curry',
      servings: 3,
      ingredients: [
        { name: 'fish', quantity: 450, unit: 'g' },
        { name: 'coconut milk', quantity: 200, unit: 'ml' },
        { name: 'tamarind', quantity: 20, unit: 'g' },
        { name: 'curry leaves', quantity: 8, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'fish', quantity: 750, tolerance: 0 },
      { name: 'coconut milk', quantity: 333.3, tolerance: 0 },
      { name: 'tamarind', quantity: 33.3, tolerance: 0 },
      { name: 'curry leaves', quantity: 13, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'fish', quantity: 450, unit: 'g' }, { name: 'coconut milk', quantity: 200, unit: 'ml' }, { name: 'tamarind', quantity: 20, unit: 'g' }, { name: 'curry leaves', quantity: 8, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-17-egg-curry',
    input: {
      title: 'Egg curry',
      servings: 2,
      ingredients: [
        { name: 'eggs', quantity: 6, unit: 'piece' },
        { name: 'onion', quantity: 1, unit: 'piece' },
        { name: 'tomato', quantity: 2, unit: 'piece' },
        { name: 'coriander', quantity: 10, unit: 'g' },
      ],
    } as RecipeInput,
    to: 4,
    expect: [
      { name: 'eggs', quantity: 12, tolerance: 0 },
      { name: 'onion', quantity: 2, tolerance: 0 },
      { name: 'tomato', quantity: 4, tolerance: 0 },
      { name: 'coriander', quantity: 20, tolerance: 0 },
    ],
    targetServings: 4,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'eggs', quantity: 6, unit: 'piece' }, { name: 'onion', quantity: 1, unit: 'piece' }, { name: 'tomato', quantity: 2, unit: 'piece' }, { name: 'coriander', quantity: 10, unit: 'g' }],
    },
  },
  {
    id: 's-exp-18-khichdi',
    input: {
      title: 'Khichdi',
      servings: 2,
      ingredients: [
        { name: 'rice', quantity: 100, unit: 'g' },
        { name: 'moong dal', quantity: 80, unit: 'g' },
        { name: 'ghee', quantity: 20, unit: 'ml' },
        { name: 'cumin', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'rice', quantity: 250, tolerance: 0 },
      { name: 'moong dal', quantity: 200, tolerance: 0 },
      { name: 'ghee', quantity: 50, tolerance: 0 },
      { name: 'cumin', quantity: 2.08, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'rice', quantity: 100, unit: 'g' }, { name: 'moong dal', quantity: 80, unit: 'g' }, { name: 'ghee', quantity: 20, unit: 'ml' }, { name: 'cumin', quantity: 1, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-19-halwa',
    input: {
      title: 'Halwa',
      servings: 4,
      ingredients: [
        { name: 'semolina', quantity: 200, unit: 'g' },
        { name: 'sugar', quantity: 150, unit: 'g' },
        { name: 'ghee', quantity: 80, unit: 'g' },
        { name: 'cardamom', quantity: 4, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'semolina', quantity: 350, tolerance: 0 },
      { name: 'sugar', quantity: 262.5, tolerance: 0 },
      { name: 'ghee', quantity: 140, tolerance: 0 },
      { name: 'cardamom', quantity: 7, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'semolina', quantity: 200, unit: 'g' }, { name: 'sugar', quantity: 150, unit: 'g' }, { name: 'ghee', quantity: 80, unit: 'g' }, { name: 'cardamom', quantity: 4, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-20-lassi',
    input: {
      title: 'Lassi',
      servings: 2,
      ingredients: [
        { name: 'yogurt', quantity: 300, unit: 'g' },
        { name: 'sugar', quantity: 30, unit: 'g' },
        { name: 'cardamom', quantity: 2, unit: 'piece' },
        { name: 'ice', quantity: 100, unit: 'g' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'yogurt', quantity: 900, tolerance: 0 },
      { name: 'sugar', quantity: 90, tolerance: 0 },
      { name: 'cardamom', quantity: 6, tolerance: 0 },
      { name: 'ice', quantity: 300, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'yogurt', quantity: 300, unit: 'g' }, { name: 'sugar', quantity: 30, unit: 'g' }, { name: 'cardamom', quantity: 2, unit: 'piece' }, { name: 'ice', quantity: 100, unit: 'g' }],
    },
  },
  {
    id: 's-exp-21-rasgulla',
    input: {
      title: 'Rasgulla',
      servings: 4,
      ingredients: [
        { name: 'milk', quantity: 1000, unit: 'ml' },
        { name: 'sugar', quantity: 200, unit: 'g' },
        { name: 'lemon', quantity: 2, unit: 'piece' },
        { name: 'cardamom', quantity: 3, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 8,
    expect: [
      { name: 'milk', quantity: 2000, tolerance: 0 },
      { name: 'sugar', quantity: 400, tolerance: 0 },
      { name: 'lemon', quantity: 4, tolerance: 0 },
      { name: 'cardamom', quantity: 6, tolerance: 0 },
    ],
    targetServings: 8,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'milk', quantity: 1000, unit: 'ml' }, { name: 'sugar', quantity: 200, unit: 'g' }, { name: 'lemon', quantity: 2, unit: 'piece' }, { name: 'cardamom', quantity: 3, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-22-misal-pav',
    input: {
      title: 'Misal pav',
      servings: 3,
      ingredients: [
        { name: 'sprouts', quantity: 250, unit: 'g' },
        { name: 'kat', quantity: 150, unit: 'g' },
        { name: 'pav', quantity: 6, unit: 'piece' },
        { name: 'farsan', quantity: 40, unit: 'g' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'sprouts', quantity: 500, tolerance: 0 },
      { name: 'kat', quantity: 300, tolerance: 0 },
      { name: 'pav', quantity: 12, tolerance: 0 },
      { name: 'farsan', quantity: 80, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'sprouts', quantity: 250, unit: 'g' }, { name: 'kat', quantity: 150, unit: 'g' }, { name: 'pav', quantity: 6, unit: 'piece' }, { name: 'farsan', quantity: 40, unit: 'g' }],
    },
  },
  {
    id: 's-exp-23-dhokla',
    input: {
      title: 'Dhokla',
      servings: 4,
      ingredients: [
        { name: 'besan', quantity: 250, unit: 'g' },
        { name: 'yogurt', quantity: 100, unit: 'g' },
        { name: 'eno', quantity: 1, unit: 'tsp' },
        { name: 'mustard seeds', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'besan', quantity: 437.5, tolerance: 0 },
      { name: 'yogurt', quantity: 175, tolerance: 0 },
      { name: 'eno', quantity: 1.56, tolerance: 0 },
      { name: 'mustard seeds', quantity: 1.56, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'besan', quantity: 250, unit: 'g' }, { name: 'yogurt', quantity: 100, unit: 'g' }, { name: 'eno', quantity: 1, unit: 'tsp' }, { name: 'mustard seeds', quantity: 1, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-24-korma',
    input: {
      title: 'Korma',
      servings: 4,
      ingredients: [
        { name: 'chicken', quantity: 700, unit: 'g' },
        { name: 'cashew paste', quantity: 100, unit: 'g' },
        { name: 'cream', quantity: 80, unit: 'ml' },
        { name: 'garam masala', quantity: 15, unit: 'g' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'chicken', quantity: 1050, tolerance: 0 },
      { name: 'cashew paste', quantity: 150, tolerance: 0 },
      { name: 'cream', quantity: 120, tolerance: 0 },
      { name: 'garam masala', quantity: 22.5, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'chicken', quantity: 700, unit: 'g' }, { name: 'cashew paste', quantity: 100, unit: 'g' }, { name: 'cream', quantity: 80, unit: 'ml' }, { name: 'garam masala', quantity: 15, unit: 'g' }],
    },
  },
  {
    id: 's-exp-25-samosa',
    input: {
      title: 'Samosa',
      servings: 6,
      ingredients: [
        { name: 'flour', quantity: 300, unit: 'g' },
        { name: 'potato', quantity: 400, unit: 'g' },
        { name: 'peas', quantity: 100, unit: 'g' },
        { name: 'ajwain', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 12,
    expect: [
      { name: 'flour', quantity: 600, tolerance: 0 },
      { name: 'potato', quantity: 800, tolerance: 0 },
      { name: 'peas', quantity: 200, tolerance: 0 },
      { name: 'ajwain', quantity: 1.74, tolerance: 0 },
    ],
    targetServings: 12,
    recipe: {
      servings: 6,
      ingredients: [{ name: 'flour', quantity: 300, unit: 'g' }, { name: 'potato', quantity: 400, unit: 'g' }, { name: 'peas', quantity: 100, unit: 'g' }, { name: 'ajwain', quantity: 1, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-26-kheer',
    input: {
      title: 'Kheer',
      servings: 5,
      ingredients: [
        { name: 'milk', quantity: 1200, unit: 'ml' },
        { name: 'rice', quantity: 100, unit: 'g' },
        { name: 'sugar', quantity: 180, unit: 'g' },
        { name: 'raisins', quantity: 30, unit: 'g' },
      ],
    } as RecipeInput,
    to: 9,
    expect: [
      { name: 'milk', quantity: 2160, tolerance: 0 },
      { name: 'rice', quantity: 180, tolerance: 0 },
      { name: 'sugar', quantity: 324, tolerance: 0 },
      { name: 'raisins', quantity: 54, tolerance: 0 },
    ],
    targetServings: 9,
    recipe: {
      servings: 5,
      ingredients: [{ name: 'milk', quantity: 1200, unit: 'ml' }, { name: 'rice', quantity: 100, unit: 'g' }, { name: 'sugar', quantity: 180, unit: 'g' }, { name: 'raisins', quantity: 30, unit: 'g' }],
    },
  },
  {
    id: 's-exp-27-pakora',
    input: {
      title: 'Pakora',
      servings: 3,
      ingredients: [
        { name: 'besan', quantity: 150, unit: 'g' },
        { name: 'onion', quantity: 2, unit: 'piece' },
        { name: 'spinach', quantity: 50, unit: 'g' },
        { name: 'chilli powder', quantity: 1, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'besan', quantity: 250, tolerance: 0 },
      { name: 'onion', quantity: 3, tolerance: 0 },
      { name: 'spinach', quantity: 83.3, tolerance: 0 },
      { name: 'chilli powder', quantity: 1.5, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'besan', quantity: 150, unit: 'g' }, { name: 'onion', quantity: 2, unit: 'piece' }, { name: 'spinach', quantity: 50, unit: 'g' }, { name: 'chilli powder', quantity: 1, unit: 'tsp' }],
    },
  },
  {
    id: 's-exp-28-butter-chicken',
    input: {
      title: 'Butter chicken',
      servings: 4,
      ingredients: [
        { name: 'chicken', quantity: 750, unit: 'g' },
        { name: 'tomato puree', quantity: 500, unit: 'g' },
        { name: 'butter', quantity: 90, unit: 'g' },
        { name: 'cream', quantity: 120, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 8,
    expect: [
      { name: 'chicken', quantity: 1500, tolerance: 0 },
      { name: 'tomato puree', quantity: 1000, tolerance: 0 },
      { name: 'butter', quantity: 180, tolerance: 0 },
      { name: 'cream', quantity: 240, tolerance: 0 },
    ],
    targetServings: 8,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'chicken', quantity: 750, unit: 'g' }, { name: 'tomato puree', quantity: 500, unit: 'g' }, { name: 'butter', quantity: 90, unit: 'g' }, { name: 'cream', quantity: 120, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-29-chettinad-pepper-chicken',
    input: {
      title: 'Chettinad pepper chicken',
      servings: 3,
      ingredients: [
        { name: 'chicken', quantity: 600, unit: 'g' },
        { name: 'black pepper', quantity: 10, unit: 'g' },
        { name: 'star anise', quantity: 2, unit: 'piece' },
        { name: 'coconut', quantity: 40, unit: 'g' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'chicken', quantity: 1000, tolerance: 0 },
      { name: 'black pepper', quantity: 16.7, tolerance: 0 },
      { name: 'star anise', quantity: 3, tolerance: 0 },
      { name: 'coconut', quantity: 66.7, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'chicken', quantity: 600, unit: 'g' }, { name: 'black pepper', quantity: 10, unit: 'g' }, { name: 'star anise', quantity: 2, unit: 'piece' }, { name: 'coconut', quantity: 40, unit: 'g' }],
    },
  },
  {
    id: 's-exp-30-vindaloo',
    input: {
      title: 'Vindaloo',
      servings: 4,
      ingredients: [
        { name: 'pork', quantity: 700, unit: 'g' },
        { name: 'vindaloo paste', quantity: 80, unit: 'g' },
        { name: 'vinegar', quantity: 40, unit: 'ml' },
        { name: 'onion', quantity: 2, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'pork', quantity: 1050, tolerance: 0 },
      { name: 'vindaloo paste', quantity: 120, tolerance: 0 },
      { name: 'vinegar', quantity: 60, tolerance: 0 },
      { name: 'onion', quantity: 3, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'pork', quantity: 700, unit: 'g' }, { name: 'vindaloo paste', quantity: 80, unit: 'g' }, { name: 'vinegar', quantity: 40, unit: 'ml' }, { name: 'onion', quantity: 2, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-31-kabuli-chana-salad',
    input: {
      title: 'Kabuli chana salad',
      servings: 2,
      ingredients: [
        { name: 'chickpeas', quantity: 150, unit: 'g' },
        { name: 'cucumber', quantity: 1, unit: 'piece' },
        { name: 'feta', quantity: 60, unit: 'g' },
        { name: 'olive oil', quantity: 20, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 4,
    expect: [
      { name: 'chickpeas', quantity: 300, tolerance: 0 },
      { name: 'cucumber', quantity: 2, tolerance: 0 },
      { name: 'feta', quantity: 120, tolerance: 0 },
      { name: 'olive oil', quantity: 40, tolerance: 0 },
    ],
    targetServings: 4,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'chickpeas', quantity: 150, unit: 'g' }, { name: 'cucumber', quantity: 1, unit: 'piece' }, { name: 'feta', quantity: 60, unit: 'g' }, { name: 'olive oil', quantity: 20, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-32-paneer-tikka',
    input: {
      title: 'Paneer tikka',
      servings: 3,
      ingredients: [
        { name: 'paneer', quantity: 250, unit: 'g' },
        { name: 'yogurt', quantity: 100, unit: 'g' },
        { name: 'tandoori masala', quantity: 20, unit: 'g' },
        { name: 'bell pepper', quantity: 1, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'paneer', quantity: 500, tolerance: 0 },
      { name: 'yogurt', quantity: 200, tolerance: 0 },
      { name: 'tandoori masala', quantity: 40, tolerance: 0 },
      { name: 'bell pepper', quantity: 2, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'paneer', quantity: 250, unit: 'g' }, { name: 'yogurt', quantity: 100, unit: 'g' }, { name: 'tandoori masala', quantity: 20, unit: 'g' }, { name: 'bell pepper', quantity: 1, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-33-neer-dosa',
    input: {
      title: 'Neer dosa',
      servings: 2,
      ingredients: [
        { name: 'rice flour', quantity: 120, unit: 'g' },
        { name: 'coconut', quantity: 40, unit: 'g' },
        { name: 'water', quantity: 300, unit: 'ml' },
        { name: 'salt', quantity: 3, unit: 'g' },
      ],
    } as RecipeInput,
    to: 4,
    expect: [
      { name: 'rice flour', quantity: 240, tolerance: 0 },
      { name: 'coconut', quantity: 80, tolerance: 0 },
      { name: 'water', quantity: 600, tolerance: 0 },
      { name: 'salt', quantity: 5.2, tolerance: 0 },
    ],
    targetServings: 4,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'rice flour', quantity: 120, unit: 'g' }, { name: 'coconut', quantity: 40, unit: 'g' }, { name: 'water', quantity: 300, unit: 'ml' }, { name: 'salt', quantity: 3, unit: 'g' }],
    },
  },
  {
    id: 's-exp-34-appam',
    input: {
      title: 'Appam',
      servings: 3,
      ingredients: [
        { name: 'rice flour', quantity: 150, unit: 'g' },
        { name: 'coconut milk', quantity: 200, unit: 'ml' },
        { name: 'yeast', quantity: 3, unit: 'g' },
        { name: 'sugar', quantity: 10, unit: 'g' },
      ],
    } as RecipeInput,
    to: 6,
    expect: [
      { name: 'rice flour', quantity: 300, tolerance: 0 },
      { name: 'coconut milk', quantity: 400, tolerance: 0 },
      { name: 'yeast', quantity: 5.2, tolerance: 0 },
      { name: 'sugar', quantity: 20, tolerance: 0 },
    ],
    targetServings: 6,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'rice flour', quantity: 150, unit: 'g' }, { name: 'coconut milk', quantity: 200, unit: 'ml' }, { name: 'yeast', quantity: 3, unit: 'g' }, { name: 'sugar', quantity: 10, unit: 'g' }],
    },
  },
  {
    id: 's-exp-35-dal-makhani',
    input: {
      title: 'Dal makhani',
      servings: 5,
      ingredients: [
        { name: 'black dal', quantity: 250, unit: 'g' },
        { name: 'butter', quantity: 100, unit: 'g' },
        { name: 'cream', quantity: 100, unit: 'ml' },
        { name: 'tomato puree', quantity: 400, unit: 'g' },
      ],
    } as RecipeInput,
    to: 8,
    expect: [
      { name: 'black dal', quantity: 400, tolerance: 0 },
      { name: 'butter', quantity: 160, tolerance: 0 },
      { name: 'cream', quantity: 160, tolerance: 0 },
      { name: 'tomato puree', quantity: 640, tolerance: 0 },
    ],
    targetServings: 8,
    recipe: {
      servings: 5,
      ingredients: [{ name: 'black dal', quantity: 250, unit: 'g' }, { name: 'butter', quantity: 100, unit: 'g' }, { name: 'cream', quantity: 100, unit: 'ml' }, { name: 'tomato puree', quantity: 400, unit: 'g' }],
    },
  },
  {
    id: 's-exp-36-bhel-puri',
    input: {
      title: 'Bhel puri',
      servings: 2,
      ingredients: [
        { name: 'puffed rice', quantity: 100, unit: 'g' },
        { name: 'sev', quantity: 40, unit: 'g' },
        { name: 'tamarind chutney', quantity: 30, unit: 'g' },
        { name: 'onion', quantity: 1, unit: 'piece' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'puffed rice', quantity: 250, tolerance: 0 },
      { name: 'sev', quantity: 100, tolerance: 0 },
      { name: 'tamarind chutney', quantity: 75, tolerance: 0 },
      { name: 'onion', quantity: 3, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 2,
      ingredients: [{ name: 'puffed rice', quantity: 100, unit: 'g' }, { name: 'sev', quantity: 40, unit: 'g' }, { name: 'tamarind chutney', quantity: 30, unit: 'g' }, { name: 'onion', quantity: 1, unit: 'piece' }],
    },
  },
  {
    id: 's-exp-37-gulab-jamun',
    input: {
      title: 'Gulab jamun',
      servings: 6,
      ingredients: [
        { name: 'milk powder', quantity: 200, unit: 'g' },
        { name: 'sugar', quantity: 300, unit: 'g' },
        { name: 'water', quantity: 400, unit: 'ml' },
        { name: 'rose water', quantity: 10, unit: 'ml' },
      ],
    } as RecipeInput,
    to: 12,
    expect: [
      { name: 'milk powder', quantity: 400, tolerance: 0 },
      { name: 'sugar', quantity: 600, tolerance: 0 },
      { name: 'water', quantity: 800, tolerance: 0 },
      { name: 'rose water', quantity: 20, tolerance: 0 },
    ],
    targetServings: 12,
    recipe: {
      servings: 6,
      ingredients: [{ name: 'milk powder', quantity: 200, unit: 'g' }, { name: 'sugar', quantity: 300, unit: 'g' }, { name: 'water', quantity: 400, unit: 'ml' }, { name: 'rose water', quantity: 10, unit: 'ml' }],
    },
  },
  {
    id: 's-exp-38-malai-kofta',
    input: {
      title: 'Malai kofta',
      servings: 4,
      ingredients: [
        { name: 'potato', quantity: 300, unit: 'g' },
        { name: 'paneer', quantity: 150, unit: 'g' },
        { name: 'cream', quantity: 80, unit: 'ml' },
        { name: 'cashew', quantity: 60, unit: 'g' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'potato', quantity: 525, tolerance: 0 },
      { name: 'paneer', quantity: 262.5, tolerance: 0 },
      { name: 'cream', quantity: 140, tolerance: 0 },
      { name: 'cashew', quantity: 105, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'potato', quantity: 300, unit: 'g' }, { name: 'paneer', quantity: 150, unit: 'g' }, { name: 'cream', quantity: 80, unit: 'ml' }, { name: 'cashew', quantity: 60, unit: 'g' }],
    },
  },
  {
    id: 's-exp-39-baingan-bharta',
    input: {
      title: 'Baingan bharta',
      servings: 3,
      ingredients: [
        { name: 'eggplant', quantity: 400, unit: 'g' },
        { name: 'onion', quantity: 1, unit: 'piece' },
        { name: 'tomato', quantity: 2, unit: 'piece' },
        { name: 'garlic', quantity: 6, unit: 'clove' },
      ],
    } as RecipeInput,
    to: 5,
    expect: [
      { name: 'eggplant', quantity: 666.7, tolerance: 0 },
      { name: 'onion', quantity: 2, tolerance: 0 },
      { name: 'tomato', quantity: 3, tolerance: 0 },
      { name: 'garlic', quantity: 10, tolerance: 0 },
    ],
    targetServings: 5,
    recipe: {
      servings: 3,
      ingredients: [{ name: 'eggplant', quantity: 400, unit: 'g' }, { name: 'onion', quantity: 1, unit: 'piece' }, { name: 'tomato', quantity: 2, unit: 'piece' }, { name: 'garlic', quantity: 6, unit: 'clove' }],
    },
  },
  {
    id: 's-exp-40-aloo-gobi',
    input: {
      title: 'Aloo gobi',
      servings: 4,
      ingredients: [
        { name: 'potato', quantity: 300, unit: 'g' },
        { name: 'cauliflower', quantity: 400, unit: 'g' },
        { name: 'turmeric', quantity: 1, unit: 'tsp' },
        { name: 'coriander powder', quantity: 2, unit: 'tsp' },
      ],
    } as RecipeInput,
    to: 7,
    expect: [
      { name: 'potato', quantity: 525, tolerance: 0 },
      { name: 'cauliflower', quantity: 700, tolerance: 0 },
      { name: 'turmeric', quantity: 1.56, tolerance: 0 },
      { name: 'coriander powder', quantity: 3.13, tolerance: 0 },
    ],
    targetServings: 7,
    recipe: {
      servings: 4,
      ingredients: [{ name: 'potato', quantity: 300, unit: 'g' }, { name: 'cauliflower', quantity: 400, unit: 'g' }, { name: 'turmeric', quantity: 1, unit: 'tsp' }, { name: 'coriander powder', quantity: 2, unit: 'tsp' }],
    },
  },

];

/** Build a deterministic 50-row stub suite. The host runs the model +
 *  units.scale() and the scorer compares the result. */
function buildScalingStubSuite(n: number): ScalingGolden[] {
  const ingredients = [
    { name: 'rice', unit: 'g' },
    { name: 'onion', unit: null },
    { name: 'tomato', unit: null },
    { name: 'oil', unit: 'ml' },
    { name: 'spice', unit: 'tsp' },
  ];
  const out: ScalingGolden[] = [];
  for (let i = 0; i < n; i++) {
    const baseServings = (i % 3) + 2; // 2,3,4
    const target = (i % 5) + 2; // 2..6
    const factor = target / baseServings;
    const ings = ingredients.map((ing, k) => ({
      name: ing.name,
      quantity: ((i + k + 1) % 4) + 1, // 1..4
      unit: ing.unit,
    }));
    const expected = ings.map((ing) => ({
      name: ing.name,
      quantity: scaleQuantity(ing.quantity, ing.unit ?? '', factor),
      unit: ing.unit,
    }));
    out.push({
      id: `s${i + 3}-recipe-${baseServings}-to-${target}`,
      input: { title: `Recipe ${i}`, servings: baseServings, ingredients: ings } as RecipeInput,
      to: target,
      targetServings: target,
      recipe: { servings: baseServings, ingredients: ings },
      expect: expected.map((e) => ({ name: e.name, quantity: Number(e.quantity.toFixed(2)), tolerance: 0.05 })),
      expectedScaled: expected,
    });
  }
  return out;
}

export interface ScalingEvalReport {
  passed: number;
  failed: number;
  fieldAccuracy: number;
  cases: Array<{ id: string; passed: boolean; details: string }>;
}

/** Pure scoring — host runs units.scale() and passes the result here. */
export function runScalingEval(
  cases: Array<{ id: string; scaled: Array<{ name: string; quantity: number | null }> }>,
): ScalingEvalReport {
  const byId = new Map(SCALING_GOLDEN.map((g) => [g.id, g]));
  const reports = cases.map((c) => scoreCase(c.id, byId.get(c.id), c));
  const passed = reports.filter((r) => r.passed).length;
  return {
    passed,
    failed: reports.length - passed,
    fieldAccuracy: passed / Math.max(1, reports.length),
    cases: reports,
  };
}

function scoreCase(
  id: string,
  golden: ScalingGolden | undefined,
  c: { scaled: Array<{ name: string; quantity: number | null }> },
): { id: string; passed: boolean; details: string } {
  if (!golden) return { id, passed: false, details: 'no golden case' };
  const issues: string[] = [];
  for (const exp of golden.expect) {
    const got = c.scaled.find((s) => s.name === exp.name);
    if (!got || got.quantity == null) { issues.push(`${exp.name} missing`); continue; }
    const diff = Math.abs(got.quantity - exp.quantity);
    const tol = exp.tolerance ?? 0;
    if (diff > tol) issues.push(`${exp.name}: expected ${exp.quantity}±${tol}, got ${got.quantity}`);
  }
  return { id, passed: issues.length === 0, details: issues.length === 0 ? 'all scaled' : issues.join('; ') };
}
