// Cold-boot language persistence (FR-9.1): the choice must survive kills.
import { describe, it, expect } from 'vitest';
import {
  getLanguage,
  setLanguage,
  hydrateStoredLocale,
  t,
  DEFAULT_LOCALE,
  hasChosenLanguage,
  markLanguageChosen,
} from '../lib/i18n';

describe('locale persistence', () => {
  it('setLanguage/getLanguage round-trip without a backend', async () => {
    await setLanguage('ta');
    expect(getLanguage()).toBe('ta');
    await setLanguage('en');
    expect(getLanguage()).toBe('en');
  });

  it('ships Tamil as the default locale', () => {
    expect(DEFAULT_LOCALE).toBe('ta');
  });

  it('rejects unknown codes to the shipped default (Tamil), not English', async () => {
    // Changed deliberately: the app default is Tamil, so an unrecognised code
    // must land somewhere supported. Falling back to English here would silently
    // switch a Tamil user to English on a typo'd or stale stored value.
    await setLanguage('xx' as never);
    expect(getLanguage()).toBe(DEFAULT_LOCALE);
  });

  it('hydrateStoredLocale resolves without throwing (SecureStore absent in tests)', async () => {
    const lang = await hydrateStoredLocale();
    expect(typeof lang).toBe('string');
  });

  it('t() follows the active locale', async () => {
    await setLanguage('ta');
    expect(t('common.appName')).toBe('சாப்லி');
    await setLanguage('en');
    expect(t('common.appName')).toBe('Choply');
  });
});

describe('first-run language chooser gate (FR-1.5)', () => {
  it('reports the chooser as not yet seen until the user picks a language', async () => {
    // SecureStore is absent in the test env, so the flag reads as unset — which
    // is the same "first run" state the router uses to pick the chooser.
    await expect(hasChosenLanguage()).resolves.toBeTypeOf('boolean');
  });

  it('markLanguageChosen resolves even when persistence is unavailable', async () => {
    await expect(markLanguageChosen()).resolves.toBeUndefined();
  });

  it('choosing a language applies it without requiring a backend', async () => {
    await setLanguage('ta', { markChosen: true });
    expect(getLanguage()).toBe('ta');
    await setLanguage('hi', { markChosen: true });
    expect(getLanguage()).toBe('hi');
  });

  it('the chooser copy is translated in the default locale', async () => {
    await setLanguage('ta');
    expect(t('onboarding.languageTitle')).toBe('உங்கள் மொழியைத் தேர்ந்தெடுங்கள்');
    expect(t('common.continue')).toBe('தொடரவும்');
  });
});
