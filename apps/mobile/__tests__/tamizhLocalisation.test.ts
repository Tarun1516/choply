// Tamizh has to be a real locale, not a partial one:
//   • the shipped Tamizh face covers the Tamil script and is registered and
//     applied to every text primitive while that locale is active;
//   • the literal English strings written straight into screens are
//     translated too, so switching languages does not leave half the app in
//     English.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { translateLiteralIn, TAMIL_LITERALS } from '../lib/i18n/literals';

const mobileRoot = resolve(__dirname, '..');

/** Reads a TTF's cmap (format 4 and 12 subtables) and returns its codepoints.
 *  A font that cannot map a Tamil character renders it as a missing-glyph
 *  box, which is exactly the bug this guards against. */
function cmapCodes(path: string): Set<number> {
  const data = readFileSync(path);
  const numTables = data.readUInt16BE(4);
  const tables: Record<string, number> = {};
  for (let i = 0; i < numTables; i += 1) {
    const off = 12 + i * 16;
    tables[data.toString('latin1', off, off + 4)] = data.readUInt32BE(off + 8);
  }
  const coff = tables.cmap!;
  const n = data.readUInt16BE(coff + 2);
  const codes = new Set<number>();
  for (let i = 0; i < n; i += 1) {
    const sub = coff + data.readUInt32BE(coff + 4 + i * 8 + 4);
    const fmt = data.readUInt16BE(sub);
    if (fmt === 4) {
      const segCount = data.readUInt16BE(sub + 6) / 2;
      const ends = sub + 14;
      const starts = ends + segCount * 2 + 2;
      const deltas = starts + segCount * 2;
      const ranges = deltas + segCount * 2;
      for (let k = 0; k < segCount; k += 1) {
        const end = data.readUInt16BE(ends + k * 2);
        const start = data.readUInt16BE(starts + k * 2);
        const delta = data.readInt16BE(deltas + k * 2);
        const rangeOff = data.readUInt16BE(ranges + k * 2);
        for (let cp = start; cp <= end && cp !== 0xffff; cp += 1) {
          let g: number;
          if (rangeOff === 0) g = (cp + delta) & 0xffff;
          else {
            g = data.readUInt16BE(ranges + k * 2 + rangeOff + (cp - start) * 2);
            if (g) g = (g + delta) & 0xffff;
          }
          if (g) codes.add(cp);
        }
      }
    } else if (fmt === 12) {
      const groups = data.readUInt32BE(sub + 12);
      for (let g = 0; g < groups; g += 1) {
        const s = data.readUInt32BE(sub + 16 + g * 12);
        const e = data.readUInt32BE(sub + 16 + g * 12 + 4);
        for (let cp = s; cp <= e; cp += 1) codes.add(cp);
      }
    }
  }
  return codes;
}

describe('Tamizh font', () => {
  it('ships a face that actually covers the Tamil script', () => {
    const font = resolve(mobileRoot, 'assets/fonts/NotoSansTamil-Regular.ttf');
    expect(existsSync(font)).toBe(true);
    const codes = cmapCodes(font);
    // The vowels, consonants, vowel signs and virama a Tamil sentence needs.
    for (const cp of [0x0b85, 0x0b95, 0x0bbf, 0x0bbe, 0x0bcd, 0x0bc6, 0x0bb4]) {
      expect(codes.has(cp), `U+${cp.toString(16).toUpperCase()} missing from the Tamizh face`).toBe(true);
    }
  });

  it('registers the Tamizh family with the font manager', () => {
    const src = readFileSync(resolve(mobileRoot, 'lib/theme/useDisplayFont.ts'), 'utf8');
    expect(src).toContain('NotoSansTamil_400Regular');
    expect(src).toContain('NotoSansTamil-Regular.ttf');
  });

  it('names the family in the type system', () => {
    const src = readFileSync(resolve(mobileRoot, 'lib/theme/type.ts'), 'utf8');
    expect(src).toContain('NotoSansTamil_400Regular');
  });

  it('applies the Tamizh face to the shared text primitive', () => {
    const appText = readFileSync(resolve(mobileRoot, 'components/AppText.tsx'), 'utf8');
    expect(appText).toContain("locale === 'ta'");
    expect(appText).toContain('fontFamily.tamil');
    // The locale override has to win over the caller's style. Screens pass
    // typeScale.body, which names Inter; if the override came first the family
    // would be silently reset and the Tamizh face would never render.
    expect(appText.indexOf("locale === 'ta'")).toBeGreaterThan(appText.indexOf('        style,'));
  });

  it('applies the Tamizh face to text inputs too', () => {
    const input = readFileSync(resolve(mobileRoot, 'components/Input.tsx'), 'utf8');
    expect(input).toContain("locale === 'ta'");
    expect(input).toContain('fontFamily.tamil');
  });
});

describe('literal Tamizh table', () => {
  it('translates the copy that bypassed t()', () => {
    expect(translateLiteralIn('Ingredients', 'ta')).toBe('மூலப்பொருட்கள்');
    expect(translateLiteralIn('Save recipe', 'ta')).toBe('செய்முறையைச் சேமி');
    expect(translateLiteralIn('Cover photo', 'ta')).toBe('மேல் படம்');
  });

  it('leaves other locales exactly as they were written', () => {
    expect(translateLiteralIn('Ingredients', 'en')).toBe('Ingredients');
    expect(translateLiteralIn('Ingredients', 'hi')).toBe('Ingredients');
  });

  it('never rewrites content it does not know — user text is safe', () => {
    expect(translateLiteralIn('Grandma’s mango pickle', 'ta')).toBe('Grandma’s mango pickle');
    expect(translateLiteralIn('', 'ta')).toBe('');
  });

  it('translates the numbered step labels', () => {
    expect(translateLiteralIn('Step 2', 'ta')).toBe('படி 2');
  });

  it('covers the strings the app still writes in English', () => {
    // A sample of the literals that appear in screens; each one must have a
    // Tamizh entry, or the language switch leaks English.
    for (const literal of [
      'Ingredients', 'Method', 'Servings', 'Quantity', 'Unit', 'Photo',
      'Pantry', 'Settings', 'Notifications', 'Cancel', 'Retry', 'Ready',
      // Second sweep: screens that still wrote English straight into JSX.
      'Imports', 'Item name', 'Qty', 'Recently saved', 'Recipe cover photo',
      'Save to your recipes', 'Skill level', 'Cooking memory', 'Cooking IQ',
      'Choose your language', 'Meal calendar', 'Extracting…',
    ]) {
      expect(TAMIL_LITERALS[literal], literal).toBeTruthy();
    }
  });
});

describe('primitives translate literal copy', () => {
  const read = (p: string) => readFileSync(resolve(mobileRoot, p), 'utf8');

  it('runs the literal table in the shared UI primitives', () => {
    for (const file of [
      'components/AppText.tsx',
      'components/Button.tsx',
      'components/Input.tsx',
      'components/Tag.tsx',
      'components/EmptyState.tsx',
      'components/ui.tsx',
    ]) {
      expect(read(file), file).toContain('translateLiteral');
    }
  });

  it('re-renders the whole tree when the language changes', () => {
    const layout = read('app/_layout.tsx');
    expect(layout).toContain('useAppLanguage');
    expect(layout).toContain('<Stack key={locale}');
  });
});
