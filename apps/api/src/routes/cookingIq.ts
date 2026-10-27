// Route domain: Cooking IQ (NF4, new_features.md §9.8) — the user's own
// per-recipe technique stats. AI insights ride the memories surface
// (GET /memories?category=technique_insight) so retention tiers apply there.
// This route exposes the raw aggregates; gated on cookingIqStats.
import { Hono } from 'hono';
import { desc, eq } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { PLANS } from '@choply/shared';

export const cookingIqRoutes = new Hono<{ Bindings: Env }>();

/** GET /cooking-iq — per-recipe technique aggregates from session history. */
cookingIqRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].cookingIqStats) {
    throw err.entitlementPlan('Cooking IQ requires Pro or higher');
  }

  const rows = await db.query.techniqueStats.findMany({
    where: (t, { eq }) => eq(t.userId, user.id),
    orderBy: (t, { desc }) => [desc(t.lastCookedAt)],
    limit: 100,
  });

  const out = [];
  for (const r of rows) {
    const [recipe] = await db
      .select({ title: s.recipes.title })
      .from(s.recipes)
      .where(eq(s.recipes.id, r.recipeId));
    out.push({
      recipeId: r.recipeId,
      recipeTitle: recipe?.title ?? null,
      timesCooked: r.timesCooked,
      avgSessionSeconds: r.avgSessionSeconds != null ? Number(r.avgSessionSeconds) : null,
      substitutionCount: r.substitutionCount,
      visionOnPathRate: r.visionOnPathRate != null ? Number(r.visionOnPathRate) : null,
      avgRating: r.avgRating != null ? Number(r.avgRating) : null,
      lastCookedAt: r.lastCookedAt,
      // Insights are readable via GET /memories?category=technique_insight —
      // surfaced here as a count so the UI can badge the card.
      insightsAvailable: PLANS[tier].cookingIqInsights && r.timesCooked >= 3,
    });
  }
  return c.json({ data: out });
});
