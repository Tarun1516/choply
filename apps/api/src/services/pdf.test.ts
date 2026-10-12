// PDF writer sanity: valid header/xref/trailer so iOS + Android PDF renderers
// accept the export (§9.1 Export recipe (PDF)).
import { describe, it, expect } from 'vitest';
import { renderRecipePdf } from '../services/pdf';

describe('renderRecipePdf', () => {
  const recipe = {
    title: 'Palak Paneer',
    description: 'Spinach + paneer curry',
    servings: '4',
    cuisine: 'North Indian',
    dietTags: ['vegetarian'],
    ingredients: [
      { name: 'spinach', quantity: '500', unit: 'g' },
      { name: 'paneer', quantity: '200', unit: 'g' },
    ],
    steps: [{ stepOrder: 1, text: 'Blanch spinach.' }, { stepOrder: 2, text: 'Blend to a smooth purée.' }],
    attributionUrl: 'https://example.com/recipe',
  };

  it('emits a structurally valid single PDF document', () => {
    const bytes = renderRecipePdf(recipe);
    const pdf = new TextDecoder().decode(bytes);
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(pdf).toContain('/Type /Catalog');
    expect(pdf).toContain('/Type /Pages');
    expect(pdf).toContain('/Count ');
    expect(pdf).toContain('xref');
    expect(pdf).toContain('/Root 1 0 R');
  });

  it('escapes parens and strips non-latin glyphs safely', () => {
    const bytes = renderRecipePdf({ ...recipe, title: 'Aloo (Gobi) — आलू 🥔', ingredients: [], steps: [] });
    const pdf = new TextDecoder().decode(bytes);
    expect(pdf).toContain('\\(');
    expect(pdf).not.toContain('आलू');
  });
});
