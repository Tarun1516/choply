// FR-10.1/FR-10.3: serving-prediction heuristic + scaling + bulk batching.
// 50 deterministic fixtures, pure unit tests (no network).
// Covers: 4->7 scaling (factor 1.75), x20 bulk, unit-aware rounding
// (eggs/piece/tsp/g), and pan/time batching notes.
import { describe, it, expect } from 'vitest';
import { predictServings, batchingAdvice, scaleQuantity, roundQuantity } from '../units';

// ── predictServings: countable mains (eggs/rotis, ~2-3 per person) ──
describe('predictServings countable mains', () => {
  it('counts 4 omelets as serves 2 (~2 per person)', () => {
    expect(predictServings([{ name: 'omelet', qty: 4, unit: 'piece' }]).serves).toBe(2);
  });

  it('counts 6 omelettes as serves 3', () => {
    expect(predictServings([{ name: 'omelette', qty: 6, unit: 'pcs' }]).serves).toBe(3);
  });

  it('counts 6 eggs (egg curry) as serves 2 (~3 per person)', () => {
    expect(predictServings([{ name: 'egg curry', qty: 6, unit: 'piece' }]).serves).toBe(2);
  });

  it('counts 9 parathas as serves 3', () => {
    expect(predictServings([{ name: 'paratha', qty: 9, unit: 'piece' }]).serves).toBe(3);
  });

  it('counts 4 dosas as serves 2 (dosa ~2 per person)', () => {
    expect(predictServings([{ name: 'dosa', qty: 4, unit: 'piece' }]).serves).toBe(2);
  });

  it('counts 10 pancakes as serves 5', () => {
    expect(predictServings([{ name: 'pancake', qty: 10, unit: 'pieces' }]).serves).toBe(5);
  });

  it('floors odd counts: 5 omelets serves 2', () => {
    expect(predictServings([{ name: 'omelet', qty: 5, unit: 'piece' }]).serves).toBe(2);
  });

  it('never returns zero for a single egg', () => {
    expect(predictServings([{ name: 'egg fry', qty: 1, unit: 'egg' }]).serves).toBeGreaterThanOrEqual(1);
  });
});

// ── predictServings: mass basis (~250g/person) ──
describe('predictServings mass basis', () => {
  it('estimates 500g chicken as serves 2', () => {
    expect(predictServings([{ name: 'chicken', qty: 500, unit: 'g' }]).serves).toBe(2);
  });

  it('handles kilograms: 1kg rice serves 4', () => {
    expect(predictServings([{ name: 'rice', qty: 1, unit: 'kg' }]).serves).toBe(4);
  });

  it('estimates 750g atta as serves 3', () => {
    expect(predictServings([{ name: 'atta', qty: 750, unit: 'g' }]).serves).toBe(3);
  });

  it('estimates 250g dal as serves 1', () => {
    expect(predictServings([{ name: 'dal', qty: 250, unit: 'g' }]).serves).toBe(1);
  });

  it('estimates 600g paneer as serves 2', () => {
    expect(predictServings([{ name: 'paneer', qty: 600, unit: 'g' }]).serves).toBe(2);
  });

  it('picks the dominant main: chicken 500g + salt 5g serves 2', () => {
    const r = predictServings([
      { name: 'chicken', qty: 500, unit: 'g' },
      { name: 'salt', qty: 5, unit: 'g' },
    ]);
    expect(r.serves).toBe(2);
    expect(r.basis).toContain('chicken');
  });

  it('converts cups: 2 cups rice (~300g) serves 1', () => {
    expect(predictServings([{ name: 'rice', qty: 2, unit: 'cup' }]).serves).toBe(1);
  });

  it('converts katori: 4 katori dal (~600g) serves 2', () => {
    expect(predictServings([{ name: 'dal', qty: 4, unit: 'katori' }]).serves).toBe(2);
  });
});

// ── predictServings: fallback ──
describe('predictServings fallback', () => {
  it('never returns zero for empty input', () => {
    expect(predictServings([]).serves).toBeGreaterThanOrEqual(1);
  });

  it('empty input serves exactly 1', () => {
    expect(predictServings([]).serves).toBe(1);
  });

  it('3 non-main spices serve 2 (count heuristic)', () => {
    const r = predictServings([
      { name: 'salt', qty: 1, unit: 'tsp' },
      { name: 'haldi', qty: 0.5, unit: 'tsp' },
      { name: 'oil', qty: 1, unit: 'tbsp' },
    ]);
    expect(r.serves).toBe(2);
  });

  it('caps the fallback at 6 servings', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `spice-${i}`, qty: 1, unit: 'tsp' as const }));
    expect(predictServings(many).serves).toBeLessThanOrEqual(6);
  });
});

