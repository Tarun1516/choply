// Theme provider (T009, docs/11-Design-System §2.6): consumes the LOCKED
// semantic tokens from @choply/config — light/dark variants included — so no
// screen ever hardcodes a hex. Live Partner sessions force dark at the screen
// level via `useTheme().setMode('dark')` (docs/11 §7).
//
// The user's choice is PERSISTED. It used to be a plain `useState`, so the
// selection was silently reset to 'system' on every app restart and the
// Appearance screen's segmented control always re-rendered with "System"
// highlighted regardless of the live mode.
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
import { light, dark, type Theme } from '@choply/config';
import { storageGet, storageSet } from '../storage';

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
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const isPreference = (v: unknown): v is ThemePreference =>
  v === 'light' || v === 'dark' || v === 'system';

export function ThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>('system');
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
    setPreference(m);
    void storageSet(THEME_KEY, m).catch(() => undefined);
  }, []);

  // A transient override wins while it is held, but never becomes the stored
  // preference — so leaving the Partner session restores the user's own choice.
  const resolved: 'light' | 'dark' =
    preference === 'system' ? (systemScheme === 'dark' ? 'dark' : 'light') : preference;
  const mode: 'light' | 'dark' = transient ?? resolved;

  const setTransientMode = useCallback((m: 'light' | 'dark' | null) => setTransient(m), []);

  const value = useMemo<ThemeContextValue>(() => {
    const tokens: Theme = mode === 'dark' ? dark : light;
    return { ...tokens, mode, preference, setMode, setTransientMode, hydrated };
  }, [mode, preference, setMode, setTransientMode, hydrated]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const t = useContext(ThemeContext);
  if (!t) throw new Error('useTheme must be used within ThemeProvider');
  return t;
}