// i18n runtime (F9): locale detection, persisted choice, RTL flag, and a
// typed t() with {{var}} interpolation.
//
// Reactivity: the language is a module-level value so non-React callers
// (haptics-free helpers, error mappers) can read it synchronously. Components
// subscribe through <I18nProvider>, which re-renders the tree on every change;
// `useAppLanguage()` is the hook for anything that needs the code itself.
// Without the provider a language change updates the stored value but nothing
// visible — which is exactly the "settings language does not change the app"
// bug this file now prevents.
import React, { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LOCALES, AVAILABLE_LOCALES, translations, isRtl, type LocaleCode } from '@choply/shared';
import type { I18nKey } from '@choply/shared/src/i18n/generated';
import { storageGet, storageSet } from '../storage';
import { translateLiteralIn } from './literals';

export { SUPPORTED_LANGUAGES } from './languages';
export type LanguageCode = LocaleCode;

const STORE_KEY = 'choply.locale';
/** Set once the user has actively picked a language on the first-run chooser.
 *  Tracked separately from the locale value so the chooser can be shown exactly
 *  once: a stored locale alone cannot distinguish "chose Tamil" from "never
 *  chose anything and fell back to the Tamil default". */
const CHOSEN_KEY = 'choply.localeChosen';

/** The language used before the cook has chosen one, and the fallback for any
 *  missing key. English leads the picker (product decision), so the pre-choice
 *  state matches the first row rather than checking a row further down. */
export const DEFAULT_LOCALE: LocaleCode = 'en';

let current: LocaleCode | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* ignore */ }
  }
}

interface I18nContextValue {
  locale: LocaleCode;
  /** Re-renders the caller when the language changes. */
  setLocale: (code: LocaleCode) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * App-wide provider. Wrap the root tree once (app/_layout.tsx). It hydrates
 * the persisted choice on mount and re-renders every consumer when the
 * language changes, so a switch in Settings is visible everywhere immediately
 * — no navigation, no reload.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => initI18n());

  useEffect(() => {
    // Cold-boot hydration: the SecureStore read is async, so the first frame
    // may render the shipped default; this resolves the persisted choice and
    // flips the tree once.
    let cancelled = false;
    void hydrateStoredLocale()
      .then((code) => { if (!cancelled) setLocaleState(code); })
      .catch(() => undefined);
    const fn = () => setLocaleState(getLanguage());
    listeners.add(fn);
    return () => {
      cancelled = true;
      listeners.delete(fn);
    };
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale: (code: LocaleCode) => {
        // Apply synchronously so the tap's next frame is in the new language;
        // persistence is asynchronous.
        current = resolveLocale(code);
        notify();
        applyRtlLayout();
        void storageSet(STORE_KEY, current).catch(() => undefined);
      },
    }),
    [locale],
  );

  return React.createElement(I18nContext.Provider, { value }, children);
}

/** React hook: re-renders the caller whenever the app language changes
 *  (chip taps, onboarding picks, cold-boot hydration). */
