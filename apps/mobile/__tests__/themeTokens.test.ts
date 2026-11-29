// Theme authority tests (DESIGN.md): the mobile tokens file is the single
// colour/type authority — the screens must derive everything from it, and the
// live-session dark override must exist as a token set.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');

describe('theme tokens (Cook\u2019s Ledger authority)', () => {
  const tokens = read('lib/theme/tokens.ts');

  it('carries the ink/saffron/teal brand triad in both modes', () => {
    expect(tokens).toContain('#170249'); // ink
    expect(tokens).toContain('#E85D04'); // saffron
    expect(tokens).toContain('#0F766E'); // teal (AI accent)
    expect(tokens).toContain('#38D4BE'); // dark-mode AI
  });

  it('keeps the live dark world separate from light', () => {
    expect(tokens).toContain('#16110C'); // dark bg
    expect(tokens).toContain('#F3EBE1'); // dark text
  });

  it('exposes an onScrim for the subtitle overlay (white text + scrim)', () => {
    expect(tokens).toContain('onScrim');
    expect(tokens).toContain('scrim');
  });

  it('is on the 4pt spacing grid', () => {
    // spacing exports must all be multiples of 4
    const m = tokens.match(/export const spacing = \{([\s\S]*?)\} as const/);
    expect(m).toBeTruthy();
    const values = [...m![1]!.matchAll(/:\s*(\d+)/g)].map((x) => Number(x[1]));
    expect(values.length).toBeGreaterThan(0);
    for (const v of values) expect(v % 4).toBe(0);
  });

  it('screens never hardcode hex (anti-goal)', () => {
    const screen = read('app/(tabs)/home.tsx') + read('app/(tabs)/library.tsx') + read('app/partner/setup.tsx');
    const hexes = screen.match(/#[0-9a-fA-F]{6}\b/g) ?? [];
    // The root layout pins the two world backgrounds; screens must not.
    expect(hexes).toEqual([]);
  });  it('system face only — no custom font loading', () => {
    const type = read('lib/theme/type.ts');
    expect(type).toContain("Platform.OS === 'ios' ? 'System' : undefined");
    expect(type).not.toMatch(/PP Neue|NeueMontreal/i);
  });
});
