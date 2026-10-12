import { describe, it, expect } from 'vitest';
import { roundQuantity, scaleQuantity, convertUnit, toBaseUnit, convertToUnit } from '../units';

describe('roundQuantity (FR-10.2)', () => {
  it('rounds countable items up to a whole number, min 1', () => {
    expect(roundQuantity(2.4, 'egg')).toBe(2);
    expect(roundQuantity(0.2, 'piece')).toBe(1);
    expect(roundQuantity(7.6, 'roti')).toBe(8);
  });

  it('rounds spices to 2 decimals', () => {
    expect(roundQuantity(1.2345, 'tsp')).toBe(1.23);
    expect(roundQuantity(0.1, 'tbsp')).toBe(0.1);
  });

  it('rounds everything else to 1 decimal, min 0.1', () => {
    expect(roundQuantity(2.37, 'g')).toBe(2.4);
    expect(roundQuantity(0.01, 'ml')).toBe(0.1);
  });
});

describe('scaleQuantity (FR-10.2)', () => {
  it('scales linearly for mass at scale >= 10', () => {
    // 500g → 2× = 1000g
    expect(scaleQuantity(500, 'g', 2)).toBe(1000);
  });

  it('applies non-linear 0.8 exponent to small spice quantities', () => {
    // 1 tsp salt → 2× servings ≈ 1.74 tsp (2^0.8), not 2
    expect(scaleQuantity(1, 'tsp', 2)).toBe(1.74);
  });

  it('never produces zero or negative', () => {
    expect(scaleQuantity(1, 'tsp', 0.5)).toBeGreaterThan(0);
  });
});

describe('convertUnit (FR-9.4)', () => {
  it('converts Indian units to metric', () => {
    expect(convertUnit(2, 'katori', 'metric')).toEqual({ value: 300, unit: 'ml' });
    expect(convertUnit(1, 'paav', 'metric')).toEqual({ value: 250, unit: 'g' });
  });

  it('converts imperial to metric and back', () => {
    expect(convertUnit(1, 'lb', 'metric')).toEqual({ value: 453.592, unit: 'g' });
    const back = convertUnit(453.592, 'g', 'imperial');
    expect(back.value).toBeCloseTo(1, 4);
    expect(back.unit).toBe('lb');
  });

  it('passes through unknown units unchanged', () => {
    expect(convertUnit(3, 'pieces', 'metric')).toEqual({ value: 3, unit: 'pieces' });
  });
});

describe('toBaseUnit/convertToUnit (FR-8.4 pantry consumption)', () => {
  it('normalizes mass units to grams', () => {
    expect(toBaseUnit(1, 'kg')).toEqual({ value: 1000, base: 'g', kind: 'mass' });
    expect(toBaseUnit(2, 'tola')).toEqual({ value: 23.32, base: 'g', kind: 'mass' });
  });

  it('normalizes volume units to ml (incl. Indian units)', () => {
    expect(toBaseUnit(1, 'katori')).toEqual({ value: 150, base: 'ml', kind: 'volume' });
    expect(toBaseUnit(2, 'tbsp')).toEqual({ value: 30, base: 'ml', kind: 'volume' });
  });

  it('converts across units of the same kind', () => {
    expect(convertToUnit(1, 'katori', 'ml')).toBe(150);
    expect(convertToUnit(0.5, 'kg', 'g')).toBe(500);
    expect(convertToUnit(2, 'cup', 'ml')).toBe(480);
  });

  it('returns null for incompatible or unknown units', () => {
    expect(convertToUnit(1, 'katori', 'g')).toBeNull();
    expect(convertToUnit(1, 'bunch', 'g')).toBeNull();
    expect(toBaseUnit(1, 'bunch')).toBeNull();
  });
});
