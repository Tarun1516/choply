// Theme provider. Light and dark come from the theme in @uneats/config; screens
// read semantic tokens through useTheme() and never write a hex.
//
// The preference is persisted and defaults to following the system.
// `setTransientMode` lets a screen (the live cooking session) force a mode
// without overwriting what the user picked.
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
import { dark, light, type Theme } from './tokens';
import { storageGet, storageSet } from '../storage';
import { useAccessibilityPrefs } from './useAccessibilityPrefs';

export type { Theme };

/** The tri-state the user picks; `mode` is the resolved light/dark. */
export type ThemePreference = 'light' | 'dark' | 'system';

const THEME_KEY = 'uneats.theme';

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
  /** True once the persisted preference has been read back. */
  hydrated: boolean;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const isPreference = (v: unknown): v is ThemePreference =>
  v === 'light' || v === 'dark' || v === 'system';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { highTextContrast } = useAccessibilityPrefs();
  const system = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>('system');
  const [transient, setTransientMode] = useState<'light' | 'dark' | null>(null);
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
        /* keep following the system */
      } finally {
        if (!cancelled) setHydrated(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const setMode = useCallback((m: ThemePreference) => {
    setPreference(m);
    void storageSet(THEME_KEY, m).catch(() => undefined);
  }, []);

  const mode: 'light' | 'dark' =
    transient ?? (preference === 'system' ? (system === 'dark' ? 'dark' : 'light') : preference);

  const value = useMemo<ThemeContextValue>(() => {
    const tokens = mode === 'dark' ? dark : light;
    // High Text Contrast: promote the muted text to full-contrast primary text.
    const themed: Theme = highTextContrast ? { ...tokens, textSecondary: tokens.text } : tokens;
    return { ...themed, mode, preference, setMode, setTransientMode, hydrated };
  }, [mode, preference, setMode, hydrated, highTextContrast]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const t = useContext(ThemeContext);
  if (!t) {
    return {
      ...light,
      mode: 'light',
      preference: 'system',
      setMode: () => {},
      setTransientMode: () => {},
      hydrated: true,
    };
  }
  return t;
}