import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('brand assets', () => {
  it('launcher config uses the new Uneats red tile, not a superseded world', () => {
    const app = JSON.parse(read('app.json')).expo;
    // Adaptive icons composite the foreground over this colour; it must match
    // the red field of the Uneats_logo.png master (assets/logo/), because the
    // foreground mark is cut from that same file.
    expect(app.android.adaptiveIcon.backgroundColor).toBe('#C8242B');
    expect(app.splash.backgroundColor).toBe('#C8242B');
  });

  it('AppLogo is the wordmark artwork, not a second copy set in type', () => {
    const src = read('components/AppLogo.tsx');
    expect(src).toContain('AppIcon.logo');
    expect(src).not.toContain('AppText');
  });

  it('screens do not use emoji as icon glyphs', () => {
    for (const p of ['app/recipe/edit.tsx', 'app/(tabs)/library.tsx']) {
      const src = read(p);
      expect(src).not.toMatch(/[✓✕✗✔]/);
    }
  });
});
