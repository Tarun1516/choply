// Session-finalize analytics (NF4 Cooking IQ + B1 compliance, new_features.md).
// Called from POST /partner/sessions/:id/end. Every value is a NUMERIC
// aggregate over the session's own durable rows — never recipe plaintext,
// never camera content (FR-3.13).
import { and, eq, inArray } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

export interface ComplianceResult {
  onPathRate: number | null;
  durationDeltaSec: number | null;
  substitutionCount: number;
  score: number | null;
  taskDeviations: Record<string, unknown>;
}

/**
 * NF4 — upsert per-user × per-recipe technique stats from a finished session.
 * Vision on-path rate comes from the session's vision_flag/off_path_flag
 * events (payload {onPath, confidence}); ratings ride the end body.
 */
export async function upsertTechniqueStats(
  db: DbClient,
  args: {
    userId: string;
    recipeId: string;
    sessionSeconds: number;
    substitutionsCount: number;
    rating: number | null;
    visionOnPathRate: number | null;
  },
): Promise<void> {
  const [existing] = await db
    .select()
    .from(s.techniqueStats)
    .where(and(eq(s.techniqueStats.userId, args.userId), eq(s.techniqueStats.recipeId, args.recipeId)));

  if (!existing) {
    await db.insert(s.techniqueStats).values({
      userId: args.userId,
      recipeId: args.recipeId,
      timesCooked: 1,
      totalSessions: 1,
      avgSessionSeconds: String(args.sessionSeconds),
      substitutionCount: args.substitutionsCount,
      visionOnPathRate: args.visionOnPathRate != null ? String(args.visionOnPathRate) : null,
      avgRating: args.rating != null ? String(args.rating) : null,
      lastCookedAt: new Date(),
    });
    return;
  }

  const sessions = existing.totalSessions + 1;
  const prevAvg = Number(existing.avgSessionSeconds ?? 0);
  const newAvg = (prevAvg * existing.totalSessions + args.sessionSeconds) / sessions;
  const prevRate = existing.visionOnPathRate != null ? Number(existing.visionOnPathRate) : null;
  const newRate =
    args.visionOnPathRate != null
      ? prevRate != null
        ? (prevRate * existing.totalSessions + args.visionOnPathRate) / sessions
        : args.visionOnPathRate
      : prevRate;
  const prevRating = existing.avgRating != null ? Number(existing.avgRating) : null;
  const newRating =
    args.rating != null
      ? prevRating != null
        ? (prevRating * existing.totalSessions + args.rating) / sessions
        : args.rating
      : prevRating;

  await db
    .update(s.techniqueStats)
    .set({
      timesCooked: existing.timesCooked + 1,
      totalSessions: sessions,
      avgSessionSeconds: String(Math.round(newAvg)),
      substitutionCount: existing.substitutionCount + args.substitutionsCount,
      visionOnPathRate: newRate != null ? String(newRate.toFixed(3)) : null,
      avgRating: newRating != null ? String(newRating.toFixed(2)) : null,
      lastCookedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(s.techniqueStats.id, existing.id));
}

/** Vision on-path rate for one session from its durable events. */
export async function sessionOnPathRate(db: DbClient, sessionId: string): Promise<number | null> {
  const events = await db.query.sessionEvents.findMany({
    where: (e, { and, eq }) => and(
      eq(e.sessionId, sessionId),
      inArray(e.kind, ['vision_flag', 'off_path_flag']),
    ),
  });
  if (events.length === 0) return null;
  let onPath = 0;
  for (const e of events) {
    if ((e.payload as { onPath?: boolean } | null)?.onPath !== false) onPath += 1;
  }
  return onPath / events.length;
}

/**
 * B1 — consistency score for a workspace cook session. Score blends on-path
 * vision rate (0.5), task completion ratio (0.3), and duration adherence
 * (0.2) against the recipe's expected cook time. Numeric aggregates only.
 */
export async function computeSessionCompliance(
  db: DbClient,
  args: {
    sessionId: string;
    workspaceId: string;
    recipeId: string;
    cookUserId: string;
    durationSec: number;
    substitutionsCount: number;
  },
): Promise<ComplianceResult | null> {
  const onPathRate = await sessionOnPathRate(db, args.sessionId);

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, args.sessionId),
  });
  const completed = tasks.filter((t) => t.status === 'completed').length;
  const completionRatio = tasks.length > 0 ? completed / tasks.length : null;

  const [recipe] = await db
    .select({ cookMinutes: s.recipes.cookMinutes, prepMinutes: s.recipes.prepMinutes })
    .from(s.recipes)
    .where(eq(s.recipes.id, args.recipeId));
  const expectedSec = ((recipe?.cookMinutes ?? 0) + (recipe?.prepMinutes ?? 0)) * 60;
  const durationDeltaSec = expectedSec > 0 ? args.durationSec - expectedSec : null;
  // Adherence: 1.0 when on time, decaying 10% per minute of overshoot,
  // floored at 0 (undershoot doesn't score against the cook).
  const adherence =
    durationDeltaSec != null
      ? durationDeltaSec <= 0
        ? 1
        : Math.max(0, 1 - (durationDeltaSec / 60) * 0.1)
      : null;

  const parts: number[] = [];
  const weights: number[] = [];
  if (onPathRate != null) { parts.push(onPathRate); weights.push(0.5); }
  if (completionRatio != null) { parts.push(completionRatio); weights.push(0.3); }
  if (adherence != null) { parts.push(adherence); weights.push(0.2); }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const score = weightSum > 0 ? parts.reduce((a, p, i) => a + p * weights[i]!, 0) / weightSum : null;

  const result: ComplianceResult = {
    onPathRate,
    durationDeltaSec,
    substitutionCount: args.substitutionsCount,
    score,
    taskDeviations: { completed, total: tasks.length },
  };

  await db.insert(s.sessionCompliance).values({
    sessionId: args.sessionId,
    workspaceId: args.workspaceId,
    recipeId: args.recipeId,
    cookUserId: args.cookUserId,
    onPathRate: onPathRate != null ? String(onPathRate.toFixed(3)) : null,
    durationDeltaSec,
    substitutionCount: args.substitutionsCount,
    score: score != null ? String(score.toFixed(3)) : null,
    taskDeviations: result.taskDeviations as never,
  }).onConflictDoNothing();

  return result;
}
