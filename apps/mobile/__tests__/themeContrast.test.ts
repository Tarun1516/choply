// Contrast correctness for the semantic theme tokens (WCAG 2.1 AA).
//
// Why a test and not a spot-check: this tree had ~60 hardcoded whites. Card
// surfaces were `#FFFFFF` and button text was `color: '#fff'`, which meant a
// white label on a saffron/teal button and, worse, a still-white card under a
// near-white `theme.text` — literally unreadable in dark mode.
//
// The subtle part is that a *flipping* foreground token is wrong for surfaces
// that do NOT flip. `warning` (ghee) and `error` (chili) are identical in light
// and dark, so `onWarning`/`onError` are fixed rather than theme-dependent:
//   ghee  + white    = 3.19:1  -> FAILS AA
//   ghee  + castIron = 5.49:1  -> passes
//   chili + white    = 4.83:1  -> passes
//   chili + castIron = 3.62:1  -> FAILS
// Getting that backwards is invisible in one theme and broken in the other.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { light, dark, palette } from '@choply/config';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

/** WCAG 2.1 relative luminance. */
function luminance(hex: string): number {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const AA_NORMAL = 4.5;

describe('light theme surfaces meet AA against their paired foreground', () => {
  it('primary / onPrimary', () => {
    expect(contrast(light.primary, light.onPrimary)).toBeGreaterThanOrEqual(3.0); // large/bold only, per palette §10
  });
  it('ai / onAi', () => {
    expect(contrast(light.ai, light.onAi)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('warning / onWarning — the one that fails with white', () => {
    expect(contrast(light.warning, light.onWarning)).toBeGreaterThanOrEqual(AA_NORMAL);
    // Explicitly the failure this token exists to prevent.
    expect(contrast(light.warning, '#FFFFFF')).toBeLessThan(AA_NORMAL);
  });
  it('error / onError', () => {
    expect(contrast(light.error, light.onError)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('success / onSuccess', () => {
    expect(contrast(light.success, light.onSuccess)).toBeGreaterThanOrEqual(3.0);
  });
});

describe('dark theme surfaces meet AA', () => {
  it('primary / onPrimary', () => {
    expect(contrast(dark.primary, dark.onPrimary)).toBeGreaterThanOrEqual(3.0);
  });
  it('ai / onAi — bright teal needs DARK text', () => {
    expect(contrast(dark.ai, dark.onAi)).toBeGreaterThanOrEqual(AA_NORMAL);
    // White on bright teal is 1.86:1 — the reason onAi exists.
    expect(contrast(dark.ai, '#FFFFFF')).toBeLessThan(AA_NORMAL);
  });
  it('warning / onWarning', () => {
    expect(contrast(dark.warning, dark.onWarning)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('error / onError', () => {
    expect(contrast(dark.error, dark.onError)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('the un-flipping surfaces have un-flipping foregrounds', () => {
  // This is the invariant the whole `onWarning`/`onError`/`onSuccess` design
  // rests on: if the surface is identical in both themes, a flipping
  // foreground would put near-white text on amber in dark mode.
  for (const key of ['warning', 'error', 'success', 'secondary'] as const) {
    const onKey = `on${key[0]!.toUpperCase()}${key.slice(1)}` as 'onWarning' | 'onError' | 'onSuccess' | 'onSecondary';
    it(`${key} does not change between themes`, () => {
      expect((dark as never as Record<string, string>)[key]).toBe((light as never as Record<string, string>)[key]);
    });
    it(`${onKey} does not change between themes either`, () => {
      expect((dark as never as Record<string, string>)[onKey]).toBe((light as never as Record<string, string>)[onKey]);
    });
  }
});

describe('text tokens are legible on their backgrounds', () => {
  it('text on bg, both themes', () => {
    expect(contrast(light.text, light.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.text, dark.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('text on surface, both themes', () => {
    expect(contrast(light.text, light.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.text, dark.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('textSecondary on bg does not fall below AA for body copy', () => {
    expect(contrast(light.textSecondary, light.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.textSecondary, dark.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('primaryText stays distinct from primary', () => {
  it('saffron itself fails as small text, which is why primaryText exists', () => {
    // The palette ships primaryText (#BB4D00) precisely because saffron is
    // 3.50:1 on flour — fine for a bold 14pt label, not for body text.
    expect(contrast(palette.saffron, light.bg)).toBeLessThan(AA_NORMAL);
    expect(contrast(light.primaryText, light.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('amber text tokens are legible on their intended surfaces', () => {
  // Turmeric (2.1:1) and ghee (3.4:1) are fills, not text. The *Text tokens
  // exist for star ratings and "expiring soon" labels, so they must clear AA
  // at body size on both the page and card surfaces — in both themes.
  it('secondaryText meets AA in both themes', () => {
    expect(contrast(light.secondaryText, light.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(light.secondaryText, light.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.secondaryText, dark.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.secondaryText, dark.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('warningText meets AA in both themes', () => {
    expect(contrast(light.warningText, light.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(light.warningText, light.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.warningText, dark.bg)).toBeGreaterThanOrEqual(AA_NORMAL);
    expect(contrast(dark.warningText, dark.surface)).toBeGreaterThanOrEqual(AA_NORMAL);
  });
  it('the fill colours still fail as small light-mode text, which is why the *Text tokens exist', () => {
    expect(contrast(light.secondary, light.surface)).toBeLessThan(AA_NORMAL);
    expect(contrast(light.warning, light.surface)).toBeLessThan(AA_NORMAL);
  });
});

describe('subtitles read on the 70% black scrim', () => {
  // The live session forces dark mode, so dark.textInverse is what the
  // subtitle actually renders in. It used to be castIron — near-black on
  // black. Assert luminance rather than a specific hex so the token can be
  // re-pointed without losing the guarantee.
  it('dark.textInverse stays light (luminance > 0.5)', () => {
    expect(luminance(dark.textInverse)).toBeGreaterThan(0.5);
    expect(luminance(light.textInverse)).toBeGreaterThan(0.5);
  });
  it('onScrim is white in both themes and legible on black', () => {
    expect(light.onScrim).toBe(dark.onScrim);
    expect(luminance(dark.onScrim)).toBeGreaterThan(0.5);
    expect(contrast(dark.onScrim, '#000000')).toBeGreaterThanOrEqual(AA_NORMAL);
  });
});

describe('no hardcoded whites remain in components', () => {
  it('no component hardcodes a white background', () => {
    const offenders: string[] = [];
    for (const root of ['apps/mobile/app', 'apps/mobile/components']) {
      const stack = [join(repoRoot, root)];
      while (stack.length) {
        const cur = stack.pop()!;
        for (const e of readdirSync(cur, { withFileTypes: true })) {
          const p = join(cur, e.name);
          if (e.isDirectory()) stack.push(p);
          else if (e.name.endsWith('.tsx')) {
            const src = readFileSync(p, 'utf8');
            if (/backgroundColor:\s*['"]#(?:fff|FFF|ffffff|FFFFFF)['"]/.test(src)) {
              offenders.push(p.replace(`${repoRoot}/`, ''));
            }
          }
        }
      }
    }
    expect(offenders, 'white card/input backgrounds must be theme.surface').toEqual([]);
  });

  it('no component hardcodes white button text', () => {
    const offenders: string[] = [];
    for (const root of ['apps/mobile/app', 'apps/mobile/components']) {
      const stack = [join(repoRoot, root)];
      while (stack.length) {
        const cur = stack.pop()!;
        for (const e of readdirSync(cur, { withFileTypes: true })) {
          const p = join(cur, e.name);
          if (e.isDirectory()) stack.push(p);
          else if (e.name.endsWith('.tsx')) {
            const src = readFileSync(p, 'utf8');
            // ActivityIndicator on a coloured button is legitimate: it is a
            // platform spinner that ignores colours anyway.
            const hits = src.replace(/<ActivityIndicator[^>]*>/g, '').match(/color:\s*['"]#(?:fff|FFF|ffffff|FFFFFF)['"]/g);
            if (hits) offenders.push(`${p.replace(`${repoRoot}/`, '')} (${hits.length})`);
          }
        }
      }
    }
    expect(offenders, 'white button text must use theme.on*').toEqual([]);
  });
});

describe('the palette keeps its documented intent', () => {
  it('records why onWarning/onError exist', () => {
    const src = read('packages/config/src/theme/tokens.ts');
    expect(src).toMatch(/white is 3\.19:1|3\.19/);
    expect(src).toMatch(/not re-tinted/);
  });
});