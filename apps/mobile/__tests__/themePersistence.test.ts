// Theme persistence (P1-15) and the transient screen override it made necessary.
//
// `ThemeProvider` held the preference in a plain `useState`, so the user's
// choice was discarded on every app restart. Persisting it then exposed a
// second bug: the Partner session called `setMode('dark')` on mount and
// `setMode('system')` on unmount, so with a persisting setter it overwrote the
// user's theme just by starting a session, and reset an explicit 'light' back
// to 'system' on exit. Hence `setTransientMode`.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const provider = read('apps/mobile/lib/theme/ThemeProvider.tsx');
const appearance = read('apps/mobile/app/settings/appearance.tsx');
const partnerSession = read('apps/mobile/app/partner/session/[id].tsx');

describe('the theme preference is persisted', () => {
  it('reads the stored preference on mount', () => {
    expect(provider).toMatch(/storageGet\(THEME_KEY\)/);
    expect(provider).toMatch(/isPreference\(raw\)/);
  });

  it('writes the preference on change', () => {
    expect(provider).toMatch(/storageSet\(THEME_KEY, m\)/);
  });

  it('validates what it reads back rather than trusting storage', () => {
    expect(provider).toMatch(
      /const isPreference = \(v: unknown\): v is ThemePreference =>\s*v === 'light' \|\| v === 'dark' \|\| v === 'system'/,
    );
  });

  it('exposes a hydrated flag so a screen can wait for the real value', () => {
    expect(provider).toMatch(/hydrated: boolean/);
    expect(provider).toMatch(/setHydrated\(true\)/);
  });
});

describe('the persisted choice survives a screen-scoped override', () => {
  it('offers a transient override that is not persisted', () => {
    expect(provider).toMatch(/setTransientMode\(mode: 'light' \| 'dark' \| null\): void/);
  });

  it('the transient value wins for rendering only', () => {
    // Updated for C6: the resolved mode is now gated on a session, because the
    // app is pinned to light until the cook has authenticated. The invariant
    // this guard protects is unchanged — a transient override (the Partner
    // session) drives rendering without becoming the stored preference.
    expect(provider).toMatch(
      /const mode: 'light' \| 'dark' = signedIn \? \(transient \?\? resolved\) : 'light';/,
    );
  });

  it('pins the theme to light until there is a session (C6)', () => {
    // Pre-auth the theme is light regardless of the stored preference or the OS
    // scheme; the user's own choice takes over once signed in.
    expect(provider).toMatch(/const signedIn = !sessionLoading && Boolean\(user\)/);
    expect(provider).toMatch(/themeLocked: !signedIn/);
    // The default is light, not 'system' (C6).
    expect(provider).toMatch(/useState<ThemePreference>\('light'\)/);
  });

  it('the Partner session uses the transient setter, not the persisting one', () => {
    expect(partnerSession).toMatch(/theme\.setTransientMode\('dark'\)/);
    expect(partnerSession).toMatch(/theme\.setTransientMode\(null\)/);
    // Regression: the old calls would have written the user's preference.
    expect(partnerSession).not.toMatch(/theme\.setMode\(/);
  });

  it('setMode is still the persisting setter', () => {
    expect(provider).toMatch(/const setMode = useCallback\(\(m: ThemePreference\) => \{/);
    expect(provider).toMatch(/void storageSet\(THEME_KEY, m\)/);
  });
});

describe('the Appearance screen reflects the live preference', () => {
  it('reads preference from the provider instead of a local copy', () => {
    expect(appearance).toMatch(/const themeChoice = theme\.preference;/);
    expect(appearance).not.toMatch(/useState<ThemeChoice>\('system'\)/);
  });

  it('only writes through setMode', () => {
    expect(appearance).toMatch(/theme\.setMode\(choice\)/);
  });
});
