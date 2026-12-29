// The theme is the authority: every colour the app renders comes from the
// light/dark token sets in @uneats/config, corners are square, depth is a hard
// offset shadow, and every real text pairing stays legible in BOTH themes.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dark, light, radius, shadows, spacing, themeColors, type Theme } from '../lib/theme/tokens';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** Composite a translucent tint over the plate it sits on. */
function flatten(color: string, over: string): string {
  const m = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (!m) return color;
  const alpha = Number(m[4]);
  const out = [1, 2, 3].map((i) => Math.round(Number(m[i]) * alpha + parseInt(over.slice(2 * i - 1, 2 * i + 1), 16) * (1 - alpha)));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
function ratio(a: string, b: string, under: string): number {
  const [hi, lo] = [luminance(flatten(a, under)), luminance(flatten(b, under))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);

describe('theme tokens', () => {
  it('keeps both themes on the same key set', () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
  });

  it('carries the theme values through unchanged', () => {
    for (const [mode, t] of [['light', light], ['dark', dark]] as const) {
      const c = themeColors[mode];
      expect([t.bg, t.text, t.surface, t.primary, t.secondary, t.surfaceMuted, t.border, t.input, t.destructive])
        .toEqual([c.background, c.foreground, c.card, c.primary, c.secondary, c.muted, c.border, c.input, c.destructive]);
    }
  });

  it('introduces no colour of its own beyond two documented legibility steps', () => {
    const allowed = new Set<string>([
      ...Object.values(themeColors.light), ...Object.values(themeColors.dark),
      '#FFFFFF', '#000000', '#F4453C', '#848484',
    ]);
    for (const theme of [light, dark]) {
      for (const [key, value] of Object.entries(theme)) {
        if (isHex(value)) expect(allowed.has(value), `${key} = ${value}`).toBe(true);
        else expect(value, key).toMatch(/^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*[\d.]+\)$/);
      }
    }
  });

  it('is square (--radius: 0rem)', () => {
    expect(Object.values(radius).every((r) => r === 0)).toBe(true);
  });

  it('casts hard offset shadows: 3px in light, 5px with 1px spread in dark', () => {
    for (const value of Object.values(shadows.light)) expect(value).toMatch(/^3px 3px 0px 0px /);
    for (const value of Object.values(shadows.dark)) expect(value).toMatch(/^5px 5px 0px 1px /);
  });

  it('is on the 4pt spacing grid', () => {
    for (const v of Object.values(spacing)) expect(v % 4).toBe(0);
  });

  it('screens never hardcode hex', () => {
    for (const file of ['app/(tabs)/home.tsx', 'app/(tabs)/library.tsx', 'app/recipe/[id].tsx']) {
      expect(read(file)).not.toMatch(/#[0-9a-fA-F]{6}/);
    }
  });
});

describe('theme contrast (WCAG on the real pairings)', () => {
  const pairings = (t: Theme): [string, string, string, number][] => [
    ['body text on the page', t.text, t.bg, 4.5],
    ['body text on a plate', t.text, t.surface, 4.5],
    ['secondary text on the page', t.textSecondary, t.bg, 4.5],
    ['secondary text on a plate', t.textSecondary, t.surface, 4.5],
    ['secondary text on a muted plate', t.textSecondary, t.surfaceMuted, 4.5],
    ['red text on the page', t.primaryText, t.bg, 4.5],
    ['red text on a plate', t.primaryText, t.surface, 4.5],
    ['error text on a plate', t.error, t.surface, 4.5],
    ['label on the action plate', t.onPrimary, t.primary, 4.5],
    ['label on the pressed action plate', t.onPrimary, t.primaryPressed, 4.5],
    ['label on the destructive plate', t.onDestructive, t.destructive, 4.5],
    ['label on the secondary plate', t.onSecondary, t.secondary, 4.5],
    ['label on the assistant plate', t.onAi, t.ai, 4.5],
    ['inverse label', t.onInverseSurface, t.inverseSurface, 4.5],
    ['sidebar text', t.sidebarText, t.sidebar, 4.5],
    // The live dock glyph is a graphic, so the 3:1 floor applies.
    ['active tab glyph', t.sidebarAccentText, t.sidebarAccent, 3],
  ];

  for (const [name, theme] of [['light', light], ['dark', dark]] as const) {
    it(`${name}: every pairing clears its floor`, () => {
      for (const [label, fg, bg, floor] of pairings(theme)) {
        const r = ratio(fg, bg, theme.surface);
        expect(r, `${label}: ${fg} on ${bg} = ${r.toFixed(2)}:1, needs ${floor}`).toBeGreaterThanOrEqual(floor);
      }
    });
  }
});
