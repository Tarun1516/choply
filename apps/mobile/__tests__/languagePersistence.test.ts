import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { values.set(key, value); },
    deleteItemAsync: async (key: string) => { values.delete(key); },
  };
});

import { hasChosenLanguage, setLanguage } from '../lib/i18n';
import { storageGet } from '../lib/storage';

describe('language choice persistence', () => {
  it('persists both the selected locale and the completed-choice marker', async () => {
    await setLanguage('en', { markChosen: true });
    expect(await storageGet('choply.locale')).toBe('en');
    expect(await storageGet('choply.localeChosen')).toBe('1');
    await expect(hasChosenLanguage()).resolves.toBe(true);
  });
});
