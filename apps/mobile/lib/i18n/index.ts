// i18n runtime (F9): locale detection (expo-localization), persisted choice
// (SecureStore), RTL flag, and a typed t() with {{var}} interpolation.
// Locale content lives in packages/shared/src/i18n — en + hi ship first;
// the remaining registry locales fall back to English until their gates pass.
import { useEffect, useState } from 'react';
import { LOCALES, AVAILABLE_LOCALES, translations, isRtl, type LocaleCode } from '@choply/shared';
import type { I18nKey } from '@choply/shared/src/i18n/generated';
import { storageGet, storageSet } from '../storage';

export { SUPPORTED_LANGUAGES } from './languages';
export type LanguageCode = LocaleCode;

const STORE_KEY = 'choply.locale';
/** Set once the user has actively picked a language on the first-run chooser.
 *  Tracked separately from the locale value so the chooser can be shown exactly
 *  once: a stored locale alone cannot distinguish "chose Tamil" from "never
 *  chose anything and fell back to the Tamil default". */
const CHOSEN_KEY = 'choply.localeChosen';

/** The app ships in Tamil by default. Set once here rather than hard-coded at
 *  each fallback site so the default is greppable and cannot drift. */
export const DEFAULT_LOCALE: LocaleCode = 'ta';

let current: LocaleCode | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* ignore */ }
  }
}

/** React hook: re-renders the caller whenever the app language changes
 *  (chip taps, onboarding picks, cold-boot hydration). */
export function useAppLanguage(): LocaleCode {
  const [lang, setLang] = useState<LocaleCode>(current ?? initI18n());
  useEffect(() => {
    const fn = () => setLang(current ?? 'en');
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);
  return lang;
}

/** Async boot hydration: storage read is async, so the first render may
 *  use the system locale; this resolves the persisted choice afterwards and
 *  notifies subscribers (cold-start language persistence). */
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
 * Deliberately the shipped default (Tamil) and NOT the device locale. Two
 * reasons: the first-run chooser is the mechanism for choosing, so pre-empting
 * it with the device setting makes the chooser cosmetic; and a Tamil-primary
 * product should not silently open in English on an English-locale handset.
 * A persisted choice always wins — see hydrateStoredLocale().
 */
function resolveDefaultLocale(): LocaleCode {
  return DEFAULT_LOCALE;
}

/** Detect once per launch: stored choice → system locale → English.
 *  The SecureStore read is async: it resolves via hydrateStoredLocale(),
 *  which notifies subscribers so the first render (system locale) flips to
 *  the persisted choice as soon as it resolves. */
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

export async function setLanguage(code: LocaleCode, opts: { markChosen?: boolean } = {}): Promise<void> {
  if (!(AVAILABLE_LOCALES as string[]).includes(code)) code = DEFAULT_LOCALE;
  current = code;
  notify();
  applyRtlLayout();
  await storageSet(STORE_KEY, code).catch(() => undefined);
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
  return (value as string).replace(/\{\{(\w+)\}\}/g, (_, name) =>
    vars[name] !== undefined ? String(vars[name]) : `{{${name}}}`,
  );
}

// Registry list (all 16 locales) re-exported for the settings switcher UI,
// which greys out languages without content yet.
export { LOCALES, AVAILABLE_LOCALES };