export function useAppLanguage(): LocaleCode {
  const ctx = useContext(I18nContext);
  const [lang, setLang] = useState<LocaleCode>(() => getLanguage());
  useEffect(() => {
    const fn = () => setLang(getLanguage());
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return ctx ? ctx.locale : lang;
}

/** The provider's setter, for screens that prefer the hook form. Falls back
 *  to the module-level `setLanguage` outside a provider (tests). */
export function useSetLanguage(): (code: LocaleCode) => void {
  const ctx = useContext(I18nContext);
  if (ctx) return ctx.setLocale;
  return (code: LocaleCode) => { void setLanguage(code); };
}

function resolveLocale(code: string): LocaleCode {
  return (AVAILABLE_LOCALES as string[]).includes(code) ? (code as LocaleCode) : DEFAULT_LOCALE;
}

/** Async boot hydration: storage read is async; this resolves the persisted
 *  choice and notifies subscribers (cold-start language persistence). */
export async function hydrateStoredLocale(): Promise<LocaleCode> {
  const stored = await storageGet(STORE_KEY).catch(() => null);
  if (stored && (AVAILABLE_LOCALES as string[]).includes(stored)) {
    if (current !== stored) {
      current = stored as LocaleCode;
      notify();
    }
    return current;
  }
  return getLanguage();
}

/**
 * The language used before the user has picked one.
 *
 * Deliberately the shipped default (English) and NOT the device locale: the
 * first-run chooser is the mechanism for choosing, so pre-empting it with the
 * device setting makes the chooser cosmetic. Tamizh is the product's home
 * language and sits second in the picker, one tap away. A persisted choice
 * always wins — see hydrateStoredLocale().
 */
function resolveDefaultLocale(): LocaleCode {
  return DEFAULT_LOCALE;
}

/** Detect once per launch: stored choice → system locale → English.
 *  The SecureStore read is async: it resolves via hydrateStoredLocale(),
 *  which notifies subscribers so the first render (the default) flips to the
 *  persisted choice as soon as it resolves. */
export function initI18n(): LocaleCode {
  if (current) return current;
  try {
    current = resolveDefaultLocale();
    void hydrateStoredLocale();
  } catch {
    current = DEFAULT_LOCALE;
  }
  return current;
}

export function getLanguage(): LocaleCode {
  return current ?? initI18n();
}

/** Change the app language for every screen, immediately.
 *
 *  The value is applied and broadcast BEFORE the first awaited persistence, so
 *  the UI is already re-rendering in the new language by the time storage
 *  settles. `markChosen` records the first-run choice. */
export async function setLanguage(code: LocaleCode, opts: { markChosen?: boolean } = {}): Promise<void> {
  current = resolveLocale(code);
  notify();
  applyRtlLayout();
  await storageSet(STORE_KEY, current).catch(() => undefined);
  if (opts.markChosen) await markLanguageChosen();
}

/** Has the user been through the first-run language chooser? Null while the
 *  async SecureStore read is still in flight, so the router can wait rather
 *  than flash the chooser at an already-onboarded user. */
export async function hasChosenLanguage(): Promise<boolean> {
  const flag = await storageGet(CHOSEN_KEY).catch(() => null);
  return flag === '1';
}

export async function markLanguageChosen(): Promise<void> {
  await storageSet(CHOSEN_KEY, '1').catch(() => undefined);
}

export function localeIsRtl(): boolean {
  return isRtl(getLanguage());
}

/** Apply RTL layout direction app-wide for RTL locales (ar/ur/sd/ks).
 *  Web: sets document.dir (react-native-web inherits it). Native: flips
 *  I18nManager (full mirror takes effect on next launch; in-session text
 *  already renders RTL-shaped via the translated strings). Safe no-op
 *  anywhere the modules are absent. */
export function applyRtlLayout(): void {
  const rtl = localeIsRtl();
  try {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('dir', rtl ? 'rtl' : 'ltr');
    }
  } catch { /* ignore */ }
  void (async () => {
    try {
      const RN = (await import('react-native' as string).catch(() => null)) as {
        I18nManager?: { allowRTL(v: boolean): void; forceRTL(v: boolean): void };
      } | null;
      RN?.I18nManager?.allowRTL(true);
      if (rtl) RN?.I18nManager?.forceRTL(true);
      else RN?.I18nManager?.forceRTL(false);
    } catch { /* Expo Go / web stub — ignore */ }
  })();
}

/** {{var}} interpolation over the active locale's strings. */
export function t(key: I18nKey, vars?: Record<string, string | number>): string {
  const table = translations[getLanguage()] ?? translations.en!;
  const fallback = translations.en!;
  const dotted = key.split('.');
  let value: unknown = table;
  for (const part of dotted) value = (value as Record<string, unknown>)?.[part];
  if (typeof value !== 'string') {
    let fb: unknown = fallback;
    for (const part of dotted) fb = (fb as Record<string, unknown>)?.[part];
    value = typeof fb === 'string' ? fb : key;
  }
  if (!vars) return value as string;
  // `{{name}}` is the table's convention, but a single-brace `{name}` slipped
  // into a few English strings and rendered literally ("Signed in with
  // {provider}"). Both forms interpolate now, so a typo degrades to a filled
  // placeholder instead of leaking template syntax into the UI.
  return (value as string)
    .replace(/\{\{(\w+)\}\}/g, (_, name) =>
      vars[name] !== undefined ? String(vars[name]) : `{{${name}}}`,
    )
    .replace(/(?<!\{)\{(\w+)\}(?!\})/g, (whole, name) =>
      vars[name] !== undefined ? String(vars[name]) : whole,
    );
}

/**
 * Translate a literal English string written straight into a screen.
 *
 * The shared table covers copy that uses t(); this covers the copy that does
 * not — placeholders, section titles, button labels — so switching to Tamizh
 * does not leave half the interface in English. Exact matches only: user
 * content is never rewritten.
 */
export function translateLiteral(text: string): string {
  return translateLiteralIn(text, getLanguage());
}

// Registry list (all 36 locales) re-exported for screens that need codes only.
export { LOCALES, AVAILABLE_LOCALES };
