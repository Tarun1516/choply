// Theme provider (T009, docs/11-Design-System §2.6): consumes the LOCKED
// semantic tokens from @choply/config — light/dark variants included — so no
// screen ever hardcodes a hex. Live Partner sessions force dark at the screen
// level via `useTheme().setMode('dark')` (docs/11 §7).
//
// The user's choice is PERSISTED. It used to be a plain `useState`, so the
// selection was silently reset to 'system' on every app restart and the
// Appearance screen's segmented control always re-rendered with "System"
// highlighted regardless of the live mode.
//
// Default and pre-auth behaviour (task C6): the app now opens in LIGHT, and
// stays light-only until the cook has authenticated. After sign-in the stored
// preference takes over and the Appearance screen controls light/dark. The lock
// is implemented here rather than per-screen so no screen can leak dark before
// login, and so the very first paint is light rather than flashing the OS
// scheme.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';
import { light, dark, type Theme } from './tokens';
import { storageGet, storageSet } from '../storage';
import { useOptionalSession } from '../session';
import { useAccessibilityPrefs } from './useAccessibilityPrefs';

export type { Theme };

/** The tri-state the user picks; `mode` is the resolved light/dark. */
export type ThemePreference = 'light' | 'dark' | 'system';

const THEME_KEY = 'choply.theme';

interface ThemeContextValue extends Theme {
  mode: 'light' | 'dark';
  /** The user's selection, including 'system'. */
  preference: ThemePreference;
  /** Persist the user's choice. Survives an app restart. */
  setMode(mode: ThemePreference): void;
  /**
   * Screen-scoped override that does NOT touch the persisted choice.
   * The Partner session forces dark; it must not overwrite what the user
   * picked, nor reset an explicit 'light' back to 'system' on exit.
   * Pass null to release.
   */
  setTransientMode(mode: 'light' | 'dark' | null): void;
  /** True until the persisted preference has been read back. */
  hydrated: boolean;
  /**
   * True while the theme is pinned to light because there is no session yet
   * (C6). The Appearance screen uses it to explain why the control cannot be
   * changed yet, rather than silently ignoring taps.
   */
  themeLocked: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const isPreference = (v: unknown): v is ThemePreference =>
  v === 'light' || v === 'dark' || v === 'system';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const { highTextContrast } = useAccessibilityPrefs();
  // ThemeProvider is mounted inside SessionProvider in app/_layout.tsx,
  // but handles standalone / test mounts gracefully.
  const session = useOptionalSession();
  const signedIn = Boolean(session && !session.loading && session.user);
  const [preference, setPreference] = useState<ThemePreference>('light');
  const [transient, setTransient] = useState<'light' | 'dark' | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Read the persisted choice back on mount. The root layout already gates the
  // first paint on locale hydration, so doing this here does not introduce a
  // visible flash of the wrong theme.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = await storageGet(THEME_KEY);
        if (!cancelled && isPreference(raw)) setPreference(raw);
      } catch {
        /* keep 'system' */
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = useCallback((m: ThemePreference) => {
    // Always persist the user's real choice. The pre-auth lock is applied only
    // when resolving `mode`, so storing a preference while signed out is safe:
    // it takes effect the moment they sign in, which is exactly the intent.
    setPreference(m);
    void storageSet(THEME_KEY, m).catch(() => undefined);
  }, []);

  // A transient override wins while it is held, but never becomes the stored
  // preference — so leaving the Partner session restores the user's own choice.
  const resolved: 'light' | 'dark' =
    preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference;
  // C6: pre-auth lock. Signed out -> always light, regardless of the stored
  // preference or the OS scheme. Once signed in, the user's own choice applies.
  // A transient screen override (the live cooking session) always wins,
  // including in demo/pre-auth sessions — the session is dark by contract.
  const mode: 'light' | 'dark' = transient ?? (signedIn ? resolved : 'light');

  const setTransientMode = useCallback((m: 'light' | 'dark' | null) => setTransient(m), []);

  const value = useMemo<ThemeContextValue>(() => {
    const tokens: Theme = mode === 'dark' ? dark : light;
    // §9: High Text Contrast — the muted secondary text is the one token that
    // is deliberately lower contrast. Under the OS setting, promote it to the
    // full-contrast primary text (castIron in light, near-white in dark).
    const themed: Theme = highTextContrast ? { ...tokens, textSecondary: tokens.text } : tokens;
    return { ...themed, mode, preference, setMode, setTransientMode, hydrated, themeLocked: !signedIn };
  }, [mode, preference, setMode, setTransientMode, hydrated, signedIn, highTextContrast]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const t = useContext(ThemeContext);
  if (!t) {
    return {
      ...light,
      mode: 'light',
      preference: 'light',
      setMode: () => {},
      setTransientMode: () => {},
      hydrated: true,
      themeLocked: false,
    };
  }
  return t;
}