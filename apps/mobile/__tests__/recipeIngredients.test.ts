// The ingredient editor used to take the whole list as one paragraph of
// text. These tests pin the two properties that make it a LIST again:
//   1. the amount lives in its own field, and it survives the round trip
//      through the API's ingredient shape;
//   2. the editor renders one row per ingredient, with a "+" control to add
//      another, and an AI control that can write the list for the cook.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ingredientsFromRows,
  makeIngredientRow,
  parseIngredientAmountLine,
  parsePastedRecipe,
  parseQuantityValue,
  rowsFromIngredients,
} from '../lib/recipeDraft';

describe('ingredient rows', () => {
  it('parses the amounts a cook actually types', () => {
    expect(parseQuantityValue('2')).toBe(2);
    expect(parseQuantityValue('2.5')).toBe(2.5);
    expect(parseQuantityValue('1/2')).toBe(0.5);
    expect(parseQuantityValue('1 1/2')).toBe(1.5);
    expect(parseQuantityValue('½')).toBe(0.5);
  });

  it('never guesses an amount it cannot read', () => {
    expect(parseQuantityValue('')).toBeUndefined();
    expect(parseQuantityValue('a pinch')).toBeUndefined();
  });

  it('keeps the name and the amount apart', () => {
    const rows = [makeIngredientRow({ name: 'salt', quantity: '2', unit: 'g' })];
    expect(ingredientsFromRows(rows)).toEqual([{ name: 'salt', quantity: 2, unit: 'g' }]);
  });

  it('drops empty rows instead of filing blank ingredients', () => {
    const rows = [makeIngredientRow(), makeIngredientRow({ name: 'rice', quantity: '1', unit: 'cup' })];
    expect(ingredientsFromRows(rows)).toEqual([{ name: 'rice', quantity: 1, unit: 'cup' }]);
  });

  it('does not lose an amount it cannot parse — it stays in the name', () => {
    const rows = [makeIngredientRow({ name: 'salt', quantity: 'a pinch' })];
    expect(ingredientsFromRows(rows)).toEqual([{ name: 'salt a pinch' }]);
  });

  it('round-trips a saved recipe back into rows', () => {
    const rows = rowsFromIngredients([
      { name: 'tomatoes', quantity: 2, unit: null },
      { name: 'salt', quantity: null, unit: 'tsp' },
    ]);
    expect(rows.map((r) => r.name)).toEqual(['tomatoes', 'salt']);
    expect(rows[0]!.quantity).toBe('2');
    expect(rows[1]!.unit).toBe('tsp');
  });
});

describe('pasted recipe fallback (no model)', () => {
  it('splits a pasted amount line into quantity, unit and name', () => {
    expect(parseIngredientAmountLine('250 g paneer')).toEqual({ name: 'paneer', quantity: '250', unit: 'g' });
    expect(parseIngredientAmountLine('- 2 tbsp butter')).toEqual({ name: 'butter', quantity: '2', unit: 'tbsp' });
    expect(parseIngredientAmountLine('1 1/2 cups rice')).toEqual({ name: 'rice', quantity: '1 1/2', unit: 'cup' });
  });

  it('does not claim a unit it does not recognise', () => {
    expect(parseIngredientAmountLine('2 large onions')).toEqual({ name: 'large onions', quantity: '2', unit: '' });
  });

  it('keeps a line with no amount whole', () => {
    expect(parseIngredientAmountLine('salt to taste')).toEqual({ name: 'salt to taste', quantity: '', unit: '' });
  });

  it('reads sections: ingredients before the method, steps after it', () => {
    const parsed = parsePastedRecipe([
      'Paneer butter masala',
      'Ingredients',
      '250 g paneer',
      '2 tbsp butter',
      'Method',
      '1. Fry the paneer.',
      '2. Simmer it in the tomato puree.',
    ].join('\n'));
    expect(parsed.ingredients.map((i) => i.name)).toEqual(['paneer', 'butter']);
    expect(parsed.ingredients[0]!.unit).toBe('g');
    expect(parsed.steps).toEqual(['Fry the paneer.', 'Simmer it in the tomato puree.']);
  });

  it('classifies amount-led lines as ingredients and prose as steps when there is no heading', () => {
    const parsed = parsePastedRecipe('2 eggs\n1 cup milk\nHeat the pan and whisk everything together until smooth.');
    expect(parsed.ingredients.map((i) => i.name)).toEqual(['eggs', 'milk']);
    expect(parsed.steps).toEqual(['Heat the pan and whisk everything together until smooth.']);
  });
});

describe('recipe editor screen', () => {
  const source = readFileSync(resolve(__dirname, '../app/recipe/edit.tsx'), 'utf8');

  it('no longer takes the ingredients as one paragraph', () => {
    expect(source).not.toContain('Ingredients, one per line');
    // The old single textarea is gone; only the legacy DRAFT key still reads
    // `ingredientsText`, so an unfinished draft written by an older build is
    // not thrown away.
    expect(source).not.toContain('value={ingredientsText}');
    expect(source).not.toContain('onChangeText={setIngredientsText}');
  });

  it('renders one row per ingredient with separate name, quantity and unit fields', () => {
    expect(source).toContain('IngredientRow[]');
    expect(source).toContain('placeholder="Ingredient name"');
    expect(source).toContain('accessibilityLabel="Quantity (e.g. 2, 1/2)"');
    expect(source).toContain('accessibilityLabel="Unit (g, cup, tbsp)"');
  });

  it('has a "+" control that keeps adding ingredients', () => {
    // Icon-only by request: the plus is the affordance, the label stays for
    // assistive tech.
    expect(source).toContain('label="Add ingredient"');
    expect(source).toContain('addIngredient');
  });

  it('has the AI control that fills the ingredient list from a pasted recipe', () => {
    expect(source).toContain('EXTRACT_RECIPE:');
    expect(source).toContain('extractWithAi');
    expect(source).toContain('Extract with Choply');
  });

  it('uploads a cover photo and can replace it', () => {
    expect(source).toContain('uploadStepMedia');
    expect(source).toContain('Choose cover photo');
  });
});

describe('chat agentic actions', () => {
  const chat = readFileSync(resolve(__dirname, '../app/ai/chat/[id].tsx'), 'utf8');
  const aiTab = readFileSync(resolve(__dirname, '../app/(tabs)/ai.tsx'), 'utf8');

  it('can file a proposal AND start a cooking session with it', () => {
    expect(chat).toContain("acceptProposal('cook')");
    expect(chat).toContain('Start cooking this recipe');
    expect(aiTab).toContain("resolveProposal(true, 'cook')");
    expect(aiTab).toContain('Start cooking this recipe');
  });

  it('can turn an answer into a structured recipe', () => {
    expect(chat).toContain('Save this recipe');
    expect(chat).toContain('EXTRACT_RECIPE:');
    expect(aiTab).toContain('Save this recipe');
  });
});

describe('discovery proposal payload', () => {
  const route = readFileSync(resolve(__dirname, '../../../apps/api/src/routes/discovery.ts'), 'utf8');

  it('ships the structured draft with the proposal, not just a title', () => {
    expect(route).toContain('ingredients: draft.ingredients ?? []');
    expect(route).toContain('steps: draft.steps ?? []');
  });

  it('extracts faithfully instead of inventing (EXTRACT_RECIPE path)', () => {
    expect(route).toContain('extractRecipeFromText');
  });
});
