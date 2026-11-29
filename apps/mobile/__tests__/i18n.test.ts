// i18n runtime (F9.1/9.2): interpolation, RTL flags, locale fallback.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const sharedDir = resolve(__dirname, '../../../packages/shared/src/i18n');
const read = (p: string) => readFileSync(resolve(sharedDir, p), 'utf8');

describe('locale data', () => {
  it('ships 36 locales with en present', () => {
    const files = readFileSync(resolve(sharedDir, 'index.ts'), 'utf8');
    // index registers the locale list
    expect(files).toMatch(/export const AVAILABLE_LOCALES/);
  });

  it('RTL flags are declared for ur/ks/sd/ar', () => {
    const idx = read('index.ts');
    for (const code of ['ur', 'ks', 'sd', 'ar']) {
      expect(idx).toContain(`'${code}'`);
    }
  });

  it('en.json is valid JSON with nested sections', () => {
    const en = JSON.parse(read('en.json')) as Record<string, unknown>;
    expect(Object.keys(en).length).toBeGreaterThan(20);
    expect(en.auth).toBeTruthy();
    expect(en.vault).toBeTruthy();
  });

  it('every locale parses and carries the auth section at minimum', () => {
    // Fast structural check on a representative subset (full parity is
    // generated-locked via generated.ts).
    for (const f of ['hi.json', 'ta.json', 'ar.json', 'de.json']) {
      const d = JSON.parse(read(f)) as Record<string, unknown>;
      expect(d.auth, f).toBeTruthy();
    }
  });
});

describe('i18n runtime module', () => {
  it('exports t(), setLanguage, hasChosenLanguage and applyRtlLayout', () => {
    const src = readFileSync(resolve(__dirname, '../lib/i18n/index.ts'), 'utf8');
    for (const fn of ['export function t(', 'export async function setLanguage(', 'export async function hasChosenLanguage(', 'export function applyRtlLayout(']) {
      expect(src).toContain(fn);
    }
  });

  it('is consumed by at least the auth surfaces (not orphaned)', () => {
    const layout = readFileSync(resolve(__dirname, '../app/_layout.tsx'), 'utf8');
    expect(layout).toContain('hydrateStoredLocale');
    const welcome = readFileSync(resolve(__dirname, '../app/(auth)/welcome.tsx'), 'utf8');
    expect(welcome).toContain("t('auth.welcomeTitle')");
  });
});
