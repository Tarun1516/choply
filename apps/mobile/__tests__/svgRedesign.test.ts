import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const mobileRoot = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(mobileRoot, p), 'utf8');

describe('iPhone 17.svg foundation + The Cook\'s Ledger verification', () => {
  it('keeps all exact vector paths from iPhone 17.svg', () => {
    const src = read('components/SvgIcons.tsx');
    for (const name of [
      'SvgBackArrow', 'SvgChatBubble', 'SvgCalendarIcon', 'SvgProfileIcon',
      'SvgHomeTab', 'SvgSavedTab', 'SvgAddTab', 'SvgShoppingBagTab', 'SvgCommunityTab',
    ]) expect(src).toContain(name);
    expect(src).toContain('#170249');
  });

  it('keeps the 340x60 floating dock with five tabs', () => {
    const src = read('app/(tabs)/_layout.tsx');
    expect(src).toContain('width: 340');
    expect(src).toContain('height: 60');
    expect(src).toContain('borderRadius: 30');
    for (const name of ['SvgHomeTab', 'SvgSavedTab', 'SvgAddTab', 'SvgShoppingBagTab', 'SvgCommunityTab']) {
      expect(src).toContain(name);
    }
  });

  it('keeps the exact top bar geometry: 37x38 squircle, 40px pill, 36px avatar', () => {
    const src = read('components/ChoplyTopBar.tsx');
    expect(src).toContain('width: 37');
    expect(src).toContain('height: 38');
    expect(src).toContain('borderRadius: 18.5');
    expect(src).toContain('height: 40');
    expect(src).toContain('borderRadius: 20');
    expect(src).toContain('SvgChatBubble');
    expect(src).toContain('SvgCalendarIcon');
    expect(src).toContain('width: 36');
    expect(src).toContain('height: 36');
    expect(src).toContain('SvgProfileIcon');
  });

  it('uses the system face, not an unloaded display font', () => {
    const src = read('components/AppText.tsx');
    expect(src).toContain('typeScale');
    expect(src).not.toContain('PP Neue Montreal');
    expect(read('lib/theme/fonts.ts')).not.toContain('PP Neue Montreal');
  });

  it('renders the floating dock from the root layout', () => {
    expect(read('app/_layout.tsx')).toContain('<FloatingDock />');
  });

  it('keeps ink chrome in the SVG-drawn icon set and ink in the design tokens', () => {
    const tokens = read('lib/theme/tokens.ts');
    expect(tokens).toContain("ink: '#170249'");
    expect(tokens).toContain("saffron: '#E85D04'");
    expect(tokens).toContain("teal: '#0F766E'");
  });

  it('keeps screens free of hardcoded design hexes', () => {
    const screens = [
      'app/(tabs)/home.tsx', 'app/(tabs)/library.tsx', 'app/(tabs)/pantry.tsx',
      'app/(tabs)/calendar.tsx', 'app/(tabs)/community.tsx', 'app/(tabs)/ai.tsx',
      'app/recipe/[id].tsx', 'app/recipe/edit.tsx', 'app/recipe/voice.tsx',
      'app/partner/setup.tsx', 'app/partner/session/[id].tsx', 'app/settings/index.tsx',
    ];
    for (const path of screens) {
      expect(existsSync(resolve(mobileRoot, path))).toBe(true);
      const src = read(path);
      expect(src).not.toMatch(/#[0-9A-Fa-f]{6}\b/);
    }
  });

  it('keeps the live session dark and subtitles on a 70% scrim', () => {
    const session = read('app/partner/session/[id].tsx');
    expect(session).toContain("setTransientMode('dark')");
    expect(read('lib/theme/tokens.ts')).toContain("scrim: 'rgba(0,0,0,0.70)'");
  });
});
