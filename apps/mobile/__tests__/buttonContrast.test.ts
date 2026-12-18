// Every button label must be readable on its own plate, and there must be one
// theme.
//
// Both of these are tests because both shipped broken:
//   * `inverse` rendered `onInverseSurface` on `onPrimary` — in the light theme
//     that is white on white, 1.00:1, and it was the home hero's primary CTA.
//   * the app carried a second, dark token set whose palette never settled and
//     whose accents measured 3.2:1. It is gone; this fails if it comes back.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { light, dark, type Theme } from '../lib/theme/tokens';
import { buttonPalette } from '../lib/theme/buttonPalette';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

function channel(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('button contrast', () => {
  it('every variant clears 4.5:1 for its label in the shipped theme', () => {
    const palette = buttonPalette(light, 'light');
    const bad: string[] = [];
    for (const [name, spec] of Object.entries(palette)) {
      // Variants with a gradient plate are measured against the darkest stop,
      // which is where the label is hardest to read.
      const plate = (spec.plate?.[spec.plate.length - 1] ?? spec.bg) as string;
      const r = ratio(spec.fg, plate);
      if (r < 4.5) bad.push(`${name}: ${r.toFixed(2)}:1 (${spec.fg} on ${plate})`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
  });

  it('no variant paints its label the same colour as its plate', () => {
    for (const mode of ['light', 'dark'] as const) {
      const theme: Theme = mode === 'light' ? light : dark;
      const palette = buttonPalette(theme, mode);
      for (const [name, spec] of Object.entries(palette)) {
        expect(spec.fg.toLowerCase(), `${name} fg === bg`).not.toBe(spec.bg.toLowerCase());
      }
    }
  });

  it('the pressed plate stays readable too', () => {
    const palette = buttonPalette(light, 'light');
    for (const [name, spec] of Object.entries(palette)) {
      expect(ratio(spec.fg, spec.heldBg), `${name} held`).toBeGreaterThan(3);
    }
  });
});

describe('one theme', () => {
  it('the provider resolves a single mode', () => {
    const src = read('lib/theme/ThemeProvider.tsx');
    // A hard-coded 'light' with no colour-scheme listener is the contract.
    expect(src).toContain("const mode = 'light' as const;");
    expect(src).not.toContain('useColorScheme');
    expect(src).toContain('const tokens: Theme = light;');
  });

  it('no screen branches on a dark mode', () => {
    const files = [
      'app/_layout.tsx',
      'app/(tabs)/_layout.tsx',
      'components/ChoplyTopBar.tsx',
      'components/ui.tsx',
      'components/Button.tsx',
    ];
    for (const f of files) {
      expect(read(f), `${f} still branches on dark`).not.toMatch(/mode\s*===\s*'dark'/);
    }
  });

  it('offers no appearance picker', () => {
    const src = read('app/settings/index.tsx');
    expect(src).not.toContain('Appearance');
    expect(src).not.toContain('setMode');
  });
});

describe('filled plates carry white labels', () => {
  it('onFilled is white in every theme', () => {
    for (const theme of [light, dark] as Theme[]) {
      expect(theme.onFilled).toBe('#FFFFFF');
    }
  });

  it('every filled variant of Button uses the white label', () => {
    for (const mode of ['light', 'dark'] as const) {
      const theme: Theme = mode === 'light' ? light : dark;
      const palette = buttonPalette(theme, mode);
      // `plate` is what makes a variant fill rather than draw a rule.
      for (const [name, spec] of Object.entries(palette)) {
        if (!spec.plate) continue;
        expect(spec.fg, `${name} is a filled plate`).toBe('#FFFFFF');
      }
    }
  });
});
