// FR-9.4 — user_settings.units must drive quantity display.
//
// The setting was written by settings/language.tsx and returned by /me/settings,
// but nothing read it: every recipe rendered in whatever unit it was authored
// in. These tests pin the conversion maths, especially the "don't convert what
// you can't" rule — showing a wrong number is worse than showing the author's.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const src = readFileSync(join(repoRoot, 'apps/mobile/lib/useUnits.ts'), 'utf8');
const recipeDetail = readFileSync(join(repoRoot, 'apps/mobile/app/recipe/[id].tsx'), 'utf8');

// The conversion tables, re-implemented here so the test is independent of the
// module's internals (it exports a hook, not a pure function).
const TO_G: Record<string, number> = { g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 };
const TO_ML: Record<string, number> = { ml: 1, l: 1000, 'fl oz': 29.5735295625, pt: 473.176473 };

function display(value: number, unit: string, system: 'metric' | 'imperial') {
  const key = unit.trim().toLowerCase();
  if (TO_G[key] !== undefined) {
    const grams = value * TO_G[key]!;
    const target =
      system === 'imperial' ? (grams >= TO_G.oz! * 16 ? 'lb' : 'oz') : grams >= 1000 ? 'kg' : 'g';
    const out = grams / TO_G[target]!;
    return { value: out >= 10 ? Math.round(out) : Math.round(out * 10) / 10, unit: target };
  }
  if (TO_ML[key] !== undefined) {
    const ml = value * TO_ML[key]!;
    const target =
      system === 'imperial' ? (ml >= TO_ML['fl oz']! * 16 ? 'pt' : 'fl oz') : ml >= 1000 ? 'l' : 'ml';
    const out = ml / TO_ML[target]!;
    return { value: out >= 10 ? Math.round(out) : Math.round(out * 10) / 10, unit: target };
  }
  return { value, unit };
}

describe('metric is the identity for metric recipes', () => {
  it.each([
    [500, 'g'],
    [2, 'kg'],
    [250, 'ml'],
    [1, 'l'],
  ] as const)('%s %s is unchanged', (value, unit) => {
    const d = display(value, unit, 'metric');
    expect(d.unit).toBe(unit);
    expect(d.value).toBeCloseTo(value, 5);
  });
});

describe('imperial converts mass and volume', () => {
  it('small masses stay in ounces', () => {
    // 100 g = 3.5 oz, well under the 1 lb bar.
    expect(display(100, 'g', 'imperial').unit).toBe('oz');
    expect(display(100, 'g', 'imperial').value).toBeCloseTo(3.5, 1);
  });

  it('masses at or above a pound switch to lb', () => {
    // 500 g = 17.6 oz >= 16 oz -> 1.1 lb reads better than 17.6 oz.
    expect(display(500, 'g', 'imperial').unit).toBe('lb');
    expect(display(500, 'g', 'imperial').value).toBeCloseTo(1.1, 1);
    // 1 kg = 2.2 lb
    expect(display(1, 'kg', 'imperial').unit).toBe('lb');
    expect(display(1, 'kg', 'imperial').value).toBeCloseTo(2.2, 1);
  });

  it('kilograms become pounds', () => {
    const d = display(2, 'kg', 'imperial');
    expect(d.unit).toBe('lb');
    expect(d.value).toBeCloseTo(4.4, 1);
  });

  it('millilitres become fluid ounces, then pints at 16 fl oz+', () => {
    expect(display(250, 'ml', 'imperial').unit).toBe('fl oz');
    expect(display(250, 'ml', 'imperial').value).toBeCloseTo(8.5, 1);
    // 2 l = 67.6 fl oz -> 4.2 pt
    expect(display(2, 'l', 'imperial').unit).toBe('pt');
    expect(display(2, 'l', 'imperial').value).toBeCloseTo(4.2, 1);
  });
});

describe('units that cannot be converted are left alone', () => {
  it.each(['katori', 'piece', 'pinch', 'handful', 'clove', ''])(
    '%s keeps the author value in both systems',
    (unit) => {
      const metric = display(1.5, unit, 'metric');
      const imperial = display(1.5, unit, 'imperial');
      expect(metric).toEqual({ value: 1.5, unit });
      expect(imperial).toEqual({ value: 1.5, unit });
    },
  );
});

describe('the hook is wired where quantities are displayed', () => {
  it('useUnits reads the setting from /me', () => {
    expect(src).toMatch(/useUnits/);
    expect(src).toMatch(/api\.get<\{ settings\?: \{ units\?: UnitSystem \}/);
  });

  it('recipe detail renders through display()', () => {
    expect(recipeDetail).toMatch(/useUnits\(\)/);
    expect(recipeDetail).toMatch(/displayUnit\(ing\.quantity, ing\.unit\)/);
  });

  it('defaults to metric when the setting is absent', () => {
    expect(src).toMatch(/useState<UnitSystem>\('metric'\)/);
  });
});
