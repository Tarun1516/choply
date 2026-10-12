// FR-1.7 tags round-trip (P1-17, migration 0022).
//
// `recipeSchema` has always had BOTH `tags` and `dietTags` as separate arrays,
// but `recipes` only had a `diet_tags` column. The API therefore accepted
// `body.tags` and threw it away, and aliased the read direction
// (`tags: r.dietTags ?? []`) so the two looked identical.
//
// Consequences, all fixed here:
//   * the mobile editor hardcoded `tags: []` / `dietTags: []` and so the
//     library tag filter — which derives its chips from loaded recipes — could
//     never open for a hand-written recipe (FR-1.7 untestable);
//   * saving an imported recipe sent `dietTags: []` and wiped the dietary
//     taxonomy Gemini had attached.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recipeSchema } from '@choply/shared';

const here = dirname(fileURLToPath(import.meta.url));
// __tests__ is <repo>/apps/mobile/__tests__ -> three levels up is the repo root.
const repoRoot = resolve(here, '..', '..', '..');

const recipesRoute = readFileSync(join(repoRoot, 'apps/api/src/routes/recipes.ts'), 'utf8');
const editor = readFileSync(join(repoRoot, 'apps/mobile/app/recipe/edit.tsx'), 'utf8');
const library = readFileSync(join(repoRoot, 'apps/mobile/app/(tabs)/library.tsx'), 'utf8');
const recipeSchemaSrc = join(repoRoot, 'packages/db/src/schema/recipes.ts');

describe('recipe tags are a real, separate column from diet_tags', () => {
  it('the recipes table has both tags and diet_tags', () => {
    const src = readFileSync(recipeSchemaSrc, 'utf8');
    expect(src).toMatch(/tags:\s*text\('tags'\)\.array\(\)/);
    expect(src).toMatch(/dietTags:\s*text\('diet_tags'\)\.array\(\)/);
  });

  it('migration 0022 adds the column', () => {
    const sql = readFileSync(join(repoRoot, 'packages/db/drizzle/0022_recipe_tags.sql'), 'utf8');
    expect(sql).toMatch(/alter table recipes add column if not exists tags text\[\]/i);
  });

  it('the read mapper no longer aliases diet_tags into tags', () => {
    expect(recipesRoute).not.toMatch(/tags:\s*r\.dietTags\s*\?\?\s*\[\]/);
    expect(recipesRoute).toMatch(/tags:\s*r\.tags\s*\?\?\s*\[\]/);
  });

  it('create persists tags and dietTags independently', () => {
    expect(recipesRoute).toMatch(/tags:\s*body\.tags\s*\?\?\s*\[\]/);
    expect(recipesRoute).toMatch(/dietTags:\s*body\.dietTags\s*\?\?\s*\[\]/);
  });

  it('update accepts tags', () => {
    expect(recipesRoute).toMatch(/if \(body\.tags !== undefined\) patch\.tags = body\.tags;/);
  });

  it('the ?tag= filter reads tags, and ?diet= reads diet_tags', () => {
    const tagBlock = recipesRoute.slice(
      recipesRoute.indexOf('if (tag) {'),
      recipesRoute.indexOf('if (diet) {'),
    );
    expect(tagBlock).toMatch(/\.tags\b/);
    expect(tagBlock).not.toMatch(/\.dietTags\b/);
  });
});

describe('the editor can actually write tags (FR-1.7 was untestable)', () => {
  it('renders the TagInput and wires it to state', () => {
    expect(editor).toMatch(/<TagInput\s+value=\{tags\}\s+onChange=\{setTags\}/);
  });

  it('no longer hardcodes empty tag arrays', () => {
    expect(editor).not.toMatch(/^\s*tags:\s*\[\],\s*$/m);
    expect(editor).not.toMatch(/^\s*dietTags:\s*\[\],\s*$/m);
  });

  it('sends the tags state and the loaded dietTags verbatim', () => {
    expect(editor).toMatch(/^\s*tags,$/m);
    expect(editor).toMatch(/^\s*dietTags,$/m);
  });

  it('loads existing tags on edit so a save round-trips them', () => {
    expect(editor).toMatch(/setTags\(r\.tags \?\? \[\]\)/);
    expect(editor).toMatch(/setDietTags\(r\.dietTags \?\? \[\]\)/);
  });
});

describe('library filter stays consistent with the write path', () => {
  it('the chip row is gated on tags that the editor can now produce', () => {
    // Chips derive from loaded recipes; the gate used to be permanently closed.
    expect(library).toMatch(/availableTags\.length > 0/);
    expect(library).toMatch(/setTagFilter/);
  });
});

describe('the schema accepts both fields as independent arrays', () => {
  const base = {
    title: 'Dal',
    servings: 4,
    ingredients: [{ name: 'lentils', quantity: 1, unit: 'cup' }],
    steps: [{ position: 1, text: 'Simmer' }],
    source: { type: 'manual' as const },
  };

  it('accepts tags and dietTags together', () => {
    const parsed = recipeSchema.parse({ ...base, tags: ['weeknight'], dietTags: ['vegan'] });
    expect(parsed.tags).toEqual(['weeknight']);
    expect(parsed.dietTags).toEqual(['vegan']);
  });

  it('defaults both to empty arrays', () => {
    const parsed = recipeSchema.parse(base);
    expect(parsed.tags).toEqual([]);
    expect(parsed.dietTags).toEqual([]);
  });
});