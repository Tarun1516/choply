// Tamizh has to be a real locale, not a partial one:
//   • the shipped Tamizh face (ELCOT Vellore) is registered and applied to
//     every text primitive while that locale is active;
//   • the literal English strings written straight into screens are
//     translated too, so switching languages does not leave half the app in
//     English.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { translateLiteralIn, TAMIL_LITERALS } from '../lib/i18n/literals';

const mobileRoot = resolve(__dirname, '..');

describe('Tamizh font', () => {
  it('ships the ELCOT Vellore face with the app', () => {
    const font = resolve(mobileRoot, 'assets/fonts/elcot-vellore/ELCOT-Vellore-Regular.ttf');
    expect(existsSync(font)).toBe(true);
  });

  it('registers the Tamizh family with the font manager', () => {
    const src = readFileSync(resolve(mobileRoot, 'lib/theme/useDisplayFont.ts'), 'utf8');
    expect(src).toContain('ELCOT_Vellore_400Regular');
    expect(src).toContain('ELCOT-Vellore-Regular.ttf');
  });

  it('names the family in the type system', () => {
    const src = readFileSync(resolve(mobileRoot, 'lib/theme/type.ts'), 'utf8');
    expect(src).toContain('ELCOT_Vellore_400Regular');
  });

  it('applies the Tamizh face to the shared text primitive', () => {
    const appText = readFileSync(resolve(mobileRoot, 'components/AppText.tsx'), 'utf8');
    expect(appText).toContain("locale === 'ta'");
    expect(appText).toContain('fontFamily.tamil');
    // The locale override has to win over the caller's style. Screens pass
    // typeScale.body, which names Inter; if the override came first the family
    // would be silently reset and ELCOT would never render.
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
