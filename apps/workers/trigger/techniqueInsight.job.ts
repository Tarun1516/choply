// NF4 Cooking IQ insight generation (new_features.md): on the 3rd cook of a
// recipe (and every cook after), one cheap-LLM pass over the user's own
// technique stats produces a personal insight ("your biryani rated best when
// you soaked the rice 30 min — you skipped that yesterday"). The insight is a
// `technique_insight` memory row so plan retention (30d/2yr/full) and the
// privacy toggles govern it exactly like every other memory.
import { task, tasks } from '@trigger.dev/sdk/v3';
import { and, desc, eq } from 'drizzle-orm';
import { techniqueStats, memories, recipes, partnerSessions } from '@choply/db';
import { db } from './_db';
import { trackEvent, ANALYTICS_EVENTS } from '@choply/shared';
import { generateJson, usageCostUsd, type TokenUsage } from '../src/lib/gemini';

const MIN_COOKS_FOR_INSIGHT = 3;

interface Insight {
  insight: string;
  evidence: string;
}

export const techniqueInsight = task({
  id: 'technique-insight',
  machine: 'small-1x',
  run: async (payload: { userId: string; recipeId: string }) => {
    const d = db();

    const [stats] = await d
      .select()
      .from(techniqueStats)
      .where(and(eq(techniqueStats.userId, payload.userId), eq(techniqueStats.recipeId, payload.recipeId)));
    if (!stats || stats.timesCooked < MIN_COOKS_FOR_INSIGHT) {
      return { skipped: 'not_enough_cooks' as const, timesCooked: stats?.timesCooked ?? 0 };
    }

    // Recent cook history for THIS recipe grounds the insight in facts.
    const sessions = await d
      .select({ summary: partnerSessions.summary, endedAt: partnerSessions.endedAt })
      .from(partnerSessions)
      .where(and(eq(partnerSessions.ownerId, payload.userId), eq(partnerSessions.recipeId, payload.recipeId)))
      .orderBy(desc(partnerSessions.endedAt))
      .limit(5);
    const [recipe] = await d.select({ title: recipes.title }).from(recipes).where(eq(recipes.id, payload.recipeId));

    let costUsd = 0;
    const insight = await generateJson<Insight>({
      prompt: [
        `RECIPE: ${recipe?.title ?? 'unknown'}`,
        `TIMES COOKED: ${stats.timesCooked}`,
        `AVG SESSION: ${stats.avgSessionSeconds != null ? Math.round(Number(stats.avgSessionSeconds)) : '?'}s`,
        `SUBSTITUTIONS TOTAL: ${stats.substitutionCount}`,
        `VISION ON-PATH RATE: ${stats.visionOnPathRate ?? 'n/a'}`,
        `AVG RATING: ${stats.avgRating ?? 'n/a'}`,
        `RECENT SESSION SUMMARIES: ${JSON.stringify(sessions.map((x) => x.summary)).slice(0, 4000)}`,
        '',
        'Produce ONE personal insight comparing their cooks: what they did in the BEST-rated session that they skipped or changed in worse ones. Be specific and warm, one sentence insight + one sentence evidence. Never invent data you were not given.',
      ].join('\n'),
      systemInstruction:
        'You are Choply, a food-only cooking coach. Respond ONLY with compact JSON: {"insight": string, "evidence": string}.',
      onUsage: (u: TokenUsage) => { costUsd += usageCostUsd(u); },
    });
    if (!insight?.insight) return { skipped: 'model_returned_nothing' as const, costUsd };

    // Dedup: one insight per (user, recipe) generation cycle — replace the
    // previous technique_insight row for this recipe so memory stays curated.
    const existing = await d.query.memories.findMany({
      where: (m, { and, eq }) => and(eq(m.ownerId, payload.userId), eq(m.kind, 'technique_insight')),
      orderBy: (m, { desc }) => [desc(m.occurredAt)],
      limit: 50,
    });
    for (const row of existing) {
      if ((row.structured as { recipeId?: string } | null)?.recipeId === payload.recipeId) {
        await d.delete(memories).where(eq(memories.id, row.id));
      }
    }

    // PRD §11: an insight actually reached the memory surface.
    trackEvent(process.env, payload.userId, ANALYTICS_EVENTS.techniqueInsightShown, { recipeId: payload.recipeId });
    const [memory] = await d
      .insert(memories)
      .values({
        ownerId: payload.userId,
        kind: 'technique_insight',
        content: `${insight.insight} ${insight.evidence}`.trim(),
        structured: {
          recipeId: payload.recipeId,
          title: recipe?.title ?? null,
          timesCooked: stats.timesCooked,
          category: 'technique_insight',
        },
        occurredAt: new Date(),
      })
      .returning({ id: memories.id });

    if (memory) await tasks.trigger('memory-embed', { memoryId: memory.id });
    return { ok: true, insight: insight.insight, costUsd: Number(costUsd.toFixed(6)) };
  },
});
