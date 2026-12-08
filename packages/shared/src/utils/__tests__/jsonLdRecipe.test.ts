import { describe, expect, it } from 'vitest';
import {
  extractRecipeFromJsonLd,
  findRecipeNode,
  parseIngredientLine,
  parseIsoDuration,
  parseRecipeYield,
} from '../jsonLdRecipe';

describe('parseIsoDuration', () => {
  it('reads hours and minutes', () => {
    expect(parseIsoDuration('PT1H20M')).toBe(80);
    expect(parseIsoDuration('PT15M')).toBe(15);
    expect(parseIsoDuration('P1DT2H')).toBe(1560);
  });

  it('returns null for junk', () => {
    expect(parseIsoDuration('20 minutes')).toBeNull();
    expect(parseIsoDuration(null)).toBeNull();
    expect(parseIsoDuration('PT0M')).toBeNull();
  });
});

describe('parseRecipeYield', () => {
  it('reads numbers and "Serves N" text', () => {
    expect(parseRecipeYield(4)).toBe(4);
    expect(parseRecipeYield('Serves 6')).toBe(6);
    expect(parseRecipeYield('4 servings')).toBe(4);
    expect(parseRecipeYield(['2 dozen', '24'])).toBe(2);
  });

  it('returns null when there is no number', () => {
    expect(parseRecipeYield('A big pot')).toBeNull();
  });
});

describe('parseIngredientLine', () => {
  it('splits quantity, unit and name', () => {
    expect(parseIngredientLine('1 1/2 cups basmati rice')).toEqual({ name: 'basmati rice', qty: 1.5, unit: 'cup' });
    expect(parseIngredientLine('250 g paneer')).toEqual({ name: 'paneer', qty: 250, unit: 'g' });
    expect(parseIngredientLine('2 cloves garlic')).toEqual({ name: 'garlic', qty: 2, unit: 'clove' });
  });

  it('keeps count nouns that are part of the name', () => {
    expect(parseIngredientLine('2 ripe mangoes')).toEqual({ name: 'ripe mangoes', qty: 2, unit: null });
  });

  it('leaves unmeasured lines alone', () => {
    expect(parseIngredientLine('Salt to taste')).toEqual({ name: 'Salt to taste', qty: null, unit: null });
  });

  it('takes the first number of a range', () => {
    expect(parseIngredientLine('2-3 green chillies')).toEqual({ name: 'green chillies', qty: 2, unit: null });
  });

  it('strips HTML from the line', () => {
    expect(parseIngredientLine('<p>500 ml milk</p>')).toEqual({ name: 'milk', qty: 500, unit: 'ml' });
  });
});

const PAGE = String.raw`
<html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"Blog"},{"@type":"Recipe","name":"Maa Ki Dal","description":"Creamy dal","recipeYield":"Serves 4","prepTime":"PT10M","cookTime":"PT30M","recipeCuisine":"Indian","recipeCategory":"Main","suitableForDiet":"https://schema.org/VegetarianDiet","recipeIngredient":["1 cup toor dal","2 tbsp ghee","Salt to taste"],"recipeInstructions":[{"@type":"HowToStep","text":"Rinse the dal."},{"@type":"HowToSection","name":"Finish","itemListElement":[{"@type":"HowToStep","text":"Simmer 20 minutes and temper."}]}],"image":["https://cdn.example.com/dal.jpg"],"author":{"@type":"Person","name":"Nani"}}]}
</script>
</head><body>rendered copy</body></html>
`;

describe('extractRecipeFromJsonLd', () => {
  it('finds a Recipe inside an @graph and maps it', () => {
    const recipe = extractRecipeFromJsonLd(PAGE);
    expect(recipe).not.toBeNull();
    expect(recipe!.title).toBe('Maa Ki Dal');
    expect(recipe!.servings).toBe(4);
    expect(recipe!.prepMinutes).toBe(10);
    expect(recipe!.cookMinutes).toBe(30);
    expect(recipe!.cuisine).toBe('Indian');
    expect(recipe!.dietTags).toContain('vegetarian');
    expect(recipe!.thumbnailUrl).toBe('https://cdn.example.com/dal.jpg');
    expect(recipe!.author).toBe('Nani');
    expect(recipe!.ingredients).toEqual([
      { name: 'toor dal', qty: 1, unit: 'cup' },
      { name: 'ghee', qty: 2, unit: 'tbsp' },
      { name: 'Salt to taste', qty: null, unit: null },
    ]);
    expect(recipe!.steps.map((s) => s.text)).toEqual([
      'Rinse the dal.',
      'Simmer 20 minutes and temper.',
    ]);
    expect(recipe!.steps[1]!.timerSec).toBe(1200);
  });

  it('returns null for a page without JSON-LD', () => {
    expect(extractRecipeFromJsonLd('<html><body>nothing</body></html>')).toBeNull();
  });

  it('skips malformed JSON-LD blocks and keeps looking', () => {
    const html = '<script type="application/ld+json">{bad json,}</script>' + PAGE;
    expect(extractRecipeFromJsonLd(html)?.title).toBe('Maa Ki Dal');
  });

  it('ignores a Recipe node that carries no content', () => {
    const html = '<script type="application/ld+json">{"@type":"Recipe","name":"Menu"}</script>';
    expect(extractRecipeFromJsonLd(html)).toBeNull();
  });

  it('finds a Recipe nested under mainEntity', () => {
    const node = findRecipeNode({ '@type': 'WebPage', mainEntity: { '@type': 'Recipe', name: 'X', recipeIngredient: ['1 egg'] } });
    expect(node?.name).toBe('X');
  });
});
