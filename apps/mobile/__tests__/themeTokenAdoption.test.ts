// Guards the hex → theme-token conversion.
//
// The codemod was written to replace light-palette hex literals with semantic
// tokens. It surfaced a real defect: ~20 screens were fully inline-styled and
// bound no theme at all, so they never followed the persisted light/dark
// preference. They now call useTheme(). This test keeps both halves true: the
// hexes stay converted, and the screens stay bound to a live theme.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const screens = [
  'app/(auth)/welcome.tsx',
  'app/(auth)/onboarding.tsx',
  // (auth)/signup.tsx is deliberately absent: after C7 it is a thin route that
  // only picks an AuthView mode. All of its styling lives in the shared
  // component below, which is what actually binds a theme now.
  'components/ClerkAuthView.tsx',
  'app/agents/index.tsx',
  'app/agents/history.tsx',
  'app/agents/run/[id].tsx',
  'app/ai/history.tsx',
  'app/ai/chat/[id].tsx',
  'app/(tabs)/calendar.tsx',
  'app/language.tsx',
  'app/settings/linked-accounts.tsx',
  'app/workspaces/index.tsx',
  'app/workspaces/[id]/index.tsx',
  'app/workspaces/[id]/members.tsx',
  'app/workspaces/[id]/roles.tsx',
  'app/workspaces/[id]/audit.tsx',
  'app/memory/index.tsx',
];

// Light-palette values that have an exact, context-free semantic equivalent.
// Any of these appearing as a raw literal means the conversion regressed.
//
// `#1C1917` (theme.text) is deliberately NOT in this list. It is almost always
// the text colour of a `#FFFFFF` card: converting the text to theme.text while
// the card is still hardcoded white yields near-white text on white in dark
// mode. Those pairs need converting together (text + surface) and are tracked
// as a separate follow-up rather than risked here.
const converted = ['#E85D04', '#FFFBF7', '#0F766E', '#E7E0D8', '#F5EDE6', '#E6F4F1', '#F5EDE6'];

describe('semantic tokens replaced hardcoded light-palette hex', () => {
  it.each(screens)('%s has no converted hex left', (f) => {
    const src = read(`apps/mobile/${f}`);
    for (const hex of converted) {
      expect(src.includes(`'${hex}'`), `${f} still hardcodes ${hex}`).toBe(false);
      expect(src.includes(`"${hex}"`), `${f} still hardcodes ${hex}`).toBe(false);
    }
  });

  it('the saffron pair keeps primaryText available for small text', () => {
    // The reason #E85D04 must never come back on a label: the palette ships
    // primaryText precisely because saffron fails contrast as small text.
    // Read the source so this does not depend on the package's module resolution.
    const src = read('packages/config/src/theme/tokens.ts');
    const primary = /primary:\s*palette\.saffron/.test(src);
    const primaryText = /primaryText:\s*palette\.tandoorClay/.test(src);
    expect(primary).toBe(true);
    expect(primaryText).toBe(true);
  });
});

describe('every themed screen binds a live theme', () => {
  it.each(screens)('%s calls useTheme()', (f) => {
    expect(read(`apps/mobile/${f}`)).toMatch(/const theme = useTheme\(\)/);
  });
});

describe('theme-derived style objects live inside the component', () => {
  it('language.tsx builds its stylesheet from the theme', () => {
    const src = read('apps/mobile/app/language.tsx');
    expect(src).toMatch(/const makeStyles = \(theme: Theme\)/);
    expect(src).toMatch(/useMemo\(\(\) => makeStyles\(theme\), \[theme\]\)/);
  });

  it('onboarding/ClerkAuthView/memory no longer reference theme at module scope', () => {
    // A `theme.` reference before the component body cannot resolve, so these
    // would have been the original TS2304 failures. A file that references the
    // theme nowhere at all (the thin (auth)/signup route) trivially satisfies
    // this, so -1 counts as a pass rather than a failure.
    for (const f of ['app/(auth)/onboarding.tsx', 'components/ClerkAuthView.tsx', 'app/memory/index.tsx']) {
      const src = read(`apps/mobile/${f}`);
      const firstTheme = src.indexOf('theme.');
      const compStart = src.search(/^export default function/m);
      expect(
        firstTheme === -1 || firstTheme > compStart,
        `${f} has a module-scope theme reference`,
      ).toBe(true);
    }
  });
});
