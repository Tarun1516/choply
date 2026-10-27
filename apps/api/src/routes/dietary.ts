// Route domain: dietary profiles (NF7 health guardian, new_features.md §9.8).
// Household member profiles carrying allergies / conditions / preferences.
// Enforcement points: discovery proposals (chips), partner session context,
// substitution replan double-confirm, shopping drafts — all call the shared
// conflictsForIngredients() helper exported here.
import { Hono } from 'hono';
import { and, eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { trackEvent } from '../lib/metrics';
import {
  PLANS, dietaryProfileSchema, dietaryProfilePatchSchema, dietaryEvaluateSchema, ANALYTICS_EVENTS,
} from '@choply/shared';

export const dietaryRoutes = new Hono<{ Bindings: Env }>();

function toView(p: typeof s.dietaryProfiles.$inferSelect) {
  return {
    id: p.id,
    memberName: p.memberName,
    kind: p.kind,
    allergens: p.allergens,
    conditions: p.conditions,
    severity: p.severity,
    note: p.note,
    active: p.active,
    createdAt: p.createdAt,
  };
}

/** Token normalization: lowercase, trim, collapse inner whitespace/underscores
 *  so 'Peanut Oil' and 'peanut_oil' match the same guard. */
export function normalizeTokens(values: string[]): string[] {
  return values
    .map((v) => v.toLowerCase().trim().replace(/\s+/g, '_'))
    .filter((v) => v.length > 0);
}

export interface GuardianConflict {
  profileId: string;
  memberName: string;
  kind: string;
  severity: string | null;
  matchedOn: string[];
}

/**
 * Match free-text ingredient names (and optional canonical allergen tags)
 * against the household's active guardian profiles. Matching is token-based:
 * a profile token conflicts when it appears as a whole token OR as a substring
 * of a normalized ingredient name ('peanut' inside 'peanut_butter').
 */
export async function conflictsForIngredients(
  db: DbClient,
  userId: string,
  ingredients: string[],
): Promise<GuardianConflict[]> {
  const profiles = await db.query.dietaryProfiles.findMany({
    where: (p, { and, eq }) => and(eq(p.userId, userId), eq(p.active, true)),
  });
  if (profiles.length === 0) return [];

  const normalized = normalizeTokens(ingredients);
  const conflicts: GuardianConflict[] = [];
  for (const p of profiles) {
    const guards = normalizeTokens([...(p.allergens ?? []), ...(p.conditions ?? [])]);
    if (guards.length === 0) continue;
    const matchedOn = new Set<string>();
    for (const guard of guards) {
      for (const ing of normalized) {
        if (ing === guard || ing.includes(guard) || guard.includes(ing)) {
          matchedOn.add(guard);
        }
      }
    }
    if (matchedOn.size > 0) {
      conflicts.push({
        profileId: p.id,
        memberName: p.memberName,
        kind: p.kind,
        severity: p.severity,
        matchedOn: [...matchedOn],
      });
    }
  }
  return conflicts;
}

/** GET /dietary/profiles — the household list. */
dietaryRoutes.get('/profiles', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.dietaryProfiles.findMany({
    where: (p, { eq }) => eq(p.userId, user.id),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 100,
  });
  return c.json({ data: rows.map(toView) });
});

/** POST /dietary/profiles — create, capped by the plan (dietaryProfilesMax). */
dietaryRoutes.post('/profiles', idempotency(), validate(dietaryProfileSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const max = PLANS[tier].dietaryProfilesMax;
  if (max !== -1) {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(s.dietaryProfiles)
      .where(eq(s.dietaryProfiles.userId, user.id));
    if ((row?.count ?? 0) >= max) {
      throw err.entitlementLimit(`Household profiles limit reached (${max} on ${tier}).`, {
        limit: max,
        used: row?.count ?? 0,
        resetsAt: null,
        upgradePlan: 'ai_pro_plus',
      });
    }
  }

  const body = c.get('validated') as {
    memberName: string; kind: string; allergens: string[]; conditions: string[];
    severity?: string; note?: string; active: boolean;
  };
  const [row] = await db.insert(s.dietaryProfiles).values({
    userId: user.id,
    memberName: body.memberName,
    kind: body.kind,
    allergens: normalizeTokens(body.allergens ?? []),
    conditions: normalizeTokens(body.conditions ?? []),
    severity: body.severity ?? null,
    note: body.note ?? null,
    active: body.active,
  }).returning();
  return c.json(toView(row!), 201);
});

/** PATCH /dietary/profiles/:id */
dietaryRoutes.patch('/profiles/:id', validate(dietaryProfilePatchSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const existing = await db.query.dietaryProfiles.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), eq(p.userId, user.id)),
  });
  if (!existing) throw err.notFound('Profile not found');

  const body = c.get('validated') as Partial<{
    memberName: string; kind: string; allergens: string[]; conditions: string[];
    severity: string; note: string; active: boolean;
  }>;
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (body.memberName !== undefined) patch.memberName = body.memberName;
  if (body.kind !== undefined) patch.kind = body.kind;
  if (body.allergens !== undefined) patch.allergens = normalizeTokens(body.allergens);
  if (body.conditions !== undefined) patch.conditions = normalizeTokens(body.conditions);
  if (body.severity !== undefined) patch.severity = body.severity;
  if (body.note !== undefined) patch.note = body.note;
  if (body.active !== undefined) patch.active = body.active;

  const [row] = await db.update(s.dietaryProfiles).set(patch as never)
    .where(eq(s.dietaryProfiles.id, existing.id)).returning();
  return c.json(toView(row!));
});

/** DELETE /dietary/profiles/:id */
dietaryRoutes.delete('/profiles/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const existing = await db.query.dietaryProfiles.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), eq(p.userId, user.id)),
  });
  if (!existing) throw err.notFound('Profile not found');
  await db.delete(s.dietaryProfiles).where(eq(s.dietaryProfiles.id, existing.id));
  return c.body(null, 204);
});

/** POST /dietary/evaluate — which household profiles conflict with these
 *  ingredients? Used by proposal cards, cart drafts, and the partner client. */
dietaryRoutes.post('/evaluate', validate(dietaryEvaluateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { ingredients: string[] };
  const conflicts = await conflictsForIngredients(db, user.id, body.ingredients);
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.guardianCheck, {
    surface: 'evaluate', conflicts: conflicts.length,
  });
  return c.json({ conflicts });
});
