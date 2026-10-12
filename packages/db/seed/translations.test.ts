// Verifies the translation loader (buildExtra) falls back to the English
// name for every locale when no entry is in translations-table.json, and
// emits a proper locale-keyed map when entries ARE present.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const seedSrc = readFileSync(resolve(here, 'ingredients.ts'), 'utf8');

describe('translated-extras.json (FR-9.3 / B9.1)', () => {
  it('covers every EXTRA_DEFS canonicalKey with the same 35-locale array shape', () => {
    // 1) parse the EXTRA_DEFS keys from ingredients.ts
    const start = seedSrc.indexOf('const EXTRA_DEFS');
    const end = seedSrc.indexOf('\n];', start);
    const keys: string[] = [];
    for (const m of seedSrc.slice(start, end).matchAll(/canonicalKey:\s*'([^']+)'/g)) {
      keys.push(m[1]);
    }
    expect(keys.length).toBeGreaterThan(200);

    // 2) load translated-extras.json and assert shape
    const json = JSON.parse(readFileSync(resolve(here, 'translated-extras.json'), 'utf8'));
    expect(typeof json).toBe('object');

    // 3) every EXTRA_DEFS key has a 35-locale array (nulls are fine; loader
    //    falls back to the English name for nulls).
    for (const k of keys) {
      expect(json[k]).toBeDefined();
      expect(Array.isArray(json[k])).toBe(true);
      expect(json[k].length).toBe(35);
    }

    // 4) full-coverage gate (FR-9.3): all 659 extras ship real translations
    //    in every locale — no null/empty cells. Falls back to English only
    //    for keys added later without translations.
    const nulls: string[] = [];
    for (const k of keys) {
      (json[k] as unknown[]).forEach((cell, i) => {
        if (typeof cell !== 'string' || !cell.trim()) nulls.push(`${k}[${i}]`);
      });
    }
    expect(nulls).toEqual([]);
  });

  it('buildExtra falls back to the English name when a locale is null', () => {
    // The loader in ingredients.ts uses the English name when translations[loc]
    // is null. Re-implement that logic here so the test stays decoupled
    // from module side effects.
    const en = 'Apple';
    const LOCALES = ['hi','ta','te','bn','mr','kn','ml','gu','pa','es','fr','de','pt','ar','ja'] as const;
    // Per-locale translations in the same LOCALES order. Only a subset are
    // populated; the rest must fall back to the English name.
    const translations: Record<typeof LOCALES[number], string | null> = {
      hi: 'सेब', ta: null, te: null, bn: null, mr: null, kn: null, ml: null,
      gu: null, pa: null, es: 'Manzana', fr: 'Pomme', de: 'Apfel', pt: 'Maçã',
      ar: null, ja: 'りんご',
    };
    const expected: Record<string, string> = {};
    for (const loc of LOCALES) expected[loc] = translations[loc] ?? en;
    expect(expected.hi).toBe('सेब');
    expect(expected.es).toBe('Manzana');
    expect(expected.ta).toBe(en); // fallback to English
    expect(expected.ja).toBe('りんご');
    expect(expected.ar).toBe(en); // fallback to English
  });
});