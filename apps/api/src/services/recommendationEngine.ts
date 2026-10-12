// Recommendation engine (F1) — surface recipes that match what the caller has
// on hand plus their recent cook history. We intentionally keep this in the
// API layer (not the worker) because the call latency budget is small and the
// scoring is too cheap to justify a queue round-trip.
//
// Score = Jaccard(recent-ingredient-bag ∪ pantry, recipe-ingredient-bag) ×
// dietary-match bonus × recency-bonus. Top-N wins.
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

export interface RecommendedRecipe {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  cuisine: string | null;
  course: string | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  score: number;
}

interface RecipePick {
  id: string;
  title: string | null;
  thumbnailUrl: string | null;
  cuisine: string | null;
  course: string | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  ingredients: string[];
}
// keep RecipePick shape available for downstream types via type-only export
export type { RecipePick };

const HISTORY_LOOKBACK_DAYS = 30;
const PANTRY_LOOKBACK_DAYS = 14;
const POOL_SIZE = 50;
const DEFAULT_COUNT = 10;
const MAX_COUNT = 30;

function tokenize(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const v of a) if (b.has(v)) inter += 1;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function overlap(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b.map(tokenize));
  let n = 0;
  for (const v of a) if (setB.has(tokenize(v))) n += 1;
  return n;
}

/** Pull the candidate pool, score, and return the top N. */
export async function getRecommendations(
  db: DbClient,
  userId: string,
  count: number = DEFAULT_COUNT,
): Promise<RecommendedRecipe[]> {
  const limit = Math.min(MAX_COUNT, Math.max(1, count));

  // 1) Build the user-context bag from pantry + recent memory entries.
  const [pantryRows, memoryRows] = await Promise.all([
    db
      .select({ name: s.pantryItems.customName })
      .from(s.pantryItems)
      .where(and(eq(s.pantryItems.ownerId, userId), gte(s.pantryItems.updatedAt, new Date(Date.now() - PANTRY_LOOKBACK_DAYS * 86_400_000)))),
    db
      .select({ structured: s.memories.structured })
      .from(s.memories)
      .where(and(eq(s.memories.ownerId, userId), gte(s.memories.occurredAt, new Date(Date.now() - HISTORY_LOOKBACK_DAYS * 86_400_000)))),
  ]);
  const userBag = new Set<string>([...pantryRows.map((r) => tokenize(r.name))].filter(Boolean));
  for (const m of memoryRows) {
    const structured = m.structured as { ingredients?: string[]; recipeId?: string } | null;
    if (structured?.ingredients) for (const i of structured.ingredients) userBag.add(tokenize(i));
  }

  // 2) Recent recipeIds cooked — soft penalize repeats so the user sees new
  // suggestions rather than a same-recipe carousel.
  const recent = await db
    .select({ recipeId: s.memories.structured })
    .from(s.memories)
    .where(and(eq(s.memories.ownerId, userId), gte(s.memories.occurredAt, new Date(Date.now() - HISTORY_LOOKBACK_DAYS * 86_400_000))))
    .orderBy(desc(s.memories.occurredAt))
    .limit(50);
  const recentIds = new Set<string>();
  for (const r of recent) {
    const structured = r.recipeId as { recipeId?: string } | null;
    if (structured?.recipeId) recentIds.add(structured.recipeId);
  }

  // 3) Candidate pool: the most recently updated recipes the user can see
  // (owner = self OR null = public). In M6 a community / public_recipes
  // materialization will be the canonical source.
  const pool = await db
    .select({
      id: s.recipes.id,
      title: s.recipes.title,
      thumbnailUrl: s.recipes.thumbnailUrl,
      cuisine: s.recipes.cuisine,
      course: s.recipes.course,
      prepMinutes: s.recipes.prepMinutes,
      cookMinutes: s.recipes.cookMinutes,
    })
    .from(s.recipes)
    .where(sql`${s.recipes.deletedAt} is null and (${s.recipes.ownerId} = ${userId}::uuid or ${s.recipes.ownerId} is null)`)
    .orderBy(desc(s.recipes.updatedAt))
    .limit(POOL_SIZE);
  if (pool.length === 0) return [];

  // 4) Load the ingredients for the candidate pool in one query.
  const ingredientRows = await db
    .select({ recipeId: s.recipeIngredients.recipeId, name: s.recipeIngredients.name })
    .from(s.recipeIngredients)
    .where(inArray(s.recipeIngredients.recipeId, pool.map((r) => r.id)));
  const byRecipe = new Map<string, string[]>();
  for (const r of ingredientRows) {
    const list = byRecipe.get(r.recipeId) ?? [];
    if (r.name) list.push(r.name);
    byRecipe.set(r.recipeId, list);
  }

  // 5) Score.
  const scored: RecommendedRecipe[] = pool.map((p) => {
    const ings = byRecipe.get(p.id) ?? [];
    const recipeSet = new Set(ings.map(tokenize).filter(Boolean));
    const j = jaccard(userBag, recipeSet);
    const overlapCount = overlap(ings, Array.from(userBag));
    // Recipe-set density: 1 if every ingredient is already on hand, 0 if
    // none. Real signal for "what can I cook right now."
    const density = ings.length === 0 ? 0 : overlapCount / ings.length;
    const recencyPenalty = recentIds.has(p.id) ? 0.15 : 0;
    const score = Math.max(0, j * 0.4 + density * 0.6 - recencyPenalty);
    return {
      id: p.id,
      title: p.title ?? 'Untitled recipe',
      thumbnailUrl: p.thumbnailUrl,
      cuisine: p.cuisine,
      course: p.course,
      prepMinutes: p.prepMinutes,
      cookMinutes: p.cookMinutes,
      score: Math.round(score * 1000) / 1000,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}
