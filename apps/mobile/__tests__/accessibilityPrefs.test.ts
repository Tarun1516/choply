// design_changes.md §9 — reduced motion, reduced transparency and high text
// contrast. The app previously read none of the OS accessibility settings.
//
// These are source guards in the same style as themePersistence/themeContrast:
// the hook must keep reading and subscribing to all three settings, the live
// subtitle scrim must become opaque under Reduce Transparency, and the theme
// must promote secondary text under High Text Contrast.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const hook = read('apps/mobile/lib/theme/useAccessibilityPrefs.ts');
const overlay = read('apps/mobile/components/SubtitleOverlay.tsx');
const provider = read('apps/mobile/lib/theme/ThemeProvider.tsx');

describe('accessibility display preferences are read from the OS', () => {
  it('queries all three settings on mount', () => {
    expect(hook).toMatch(/AccessibilityInfo\.isReduceMotionEnabled/);
    expect(hook).toMatch(/AccessibilityInfo\.isReduceTransparencyEnabled/);
    expect(hook).toMatch(/AccessibilityInfo\.isHighTextContrastEnabled/);
  });

  it('subscribes to live changes and removes the listeners', () => {
    expect(hook).toMatch(/addEventListener\('reduceMotionChanged'/);
    expect(hook).toMatch(/addEventListener\('reduceTransparencyChanged'/);
    expect(hook).toMatch(/addEventListener\('highTextContrastChanged'/);
    expect(hook).toMatch(/sub\.remove\(\)/);
  });

  it('exposes a useReducedMotion() hook for motion-sensitive surfaces', () => {
    expect(hook).toMatch(/export function useReducedMotion\(\): boolean/);
  });

  it('guards iOS- and Android-only APIs by platform', () => {
    expect(hook).toMatch(/Platform\.OS === 'ios'/);
    expect(hook).toMatch(/Platform\.OS === 'android'/);
  });
});

describe('Reduce Transparency replaces the subtitle scrim', () => {
  it('uses the preference instead of the fixed 70% scrim', () => {
    expect(overlay).toMatch(/reduceTransparency \? OPAQUE_SCRIM : theme\.scrim/);
  });

  it('the opaque equivalent is 95% black', () => {
    expect(overlay).toMatch(/rgba\(0,0,0,0\.95\)/);
  });
});

describe('High Text Contrast promotes secondary text', () => {
  it('overrides textSecondary with the full-contrast text token', () => {
    expect(provider).toMatch(/textSecondary: tokens\.text/);
  });

  it('recomputes the theme when the setting changes', () => {
    expect(provider).toMatch(/highTextContrast/);
  });
});
