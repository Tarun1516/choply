import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('brand assets', () => {
  it('launcher config uses the v4 ember tile, not the discarded indigo world', () => {
    const app = JSON.parse(read('app.json')).expo;
    // Adaptive icons composite the foreground over this colour; it must be the
    // brand ink, because the old #DDF4C6 turnip-green is what made the app read
    // as a different product.
    expect(app.android.adaptiveIcon.backgroundColor).toBe('#DB1A1A');
    expect(app.splash.backgroundColor).toBe('#FFF6F6');
  });

  it('AppLogo follows the type scale (no 800-weight display wordmark)', () => {
    const src = read('components/AppLogo.tsx');
    expect(src).not.toContain("fontWeight: '800'");
    expect(src).toContain("fontWeight: '600'");
    // The mark carries its own ink tile; painting another square behind it
    // showed as a corner halo.
    expect(src).not.toContain('backgroundColor: theme.primarySoft');
  });

  it('screens do not use emoji as icon glyphs', () => {
    for (const p of ['app/recipe/edit.tsx', 'app/(tabs)/library.tsx']) {
      const src = read(p);
      expect(src).not.toMatch(/[✓✕✗✔]/);
    }
  });
});
