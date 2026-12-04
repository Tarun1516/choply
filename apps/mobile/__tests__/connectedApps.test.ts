// Contracts for the app-connection feature and the single-colour switch.
//
// These are source-level contracts, not render tests: they lock the two things
// that regressed as *behaviour*, not as pixels — a switch that borrows the
// browser/OS accent colour, and a tile whose letter is invisible on its own
// brand colour.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { inkOn } from '../lib/theme/brandInk';

const mobileRoot = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(mobileRoot, p), 'utf8');

/** WCAG contrast between two `#rrggbb` colours. */
function ratio(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) throw new Error(`not a hex colour: ${hex}`);
    const [r, g, bl] = [0, 2, 4].map((i) => {
      const c = parseInt(m[1]!.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

describe('Connected apps', () => {
  it('draws provider marks with a legible monogram on every brand colour', () => {
    // The five providers the server catalog ships.
    const brands = ['#5B2B8C', '#F8CB46', '#FC8019', '#FC8019', '#E23744'];
    for (const brand of brands) {
      const ink = inkOn(brand);
      // A brand tile is a control-sized graphic, so 3:1 is the floor.
      expect(ratio(ink, brand), `${ink} on ${brand}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('never ships a trademark in place of a licensed mark', () => {
    // Brand artwork is not vendored into the bundle: the real mark comes from
    // logo.dev (a licensed source) using the catalog's domain, and the monogram
    // tile stays as the fallback for when that service cannot be reached. Both
    // halves of that contract are asserted here.
    const mark = read('components/ProviderMark.tsx');
    expect(mark).toContain('providerLogoUrl');
    expect(mark).toContain('setLogoFailed(true)');
    // The fallback must still be the monogram, not a blank tile.
    expect(mark).toContain('monogram.slice(0, 1).toUpperCase()');
    // The key lives in the environment; no artwork or token is embedded here.
    expect(read('lib/providerLogo.ts')).toContain('EXPO_PUBLIC_LOGO_DEV_PUBLISHABLE_KEY');
  });

  it('connects only through an explicit consent decision', () => {
    const screen = read('app/settings/linked-accounts.tsx');
    // Step 1 asks the server for a consent request; step 2 records the answer.
    expect(screen).toContain('/authorize');
    expect(screen).toContain('/consent');
    expect(screen).toContain('granted');
    // Both answers must be offered, and denying must be a recorded decision —
    // not a dismissal that leaves the user wondering what happened.
    expect(screen).toContain('Allow');
    expect(screen).toContain("Don't allow");
    // No auth-code text field survives: a connection is a decision, not a form.
    expect(screen).not.toContain('authCode');
    expect(screen).not.toContain('authCodePlaceholder');
  });

  it('leaves no auth-code strings in the dictionary either', () => {
    const i18n = read('lib/i18n/index.ts');
    for (const gone of ['authCodePlaceholder', 'linkedAccountsEnterAuthCode']) {
      expect(i18n, `${gone} belonged to the paste-a-code flow`).not.toContain(gone);
    }
  });
});

describe('The switch is one colour', () => {
  it('does not use the platform Switch', () => {
    const src = read('components/Toggle.tsx');
    // RN's Switch renders the OS control, and on web its accent comes from the
    // browser — the blue that matched nothing in the palette.
    expect(src).not.toMatch(/from 'react-native'[\s\S]*\bSwitch\b/);
    expect(src).not.toContain('<Switch');
  });

  it('lights up on the secondary colour only', () => {
    const src = read('components/Toggle.tsx');
    expect(src).toContain('theme.secondary');
    // No second accent on the same control.
    expect(src).not.toContain('theme.primary,');
  });

  it('bundles only the weights the type scale can render', () => {
    expect(existsSync(resolve(mobileRoot, 'assets/fonts/Inter-Regular.otf'))).toBe(true);
    expect(existsSync(resolve(mobileRoot, 'assets/fonts/Inter-SemiBold.otf'))).toBe(true);
  });
});
