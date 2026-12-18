// FR-3.11: end-of-session summary card → cook history + memory + pantry
// consume callbacks. Runs once when the session ends.
// FR-5.4 loop closed: the post-substitution working copy (scaled to session
// servings) decrements the matching-context pantry — what was ACTUALLY used,
// per CONTEXT §Contexts (post-cook decrement). Host's context only.
import { task, tasks } from '@trigger.dev/sdk/v3';
import { eq, sql } from 'drizzle-orm';
import { partnerSessions, memories, recipes, recipeIngredients, inboxItems } from '@choply/db';
import { PLANS } from '@choply/shared';
import { db } from './_db';

export const sessionSummary = task({
  id: 'session-summary',
  machine: 'small-1x',
  run: async (payload: { sessionId: string }) => {
    const d = db();
    const [session] = await d.select().from(partnerSessions).where(eq(partnerSessions.id, payload.sessionId));
    if (!session) throw new Error(`session ${payload.sessionId} not found`);

    const [recipe] = await d
      .select({ title: recipes.title, servings: recipes.servings, ownerId: recipes.ownerId, workspaceId: recipes.workspaceId })
      .from(recipes)
      .where(eq(recipes.id, session.recipeId));

    // FR-3.11 memory write: doc-enum kind + HUMAN-READABLE content carrying
    // the recipe name and timestamp (FR-11.2 recall guarantee).
    const endedAt = session.endedAt ?? session.updatedAt;
    const summary = session.summary as {
      cookedTitle?: string | null;
      duration?: number | null;
      tasksCompleted?: number;
      tasksTotal?: number;
      substitutions?: Array<{ fromIngredient?: string; toIngredient?: string }>;
      rating?: number | null;
      notes?: string | null;
    } | null;
    const subNames = (summary?.substitutions ?? [])
      .map((s) => (s?.fromIngredient && s?.toIngredient ? `${s.fromIngredient}→${s.toIngredient}` : null))
      .filter(Boolean);
    const content =
      `Cooked ${summary?.cookedTitle ?? recipe?.title ?? 'a recipe'} on ${endedAt.toISOString()}` +
      `${session.servings ? `, ${session.servings} servings` : ''}` +
      `${summary?.duration != null ? `, took ~${summary.duration} min` : ''}` +
      `${summary?.tasksTotal ? `, ${summary.tasksCompleted ?? 0}/${summary.tasksTotal} tasks done` : ''}` +
      `${subNames.length > 0 ? `, substitutions: ${subNames.join('; ')}` : ''}` +
      `${summary?.rating != null ? `, rated ${summary.rating}/5` : ''}` +
      `${summary?.notes ? ` — ${summary.notes}` : ''}.`;

    // §9.2 declares `sessionSummaryToMemory: false` on Free. The job wrote a
    // durable memory for every ended session regardless of plan, so Free got
    // the feature. Resolve the owner's tier and honour the flag.
    const sub = await d.query.subscriptions.findFirst({
      where: (q, { and, eq: eqCol, inArray }) =>
        and(eqCol(q.userId, session.ownerId), inArray(q.status, ['active', 'trialing'])),
      orderBy: (q, { desc }) => [desc(q.createdAt)],
    });
    const tier = (sub?.planTier as keyof typeof PLANS | undefined) ?? 'free';
    if (!PLANS[tier].sessionSummaryToMemory) {
      // Still stamp `endedAt` bookkeeping that already happened above; there is
      // simply no durable memory to write. Returned so the run is observable.
      return { skipped: 'tier' as const, tier };
    }

    // FR-11.4: the user can switch session summaries off in Privacy settings.
    // The toggle was readable but never consulted, so a user who turned it off
    // still accumulated a session_summary memory per session.
    const settings = await d.query.userSettings.findFirst({
      where: (us, { eq: eqCol }) => eqCol(us.userId, session.ownerId),
      columns: { memoryToggles: true },
    });
    const toggles = (settings?.memoryToggles as Record<string, unknown> | null) ?? {};
    if (toggles.session_summaries === false) {
      return { skipped: 'opt_out' as const, tier };
    }

    const [memory] = await d
      .insert(memories)
      .values({
        ownerId: session.ownerId,
        kind: 'session_summary',
        content,
        structured: {
          recipeId: session.recipeId,
          sessionId: session.id,
          servings: session.servings ? Number(session.servings) : null,
          substitutions: subNames,
          durationMin: summary?.duration ?? null,
          rating: summary?.rating ?? null,
          endReason: session.endReason,
        },
        occurredAt: endedAt,
      })
      .returning({ id: memories.id });

    // Cook-together light entries (CONTEXT §Memory): every participant gets a
    // consent-free personal record ("cooked X with N others") so "everything
    // I've cooked" is one timeline. Workspace members get both records;
    // roster privacy — nobody is named but the owner.
    try {
      const { cookTogetherSessions, cookTogetherParticipants } = await import('@choply/db');
      const [ct] = await d.select().from(cookTogetherSessions).where(eq(cookTogetherSessions.partnerSessionId, session.id));
      if (ct) {
        const parts = await d.select().from(cookTogetherParticipants).where(eq(cookTogetherParticipants.sessionId, ct.id));
        for (const p of parts) {
          if (!p.userId || p.userId === session.ownerId) continue;
          await d.insert(memories).values({
            ownerId: p.userId,
            kind: 'cook_event',
            content: `Cooked ${recipe?.title ?? 'a recipe'} with others on ${(session.endedAt ?? session.updatedAt).toISOString().slice(0, 10)}.`,
            structured: { source: 'cook_together_light', sessionId: ct.id, othersCount: Math.max(0, parts.length - 1) },
            occurredAt: session.endedAt ?? session.updatedAt,
          });
        }
      }
    } catch {
      /* cook-together tables absent or empty — solo sessions skip this */
    }

    // Chain embedding so semantic recall (FR-11.2) covers cook history —
    // previously memories were written with NULL embeddings forever.
    if (memory) {
      await tasks.trigger('memory-embed', { memoryId: memory.id });
    }

    // The worker runs as service role (no RLS backstop), so the recipe must be
    // proven to belong to the session owner (or their workspace) before its
    // counters are touched: a stale/injected recipeId must not mutate another
    // tenant's recipe.
    const ownsRecipe =
      recipe != null &&
      (recipe.ownerId === session.ownerId ||
        (session.workspaceId != null && recipe.workspaceId === session.workspaceId));
    if (session.endedAt && ownsRecipe) {
      const cookedAt = session.endedAt;
      await d
        .update(recipes)
        .set({ cookedCount: sql`${recipes.cookedCount} + 1`, lastCookedAt: cookedAt })
        .where(eq(recipes.id, session.recipeId));
    }

    // ── FR-5.4 post-cook consumption ──────────────────────────────────────
    // Consent-first: the worker NEVER decrements silently (the end-session
    // response already carries pantryDecrementProposal for one-tap confirm,
    // and POST /sessions/:id/apply-pantry-decrement performs it idempotently).
    // Here we only leave an inbox proposal when the user hasn't applied it,
    // so the decrement is never lost AND never double-counted.
    const baseServings = Number(recipe?.servings ?? 0);
    const sessionServings = Number(session.servings ?? 0);
    const factor = baseServings > 0 && sessionServings > 0 ? sessionServings / baseServings : 1;
    const ingredients = await d
      .select({ name: recipeIngredients.name, quantity: recipeIngredients.quantity, unit: recipeIngredients.unit })
      .from(recipeIngredients)
      .where(eq(recipeIngredients.recipeId, session.recipeId));
    const applied = (session.summary as { pantryDecrementApplied?: boolean } | null)?.pantryDecrementApplied === true;
    if (!applied && ingredients.length > 0 && factor > 0) {
      const proposalItems = ingredients
        .filter((ing) => ing.name && ing.quantity != null)
        .map((ing) => ({ name: ing.name, quantity: Number(ing.quantity) * factor, unit: ing.unit }));
      if (proposalItems.length > 0) {
        await d.insert(inboxItems).values({
          userId: session.ownerId,
          type: 'pantry_decrement_proposal',
          payload: { sessionId: session.id, recipeId: session.recipeId, items: proposalItems },
          actionState: 'pending',
        });
      }
    }

    return { memoryWritten: true, recipe: recipe?.title ?? null, pantryProposed: !applied };
  },
});
