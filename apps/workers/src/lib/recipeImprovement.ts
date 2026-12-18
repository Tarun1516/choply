// Recipe Improvement apply (FR-4.6, plain-requirement #4).
// On user approval, materialize the diff-merged recipe as a new
// `recipe_versions` row, then bump `recipes.currentVersion` to point at it.
// Versioning is append-only: the original recipe and its prior versions are
// never mutated.
import { recipes, recipeVersions } from '@choply/db';
import type { DbClient } from '@choply/db';
import { eq, sql, desc } from 'drizzle-orm';
import { z } from 'zod';

export interface ImprovementDiffChange {
  section: 'ingredients' | 'steps' | 'title' | 'description';
  before: string;
  after: string;
  reason?: string;
}

/** Runtime contract for model-produced diff entries. The model output is
 *  untrusted: a malformed change (wrong section, empty `before`, huge text)
 *  must never reach the recipe body. An empty `before` is rejected outright:
 *  `indexOf('')` is 0, so it would replace the whole step with `after`. */
export const improvementDiffChangeSchema = z.object({
  section: z.enum(['ingredients', 'steps', 'title', 'description']),
  before: z.string().min(1).max(4000),
  after: z.string().max(4000),
  reason: z.string().max(500).optional(),
});

/** Parse an untrusted diff object; invalid entries are dropped, not applied. */
export function parseImprovementChanges(diff: unknown): { changes: ImprovementDiffChange[]; rejected: number } {
  const raw = (diff as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(raw)) return { changes: [], rejected: 0 };
  const changes: ImprovementDiffChange[] = [];
  let rejected = 0;
  for (const entry of raw) {
    const parsed = improvementDiffChangeSchema.safeParse(entry);
    if (parsed.success) changes.push(parsed.data);
    else rejected++;
  }
  return { changes, rejected };
}

export interface ApplyInput {
  runId: string;
  recipeId: string;
  actorId: string;
  /** The model's output object containing a `changes` array. */
  diff: unknown;
}

export interface ApplyOutput {
  version: number;
  recipeId: string;
  changes: ImprovementDiffChange[];
}

/** Walk a single diff change against the recipe body and produce a new body
 *  that incorporates the change. Pure function — no DB. */
export function applyDiffToBody(
  body: Record<string, unknown>,
  change: ImprovementDiffChange,
): Record<string, unknown> {
  if (change.section === 'title') {
    return { ...body, title: change.after };
  }
  if (change.section === 'description') {
    return { ...body, description: change.after };
  }
  if (change.section === 'ingredients' && Array.isArray((body as { ingredients?: unknown[] }).ingredients)) {
    const ingredients = (body as { ingredients: Array<{ name?: string; text?: string; line?: string }> }).ingredients.map((ing) => {
      const haystack = `${ing.name ?? ''} ${ing.text ?? ''} ${ing.line ?? ''}`;
      if (haystack.toLowerCase().includes(change.before.toLowerCase())) {
        return { ...ing, ...(ing.name ? { name: change.after } : {}), ...(ing.text ? { text: change.after } : {}), ...(ing.line ? { line: change.after } : {}) };
      }
      return ing;
    });
    return { ...body, ingredients };
  }
  if (change.section === 'steps' && Array.isArray((body as { steps?: unknown[] }).steps)) {
    const steps = (body as { steps: Array<{ text?: string }> }).steps.map((step) => {
      if (step.text && step.text.toLowerCase().includes(change.before.toLowerCase())) {
        // Partial replace: swap the matched substring, not the whole line.
        const idx = step.text.toLowerCase().indexOf(change.before.toLowerCase());
        return { ...step, text: step.text.slice(0, idx) + change.after + step.text.slice(idx + change.before.length) };
      }
      return step;
    });
    return { ...body, steps };
  }
  return body;
}

export async function applyRecipeImprovement(db: DbClient, input: ApplyInput): Promise<ApplyOutput> {
  // Read the recipe + the latest version.
  const [recipe] = await db
    .select({ id: recipes.id, body: recipes.body })
    .from(recipes)
    .where(eq(recipes.id, input.recipeId));
  if (!recipe) throw new Error(`recipe ${input.recipeId} not found`);

  const diff = (input.diff ?? {}) as { changes?: ImprovementDiffChange[]; summary?: string };
  // The diff is model output: coerce it through the schema before it can
  // rewrite the library. Invalid entries are dropped and recorded.
  const { changes, rejected } = parseImprovementChanges(input.diff);
  if (changes.length === 0) throw new Error('diff has no valid changes to apply');
  if (rejected > 0) {
    console.warn('[recipe-improvement] dropped invalid diff entries', { runId: input.runId, rejected });
  }

  // Compute the new body by walking each change.
  const baseBody = (recipe.body as Record<string, unknown> | null) ?? {};
  const newBody = changes.reduce((acc, change) => applyDiffToBody(acc, change), baseBody);

  // Determine the next version number.
  const [latest] = await db
    .select({ version: recipeVersions.version })
    .from(recipeVersions)
    .where(eq(recipeVersions.recipeId, input.recipeId))
    .orderBy(desc(recipeVersions.version))
    .limit(1);
  const nextVersion = (latest?.version ?? 0) + 1;

  // Insert the new version row.
  await db.insert(recipeVersions).values({
    recipeId: input.recipeId,
    version: nextVersion,
    body: newBody as never,
    diff: { changes, summary: diff.summary ?? null } as never,
    diffSummary: typeof diff.summary === 'string' ? diff.summary.slice(0, 1000) : null,
    createdBy: input.actorId,
    agentRunId: input.runId,
  } as never);

  // Bump recipes.currentVersion to point at the new version.
  await db
    .update(recipes)
    .set({ currentVersion: nextVersion as never, updatedAt: new Date() })
    .where(eq(recipes.id, input.recipeId));

  return { version: nextVersion, recipeId: input.recipeId, changes };
}

// Reference for type inference in other modules.
void sql;
