// P1-21 / P2-32 — three defects in the serving and scaling helpers (FR-10.1/10.2/10.3).
//
// All three were named in the gap report and all three were live:
//
//  1. `predictServings` accumulated volume into `grams` with `*=`, but `grams`
//     had already been seeded with the quantity — so the quantity got squared.
//     200 ml read as 20 000 g instead of 100 g: a 200x over-count that made the
//     predictor report absurd serving counts for any recipe using millilitres.
//  2. The leavener branch tested the *unit* against an ingredient regex
//     (`/baking|soda|powder|yeast/i.test(unit)`). A unit is "tsp"/"g", so the
//     branch was unreachable and every leavener silently used the spice
//     exponent. Baking powder at 4x was scaled as if it were salt.
//  3. `ScaleResult.batches` was typed `string` while the server sends a number
//     from `batchingAdvice()`. It happened not to crash only because
//     `Array.join` stringifies whatever it is given.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaleQuantity, predictServings, batchingAdvice } from '../units';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

describe('predictServings does not square the quantity', () => {
  it('200 ml of a main ingredient is ~100 g, not 20 000 g', () => {
    // Chicken stock 200 ml: at ~0.5 g/ml that is 100 g => 1 serving at most.
    const r = predictServings([{ name: 'chicken stock', qty: 200, unit: 'ml' }]);
    expect(r.serves).toBeLessThanOrEqual(1);
  });

  it('the reported basis names the real mass', () => {
    const r = predictServings([{ name: 'chicken stock', qty: 200, unit: 'ml' }]);
    // The old code would have claimed 20 000 g here.
    expect(r.basis).not.toMatch(/20000/);
  });

  it('2 litres reads as ~1000 g', () => {
    const r = predictServings([{ name: 'mutton', qty: 2, unit: 'l' }]);
    expect(r.basis).toMatch(/main mass 1000g/);
    expect(r.serves).toBe(4); // 1000 / 250
  });

  it('litres and millilitres agree on the same physical amount', () => {
    const litres = predictServings([{ name: 'chicken', qty: 2, unit: 'l' }]);
    const millis = predictServings([{ name: 'chicken', qty: 2000, unit: 'ml' }]);
    // 2000 ml and 2 l are the same volume; the squared version made these differ
    // by 1000x.
    expect(litres.serves).toBe(millis.serves);
  });

  it('grams are still handled correctly', () => {
    expect(predictServings([{ name: 'chicken', qty: 500, unit: 'g' }]).serves).toBe(2);
  });
});

describe('leaveners scale at 0.85, not the spice exponent', () => {
  it('baking powder uses the leavener exponent when the name is supplied', () => {
    const withName = scaleQuantity(1, 'tsp', 4, 'baking powder');
    const asSpice = scaleQuantity(1, 'tsp', 4, 'salt');
    expect(withName).not.toBe(asSpice);
    // 4^0.85 = 3.24, 4^0.8 = 3.03
    expect(withName).toBeCloseTo(3.24, 1);
  });

  it('bicarbonate of soda and yeast count as leaveners', () => {
    expect(scaleQuantity(1, 'tsp', 4, 'bicarbonate of soda')).toBeCloseTo(3.24, 1);
    expect(scaleQuantity(7, 'g', 4, 'instant yeast')).toBeCloseTo(Math.pow(4, 0.85) * 7, 1);
  });

  it('a 3-arg call still works and does not treat every spice as a leavener', () => {
    // Backwards compatibility: existing callers get the spice exponent.
    expect(scaleQuantity(1, 'tsp', 4)).toBeCloseTo(Math.pow(4, 0.8), 1);
  });

  it('salt is unaffected', () => {
    expect(scaleQuantity(1, 'tsp', 4, 'salt')).toBeCloseTo(Math.pow(4, 0.8), 1);
  });

  it('the dead branch is gone — the unit is never tested against an ingredient regex', () => {
    const src = read('packages/shared/src/utils/units.ts');
    expect(src).not.toMatch(/test\(u\)\)/);
    expect(src).toMatch(/const isLeavener = !!name &&/);
  });

  it('a mass unit of leavener still scales sub-linearly', () => {
    expect(scaleQuantity(10, 'g', 4, 'baking powder')).toBeLessThan(40);
  });
});

describe('ScaleResult.batches matches what the server sends', () => {
  it('the client type says number', () => {
    const src = read('apps/mobile/lib/endpoints.ts');
    expect(src).toMatch(/batches\?: number;/);
    expect(src).not.toMatch(/batches\?: string;/);
  });

  it('the server sends a number from batchingAdvice', () => {
    const route = read('apps/api/src/routes/recipes.ts');
    expect(route).toMatch(/batches: advice\.batches/);
  });

  it('batchingAdvice returns a count, not prose', () => {
    expect(batchingAdvice(30)).toEqual({ batches: 3, note: expect.stringContaining('batch') });
  });

  it('the client stringifies it rather than relying on join coercing', () => {
    const src = read('apps/mobile/app/recipe/[id].tsx');
    expect(src).toMatch(/res\.batches != null \? /);
    expect(src).not.toMatch(/\[res\.batches,/);
  });
});

describe('the shared helpers still behave for their original cases', () => {
  it('a countable main wins over mass', () => {
    expect(predictServings([{ name: 'egg', qty: 6, unit: 'pieces' }]).serves).toBe(2);
  });

  it('the ingredient-count fallback still applies', () => {
    const r = predictServings([
      { name: 'salt', qty: 1, unit: 'tsp' },
      { name: 'water', qty: 100, unit: 'ml' },
    ]);
    expect(r.serves).toBeGreaterThanOrEqual(1);
  });

  it('no advice below 10x', () => {
    expect(batchingAdvice(4)).toBeNull();
  });
});