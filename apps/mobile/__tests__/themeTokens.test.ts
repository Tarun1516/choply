// Theme authority tests (DESIGN.md v4): the mobile tokens file is the single
// colour/type authority — the screens must derive everything from it.
//
// v4 replaced the strict monochrome world ("Paper & Ink") with "Pantry Warmth":
// warm paper, an ember action, teal information, sage confirmation, ochre
// caution. These tests guard the three things that are easy to lose by
// accident — that the four colour families stay four (no fifth accent drifting
// in), that every real text pairing stays legible in BOTH themes, and that the
// navigation chrome still matches `iPhone 17.svg` verbatim.
//
// The math is the spec: a hand-edited token that would be unreadable in the
// field fails here instead.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { allowedHueFamilies, dark, hue, light, radius, ramp, spacing, svg } from '../lib/theme/tokens';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');

// ── WCAG 2.x relative luminance ──────────────────────────────────────────
const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16) / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
/** Half the tokens are translucent tints; measure them over the plate they sit on. */
function flatten(color: string, over: string): string {
  const m = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (!m) return color;
  const alpha = Number(m[4]);
  const under = [1, 3, 5].map((i) => parseInt(over.slice(i, i + 2), 16));
  const out = [1, 2, 3].map((i) => {
    const top = Number(m[i]);
    return Math.round(top * alpha + under[i - 1]! * (1 - alpha));
  });
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function ratio(a: string, b: string, under = '#FFFFFF'): number {
  const [hi, lo] = [luminance(flatten(a, under)), luminance(flatten(b, under))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const BODY = 4.5; // WCAG AA for body text
const EDGE = 1.05; // the point at which a fill difference is perceptible at all
const HAIRLINE = 1.1;

const isHex = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);
const hexes = (t: Record<string, string>) => Object.entries(t).filter(([, v]) => isHex(v)) as [string, string][];

describe('theme tokens (Pantry Warmth)', () => {
  it('keeps both themes on the same key set, so the Theme type is honest', () => {
    expect(Object.keys(light).sort()).toEqual(Object.keys(dark).sort());
  });

  it('ships every colour as a raw 6-digit hex or an rgba() string', () => {
    for (const theme of [light, dark]) {
      for (const [key, value] of Object.entries(theme)) {
        const ok = isHex(value) || /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*[\d.]+\)$/.test(value);
        expect(ok, `${key} = ${value}`).toBe(true);
      }
    }
  });

  it('keeps the warm ramp monotonic in value, darkest at n1000', () => {
    const steps = Object.keys(ramp) as (keyof typeof ramp)[];
    const lums = steps.map((k) => luminance(ramp[k]));
    for (let i = 1; i < lums.length; i += 1) {
      expect(lums[i]!, `${steps[i]} must be darker than ${steps[i - 1]}`).toBeLessThan(lums[i - 1]!);
    }
    expect(ramp.n0).toBe('#FFFFFF');
    expect(ramp.n1000).toBe('#000000');
  });

  it('is warm paper, not grey paper: the mid steps carry a little red over blue', () => {
    for (const key of ['n100', 'n150', 'n200', 'n600', 'n950'] as const) {
      const hex = ramp[key];
      const r = parseInt(hex.slice(1, 3), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      expect(r, `${key} (${hex}) should be warmer than it is cool`).toBeGreaterThan(b);
    }
  });

  it('stays inside the four sanctionned hue families', () => {
    // A fifth accent is how a system turns into a rainbow; anything saturated
    // must be one of the declared swatches.
    const allowed = new Set<string>(Object.values(allowedHueFamilies).flat());
    const sanctioned = new Set<string>([...Object.values(ramp), ...Object.values(hue), ...allowed]);
    for (const theme of [light, dark]) {
      for (const [key, value] of hexes(theme)) {
        expect(sanctioned.has(value.toUpperCase()) || sanctioned.has(value), `${key} = ${value} is an unsanctioned colour`).toBe(true);
      }
    }
  });

  it('keeps the SVG base geometry the chrome derives from', () => {
    expect(svg.canvas).toBe('#FFFFFF');
    expect(svg.glyph).toBe('#000000');
    expect(svg.hairline).toBe('#E0E0E0');
    expect(svg.dockWidth).toBe(340);
    expect(svg.dockHeight).toBe(60);
    expect(svg.dockRadius).toBe(30);
    expect(svg.shadowY).toBeCloseTo(9.081, 2);
    expect(svg.shadowBlur).toBeCloseTo(6.811, 2);
    expect(svg.strokeWidth).toBeCloseTo(1.3622, 3);
    expect(svg.frameWidth).toBe(402);
    expect(svg.frameHeight).toBe(874);
  });

  it('exposes an onScrim for the subtitle overlay', () => {
    expect(light.onScrim).toBe('#FFFFFF');
    expect(dark.onScrim).toBe('#FFFFFF');
  });

  it('is on the 4pt spacing grid', () => {
    for (const v of Object.values(spacing)) expect(v % 4).toBe(0);
    expect(radius.control).toBeLessThan(radius.card);
    expect(radius.card).toBeLessThanOrEqual(radius.sheet);
  });

  it('screens never hardcode hex (anti-goal)', () => {
    for (const file of ['app/(tabs)/home.tsx', 'app/(tabs)/library.tsx', 'app/recipe/[id].tsx']) {
      expect(read(file)).not.toMatch(/#[0-9a-fA-F]{6}/);
    }
  });
});

describe('theme contrast (WCAG on the real pairings)', () => {
  // [pair name, foreground, background, floor]
  const pairings = (t: typeof light | typeof dark): [string, string, string, number][] => [
    ['body text on a plate', t.text, t.surface, BODY],
    ['body text on the page', t.text, t.bg, BODY],
    ['secondary text on a plate', t.textSecondary, t.surface, BODY],
    ['secondary text on the page', t.textSecondary, t.bg, BODY],
    ['secondary text on a muted plate', t.textSecondary, t.surfaceMuted, BODY],
    ['label on the filled action plate', t.onPrimary, t.primary, BODY],
    ['action colour as text on paper', t.primaryText, t.surface, BODY],
    ['label on the information plate', t.onSecondary, t.secondary, BODY],
    ['info colour as text on paper', t.secondaryText, t.surface, BODY],
    ['label on the assistant plate', t.onAi, t.ai, BODY],
    ['success text on its soft fill', t.successText, t.successSoft, BODY],
    ['warning text on its soft fill', t.warningText, t.warningSoft, BODY],
    ['error colour as text on paper', t.error, t.surface, BODY],
    ['inverse label', t.onInverseSurface, t.inverseSurface, BODY],
    ['plate against the page', t.surface, t.bg, EDGE],
    ['muted plate against the page', t.surfaceMuted, t.bg, EDGE],
    ['hairline against the plate', t.border, t.surface, HAIRLINE],
    ['ink against paper', t.ink, t.surface, BODY],
  ];

  it('light theme: every pairing clears its floor', () => {
    for (const [name, fg, bg, floor] of pairings(light)) {
      const r = ratio(fg, bg, light.surface);
      expect(r, `${name}: ${fg} on ${bg} = ${r.toFixed(2)}:1, needs ${floor}`).toBeGreaterThanOrEqual(floor);
    }
  });

  it('dark theme: every pairing clears its floor', () => {
    for (const [name, fg, bg, floor] of pairings(dark)) {
      const r = ratio(fg, bg, dark.surface);
      expect(r, `${name}: ${fg} on ${bg} = ${r.toFixed(2)}:1, needs ${floor}`).toBeGreaterThanOrEqual(floor);
    }
  });

  it('the ember survives BOTH stages as text — the dark-mode failure this palette fixes', () => {
    // #DB1A1A reads 3.21:1 on a dark plate, which is why dark uses the lighter
    // step. This is the regression guard for "some things are invisible in dark
    // mode".
    expect(ratio(hue.ember, dark.surface)).toBeLessThan(BODY);
    expect(ratio(dark.primaryText, dark.surface)).toBeGreaterThanOrEqual(BODY);
    expect(ratio(light.primaryText, light.surface)).toBeGreaterThanOrEqual(BODY);
  });

  it('the action plate is one per screen: ember never doubles as the info colour', () => {
    expect(light.primary).not.toBe(light.secondary);
    expect(light.primary).not.toBe(light.ai);
    expect(dark.primary).not.toBe(dark.secondary);
  });

  it('never returns to the superseded worlds', () => {
    const all = JSON.stringify({ light, dark, ramp, hue, svg });
    // v1 Cook's Ledger and v2's violet/indigo experiments.
    for (const banned of ['#F5A623', '#E8A33D', '#0F766E', '#7C3AED', '#5B21B6', '#4C1D95', '#1E1B4B']) {
      expect(all).not.toContain(banned);
    }
    // …and not back to pure greys either: paper must stay warm.
    expect(ramp.n100).not.toBe('#F4F4F4');
    expect(ramp.n200).not.toBe('#E4E4E4');
  });
});
