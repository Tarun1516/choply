// Every button label must be readable on its own plate, in both themes.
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

const MODES = [['light', light], ['dark', dark]] as const;

describe('button contrast', () => {
  for (const [mode, theme] of MODES) {
    it(`${mode}: every variant clears 4.5:1 at rest and pressed`, () => {
      const bad: string[] = [];
      for (const [name, spec] of Object.entries(buttonPalette(theme, mode))) {
        for (const [state, plate] of [['rest', spec.bg], ['held', spec.heldBg]] as const) {
          const r = ratio(spec.fg, plate);
          if (r < 4.5) bad.push(`${name} ${state}: ${r.toFixed(2)}:1 (${spec.fg} on ${plate})`);
        }
      }
      expect(bad, bad.join('\n')).toEqual([]);
    });
  }
});

describe('light and dark', () => {
  it('the provider follows the system unless the cook picks a mode', () => {
    const src = read('lib/theme/ThemeProvider.tsx');
    expect(src).toContain('useColorScheme');
    expect(src).toContain("useState<ThemePreference>('system')");
    expect(src).toContain("mode === 'dark' ? dark : light");
  });

  it('offers the appearance picker with all three choices', () => {
    expect(read('app/settings/index.tsx')).toContain('/settings/appearance');
    expect(read('app/settings/appearance.tsx')).toContain("['system', 'light', 'dark']");
  });

  it('the status bar follows the theme', () => {
    expect(read('app/_layout.tsx')).toContain("style={theme.mode === 'dark' ? 'light' : 'dark'}");
  });
});