// ── scaleQuantity: 4 -> 7 (factor 1.75) ──
describe('scaleQuantity 4->7 servings (x1.75)', () => {
  it('scales 400g rice 4->7 to 700g (linear mass)', () => {
    expect(scaleQuantity(400, 'g', 7 / 4)).toBe(700);
  });

  it('scales 8 pcs eggs 4->7 to 14 (countable linear)', () => {
    expect(scaleQuantity(8, 'piece', 7 / 4)).toBe(14);
  });

  it('scales 6 eggs 4->7 to 11 whole eggs (unit-aware rounding)', () => {
    expect(scaleQuantity(6, 'egg', 7 / 4)).toBe(11);
  });

  it('dampens 2 tsp salt 4->7 to 3.13 (0.8 exponent, not 3.5)', () => {
    expect(scaleQuantity(2, 'tsp', 7 / 4)).toBe(3.13);
  });

  it('dampens 0.5 tsp haldi 4->7 to 0.78', () => {
    expect(scaleQuantity(0.5, 'tsp', 7 / 4)).toBe(0.78);
  });

  it('dampens 5g jeera 4->7 to 7.8 (small-mass 0.8 exponent)', () => {
    expect(scaleQuantity(5, 'g', 7 / 4)).toBe(7.8);
  });

  it('scales 1kg atta 4->7 to 1.6kg (small-kg damped)', () => {
    expect(scaleQuantity(1, 'kg', 7 / 4)).toBe(1.6);
  });

  it('scales 250ml milk 4->7 to 437.5ml', () => {
    expect(scaleQuantity(250, 'ml', 7 / 4)).toBe(437.5);
  });
});

// ── scaleQuantity: x20 bulk ──
describe('scaleQuantity x20 bulk', () => {
  it('scales 500g chicken x20 to 10000g', () => {
    expect(scaleQuantity(500, 'g', 20)).toBe(10000);
  });

  it('scales 2 pcs samosa x20 to 40', () => {
    expect(scaleQuantity(2, 'piece', 20)).toBe(40);
  });

  it('dampens 2 tsp salt x20 to 21.97 (not 40)', () => {
    expect(scaleQuantity(2, 'tsp', 20)).toBe(21.97);
  });

  it('scales 12 eggs x20 to 240 whole', () => {
    expect(scaleQuantity(12, 'egg', 20)).toBe(240);
  });

  it('halving works: 3 tbsp oil x0.5 damps to 1.72', () => {
    expect(scaleQuantity(3, 'tbsp', 0.5)).toBe(1.72);
  });

  it('never produces zero or negative at x0.5', () => {
    expect(scaleQuantity(1, 'tsp', 0.5)).toBeGreaterThan(0);
  });

  it('applies non-linear 0.8 exponent to small spice quantities', () => {
    // 1 tsp salt -> 2x servings ≈ 1.74 tsp (2^0.8), not 2
    expect(scaleQuantity(1, 'tsp', 2)).toBe(1.74);
  });
});

// ── roundQuantity: unit-aware ──
describe('roundQuantity unit-aware', () => {
  it('rounds eggs to whole, min 1: 2.4 -> 2', () => {
    expect(roundQuantity(2.4, 'egg')).toBe(2);
  });

  it('rounds 0.2 piece up to min 1', () => {
    expect(roundQuantity(0.2, 'piece')).toBe(1);
  });

  it('rounds 7.6 rotis to 8', () => {
    expect(roundQuantity(7.6, 'roti')).toBe(8);
  });

  it('rounds bulk 6.6 rotis to 7', () => {
    expect(roundQuantity(6.6, 'roti')).toBe(7);
  });

  it('rounds spices to 2 decimals: 1.2345 tsp -> 1.23', () => {
    expect(roundQuantity(1.2345, 'tsp')).toBe(1.23);
  });

  it('keeps 0.1 tbsp as 0.1', () => {
    expect(roundQuantity(0.1, 'tbsp')).toBe(0.1);
  });

  it('rounds grams to 1 decimal: 2.37g -> 2.4', () => {
    expect(roundQuantity(2.37, 'g')).toBe(2.4);
  });

  it('floors tiny ml to min 0.1', () => {
    expect(roundQuantity(0.01, 'ml')).toBe(0.1);
  });
});

// ── batchingAdvice: pan/time notes ──
describe('batchingAdvice pan/time notes', () => {
  it('returns null below x10', () => {
    expect(batchingAdvice(1)).toBeNull();
    expect(batchingAdvice(9.5)).toBeNull();
  });

  it('x20 needs 2 batches', () => {
    expect(batchingAdvice(20)?.batches).toBe(2);
  });

  it('x100 caps at 8 batches', () => {
    expect(batchingAdvice(100)?.batches).toBe(8);
  });

  it('x10 is the first batched scale (1 batch)', () => {
    expect(batchingAdvice(10)?.batches).toBe(1);
  });

  it('x20 note mentions batches for even results', () => {
    expect(batchingAdvice(20)?.note).toContain('batches');
  });

  it('commercial x40 note carries pan-capacity guidance', () => {
    expect(batchingAdvice(40)?.note).toContain('pan capacity');
  });

  it('commercial x40 note carries staggered-timing guidance', () => {
    expect(batchingAdvice(40)?.note).toContain('15 min apart');
  });
});
