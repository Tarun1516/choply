// Step timers: the DB column is SECONDS, the zod schema and the client are
// MINUTES. The survey flagged this as a possible unit bug; it is not — both
// write sites multiply by 60 and both read sites divide and round.
//
// This test exists to pin that conversion so a future "simplification" does not
// quietly turn a 15-minute step into 15 seconds.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const recipes = read('apps/api/src/routes/recipes.ts');
const compiler = read('apps/api/src/lib/taskCompiler.ts');
const schema = read('packages/db/src/schema/recipes.ts');
const zodRecipe = read('packages/shared/src/schemas/recipe.ts');

describe('step timers convert between seconds and minutes consistently', () => {
  it('the column is named and typed as seconds', () => {
    expect(schema).toMatch(/timerSeconds: integer\('timer_seconds'\)/);
  });

  it('the public contract is minutes', () => {
    expect(zodRecipe).toMatch(/timerMinutes: z\.number\(\)/);
  });

  it('both write sites convert minutes -> seconds', () => {
    const writes = recipes.match(/timerSeconds: step\.timerMinutes \? step\.timerMinutes \* 60 : null/g) ?? [];
    // create and update
    expect(writes.length).toBeGreaterThanOrEqual(2);
  });

  it('the read mapper converts seconds -> minutes', () => {
    expect(recipes).toMatch(
      /timerMinutes: st\.timerSeconds \? Math\.round\(st\.timerSeconds \/ 60\) : undefined/,
    );
  });

  it('the task compiler reports minutes but stores seconds in the payload', () => {
    expect(compiler).toMatch(/timerMinutes: Math\.round\(step\.timerSeconds \/ 60\)/);
    expect(compiler).toMatch(/durationS: step\.timerSeconds/);
  });
});
