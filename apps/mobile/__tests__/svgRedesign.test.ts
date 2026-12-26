import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const mobileRoot = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(mobileRoot, p), 'utf8');

describe("The Cook's Ledger — the redesign contract", () => {
  it('draws every icon from one set, with weight tracking optical size', () => {
    const icon = read('components/Icon.tsx');
    // v4 moved the whole product onto Phosphor: one family with real optical
    // weights, and first-class cooking glyphs.
    expect(icon).toContain('phosphor-react-native');
    expect(icon).toContain('ICON_STROKE');
    expect(icon).toMatch(/weight = .*'regular'/);
    // The five legal sizes, and a snap so stray values cannot reintroduce the
    // 15-size noise the old app had.
    expect(icon).toContain('const SIZES = [14, 18, 20, 24, 32]');
    expect(icon).toContain('SIZES.reduce');
  });

  it('has no second icon system in any screen or shared component', () => {
    // v3 deleted the hand-drawn set outright (it was indigo from a discarded
    // world); absence is the strongest form of this contract.
    expect(existsSync(resolve(mobileRoot, 'components/SvgIcons.tsx'))).toBe(false);
    const files = [
      'app/(tabs)/_layout.tsx', 'components/ChoplyTopBar.tsx',
      'components/ProfileAvatar.tsx',
    ];
    for (const path of files) {
      const src = read(path);
      expect(src, `${path} must not import the hand-drawn SVG set`).not.toContain('SvgIcons');
      expect(src, `${path} must not render a Svg* component`).not.toMatch(/<Svg[A-Z]/);
    }
  });

  it('sets the whole app in Inter, loaded from vendored files', () => {
    const type = read('lib/theme/type.ts');
    // v5: one face for the whole product, in the two weights that are bundled.
    expect(type).toContain('Inter_400Regular');
    expect(type).toContain('Inter_600SemiBold');
    expect(type).toContain('fontFamily.display');
    expect(type).toContain('fontFamily.system');
    // A custom family does not synthesise weights, so nothing in the scale may
    // ask for a bold that the files cannot render.
    expect(type, 'weights ride on the family name').not.toMatch(/fontWeight: '(500|600|700)'/);
    // The files are vendored: the app must not wait on a font CDN to paint.
    const loader = read('lib/theme/useDisplayFont.ts');
    expect(loader).toContain("require('../../assets/fonts/Inter-Regular.otf')");
    expect(loader).toContain("require('../../assets/fonts/Inter-SemiBold.otf')");
    expect(loader).not.toContain('@expo-google-fonts');
    expect(existsSync(resolve(mobileRoot, 'assets/fonts/Inter-Regular.otf'))).toBe(true);
    expect(existsSync(resolve(mobileRoot, 'assets/fonts/Inter-SemiBold.otf'))).toBe(true);
  });

  it('leads with a pure neutral, not a brand hue', () => {
    const tokens = read('lib/theme/tokens.ts');
    // v3 (Paper & Ink): the lead is ink from a neutral ramp, and the SVG
    // supplies the hairline the whole chrome is drawn with. Every superseded
    // brand hue must be gone, not merely unused.
    expect(tokens).toContain('export const ramp = {');
    expect(tokens).toContain("hairline: '#E0E0E0'");
    for (const gone of ['#170249', '#B7A6F0', '#221A14', '#B34700', '#0F766E']) {
      expect(tokens, `${gone} belongs to a superseded world`).not.toContain(gone);
    }
  });

  it('is a rounded-rectangle scale, never a capsule', () => {
    const tokens = read('lib/theme/tokens.ts');
    const radius = tokens.match(/export const radius = \{([^}]*)\}/);
    expect(radius).toBeTruthy();
    // v5 rounder: control -> card -> sheet is strictly increasing, and the card
    // curve is large enough to read as a rounded rectangle...
    const body = radius![1] ?? '';
    const num = (key: string) => Number(body.match(new RegExp(`${key}: (\\d+)`))?.[1] ?? NaN);
    const control = num('control');
    const card = num('card');
    const sheet = num('sheet');
    expect(control).toBeLessThan(card);
    expect(card).toBeLessThanOrEqual(sheet);
    expect(card, 'a card must look rounded, not square').toBeGreaterThanOrEqual(24);
    // ...and small enough that it is clamped only on the very smallest plate:
    // radius > half the height would turn an 84pt row into a capsule.
    expect(card, 'above 42 the 84pt row becomes a pill').toBeLessThanOrEqual(42);
  });

  it('keeps the dock at the SVG geometry, drawn from the base file\'s own paths', () => {
    const src = read('app/(tabs)/_layout.tsx');
    // v3 goes back to the base file's own numbers — a 340x60 pill (radius 30)
    // with glyph-only slots — capped to the viewport so a 320pt device cannot
    // clip the outer tabs.
    expect(src).toContain('const pillWidth = layout.dockWidth;');
    expect(src).toContain('const DOCK_HEIGHT = 60');
    expect(read('lib/theme/layout.ts')).toContain('dockWidth: Math.min(340, width - spacing[4] * 2)');
    // v4 renders the artwork's five glyphs verbatim inside the dock viewBox
    // instead of redrawing them with a generic icon set.
    expect(src).toContain('DockGlyphPaths');
    expect(read('components/DockGlyphs.tsx')).toContain('DOCK_VIEWBOX = { x: 30, y: 780, width: 340, height: 60 }');
    // The four navigable slots plus the centre action, keyed by glyph index
    // into the artwork rather than by icon name.
    for (const key of ["key: 'home'", "key: 'library'", "key: 'pantry'", "key: 'community'"]) {
      expect(src, `dock slot ${key}`).toContain(key);
    }
    // The centre slot is the action, and it keeps the label the E2E relies on.
    expect(src).toContain('accessibilityLabel="Add recipe or start a session"');
    // A tablist, not five buttons: the dock is navigation.
    expect(src).toContain('accessibilityRole="tab"');
    expect(src).toContain('accessibilityState={{ selected }}');
  });

  it('keeps the top bar geometry and a 44px accessible avatar target', () => {
    const src = read('components/ChoplyTopBar.tsx');
    // v1 drew a 37x38 squircle from the SVG; v2 puts every chrome control on the
    // 44pt tap floor.
    expect(src).toContain('width: 44');
    expect(src).toContain('height: 44');
    expect(src).toContain('width: 44');
    expect(src).toContain('height: 44');
    // The pill's first control is the notification bell (it opens the
    // notification center and carries the unread badge); the AI entry point
    // lives in the dock and on home, not in the chrome.
    expect(src).toContain('name="bell"');
    expect(src).toContain("router.push('/notifications')");
    expect(src).toContain('useUnreadNotificationCount');
    expect(src).toContain('calendar-days');
    // The provider photo (Google, via Clerk's imageUrl) is preferred, and the
    // display name drives the monogram fallback when there is no photo.
    expect(src).toContain('uri={user?.avatarUrl}');
    expect(src).toContain('name={user?.displayName}');
  });

  it('renders the floating dock from the root layout', () => {
    expect(read('app/_layout.tsx')).toContain('<FloatingDock />');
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

  it('keeps the live session dark and subtitles on a heavy scrim', () => {
    const session = read('app/partner/session/[id].tsx');
    expect(session).toContain("setTransientMode('dark')");
    // v4 moved the scrim onto the warm-black stage colour; the job is the same.
    expect(read('lib/theme/tokens.ts')).toMatch(/scrim: 'rgba\(20, 10, 8, 0\.72\)'/);
  });
});

describe('v2 — motion and data-viz contract', () => {
  it('every motion primitive honours Reduce Motion', () => {
    // The web libraries these were ported from ship no reduce-motion handling;
    // that must not become our regression.
    for (const path of [
      'lib/motion/usePressSpring.ts',
      'lib/motion/AnimatedNumber.tsx',
      'components/SegmentedControl.tsx',
      'components/charts/AreaChart.tsx',
      'components/charts/RingGauge.tsx',
    ]) {
      expect(read(path), `${path} must read useReducedMotion`).toContain('useReducedMotion');
    }
  });

  it('every chart names itself to assistive tech', () => {
    for (const path of [
      'components/charts/AreaChart.tsx',
      'components/charts/RingGauge.tsx',
      'components/charts/StreakStrip.tsx',
    ]) {
      expect(read(path), `${path} needs an accessibilityLabel`).toContain('accessibilityLabel');
    }
  });

  it('charts take their colour from the theme, never a literal', () => {
    const area = read('components/charts/AreaChart.tsx');
    expect(area).toContain('const theme = useTheme()');
    expect(area).toMatch(/color \?\? theme\./);
    // SVG gradient/clip ids are document-global: two charts on one screen would
    // otherwise share whichever rendered first.
    expect(area).toContain('useId');
  });

  it('the elevation ramp is the only source of shadow', () => {
    const card = read('components/Card.tsx');
    expect(card).toContain('elevation');
    expect(card).not.toContain('shadowOpacity');
  });
});
