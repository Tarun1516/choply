// Tool implementations for the Cooking Partner supervisor — the task engine
// bridge (docs/09 §4). Every tool reads/writes the DURABLE session state in
// Postgres so REST clients, cook-together viewers, and the live voice loop
// all see one truth. Completion-confidence model: user=1.0, timer=0.9,
// vision≥0.7 asks first, AI inference always confirms verbally.
import { routeModel } from '@choply/ai';
import { and, desc, eq } from 'drizzle-orm';
import { ingredientHits } from '@choply/shared';
import {
  partnerSessions, sessionTasks, sessionTimers, sessionEvents, memories, recipes, recipeIngredients,
  dietaryProfiles, shoppingCarts, shoppingCartItems, userSettings,
} from '@choply/db';

export interface ToolDeps {
  db: ReturnType<typeof import('./_db').db>;
  sessionId: string;
  recipeId: string;
  language: string;
}

export function makeToolRouter(deps: ToolDeps) {
  const { db, sessionId, recipeId } = deps;

  async function activeTask() {
    return db.query.sessionTasks.findFirst({
      where: (t, { and }) => and(eq(t.sessionId, sessionId), eq(t.status, 'active')),
    });
  }

  async function logEvent(kind: string, payload: Record<string, unknown>): Promise<void> {
    await db.insert(sessionEvents).values({ sessionId, kind, payload: payload as never });
  }

  async function sessionOwner() {
    const [session] = await db.select().from(partnerSessions).where(eq(partnerSessions.id, sessionId));
    return session?.ownerId ? { userId: session.ownerId, workspaceId: session.workspaceId ?? null } : null;
  }

  return {
    /** addToShoppingList — hands-free; refuses food someone is allergic to unless the cook insists. */
    async addToShoppingList(args: { name?: string; quantity?: number; unit?: string; confirmed?: boolean }): Promise<Record<string, unknown>> {
      const name = String(args.name ?? '').trim().slice(0, 200);
      const owner = await sessionOwner();
      if (!name || !owner) return { error: 'name required' };
      const diets = await db.select().from(dietaryProfiles)
        .where(and(eq(dietaryProfiles.userId, owner.userId), eq(dietaryProfiles.active, true)));
      const hits = ingredientHits(name, diets.map((d) => ({ member: d.memberName, allergens: d.allergens, conditions: d.conditions, severity: d.severity })));
      if (hits.length && !args.confirmed) {
        return { added: false, warning: `${name} is not safe for ${hits.map((h) => h.member).join(', ')}. Ask the cook, then call again with confirmed: true only if they say yes.` };
      }
      let [cart] = await db.select().from(shoppingCarts)
        .where(and(owner.workspaceId ? eq(shoppingCarts.workspaceId, owner.workspaceId) : eq(shoppingCarts.ownerId, owner.userId), eq(shoppingCarts.state, 'draft')))
        .orderBy(desc(shoppingCarts.createdAt))
        .limit(1);
      if (!cart) {
        [cart] = await db.insert(shoppingCarts)
          .values({ ownerId: owner.workspaceId ? null : owner.userId, workspaceId: owner.workspaceId, state: 'draft' })
          .returning();
      }
      const quantity = Number.isFinite(args.quantity) && args.quantity! > 0 ? args.quantity! : 1;
      await db.insert(shoppingCartItems).values({ cartId: cart!.id, name, quantity: String(quantity), unit: args.unit?.slice(0, 30) || 'pc' });
      await logEvent('shopping_add', { name, quantity });
      return { added: true, name, quantity };
    },

    /** noteForNextTime — "half the chilli next time" reaches the next plan and cook. */
    async noteForNextTime(args: { note?: string }): Promise<Record<string, unknown>> {
      const note = String(args.note ?? '').trim().slice(0, 300);
      const owner = await sessionOwner();
      if (!note || !owner) return { error: 'note required' };
      const [settings] = await db.select({ toggles: userSettings.memoryToggles }).from(userSettings).where(eq(userSettings.userId, owner.userId));
      if ((settings?.toggles as { preferences?: boolean } | null)?.preferences === false) {
        return { saved: false, reason: 'The cook has switched preference memory off.' };
      }
      const [recipe] = await db.select({ title: recipes.title }).from(recipes).where(eq(recipes.id, recipeId));
      await db.insert(memories).values({
        ownerId: owner.userId,
        kind: 'preference',
        content: `For ${recipe?.title ?? 'this recipe'}: ${note}`,
        structured: { recipeId, note, sessionId, source: 'partner' } as never,
        occurredAt: new Date(),
      });
      await logEvent('note_saved', { note });
      return { saved: true };
    },

    /** getCurrentStep — current active task + progress counts. */
    async getCurrentStep(): Promise<Record<string, unknown>> {
      const tasks = await db.query.sessionTasks.findMany({
        where: eq(sessionTasks.sessionId, sessionId),
        orderBy: (t, { asc }) => [asc(t.taskOrder)],
      });
      const active = tasks.find((t) => t.status === 'active');
      if (!active) {
        return { done: true, message: 'All steps are complete.' };
      }
      return {
        taskOrder: active.taskOrder,
        label: active.label,
        completedCount: tasks.filter((t) => t.status === 'completed').length,
        totalCount: tasks.length,
      };
    },

    /** markTaskComplete — advance the engine (user confirmation = 1.0). */
    async markTaskComplete(args: { taskOrder?: number; completedBy?: string }): Promise<Record<string, unknown>> {
      const wanted = typeof args.taskOrder === 'number' ? args.taskOrder : null;
      const target = wanted === null
        ? await activeTask()
        : await db.query.sessionTasks.findFirst({ where: (t, { and }) => and(eq(t.sessionId, sessionId), eq(t.taskOrder, wanted)) });
      if (!target) return { error: 'no such task' };

      await db
        .update(sessionTasks)
        .set({ status: 'completed', completedBy: (args.completedBy ?? 'user') as never, completedAt: new Date() })
        .where(and(eq(sessionTasks.sessionId, sessionId), eq(sessionTasks.taskOrder, target.taskOrder)));

      // Activate the next pending task — honouring the dependency DAG (FR-3.7):
      // pick the lowest-order pending task whose dependsOn are ALL completed.
      // Falls back to the lowest pending task if no task's deps are satisfied,
      // so a degenerate/acyclic-free DAG can never deadlock the engine.
      const allTasks = await db.query.sessionTasks.findMany({
        where: (t, { and }) => and(eq(t.sessionId, sessionId)),
      });
      const completedOrders = new Set(allTasks.filter((t) => t.status === 'completed').map((t) => t.taskOrder));
      const pending = allTasks
        .filter((t) => t.status === 'pending')
        .sort((a, b) => a.taskOrder - b.taskOrder);
      const depsSatisfied = (t: { dependsOn: number[] | null }) =>
        !t.dependsOn || t.dependsOn.length === 0 || t.dependsOn.every((d) => completedOrders.has(d));
      const next = pending.find(depsSatisfied) ?? pending[0] ?? null;
      if (next) {
        await db.update(sessionTasks).set({ status: 'active' }).where(and(eq(sessionTasks.sessionId, sessionId), eq(sessionTasks.taskOrder, next.taskOrder)));
      }
      await logEvent('task_completed', { taskOrder: target.taskOrder, by: args.completedBy ?? 'user' });
      return { completed: target.taskOrder, next: next ? { taskOrder: next.taskOrder, label: next.label } : null };
    },

    /** setTimer — named concurrent timer with server-side state. */
    async setTimer(args: { label: string; durationSec: number }): Promise<Record<string, unknown>> {
      if (!args.label || !Number.isFinite(args.durationSec) || args.durationSec < 5 || args.durationSec > 4 * 3600) {
        return { error: 'label + durationSec (5s..4h) required' };
      }
      const [timer] = await db
        .insert(sessionTimers)
        .values({ sessionId, label: args.label.slice(0, 120), durationS: Math.round(args.durationSec), firesAt: new Date(Date.now() + args.durationSec * 1000), state: 'running' })
        .returning();
      await logEvent('timer_set', { label: args.label, durationSec: args.durationSec });
      return { timerId: timer!.id, label: timer!.label, endsAt: timer!.firesAt };
    },

    /** getSubstitutions — what has been swapped this session. */
    async getSubstitutions(): Promise<Record<string, unknown>> {
      const events = await db.query.sessionEvents.findMany({
        where: (e, { and }) => and(eq(e.sessionId, sessionId), eq(e.kind, 'replan')),
      });
      const subs = events.map((e) => (e.payload as { substitution?: unknown } | null)?.substitution).filter(Boolean);
      return { substitutions: subs, count: subs.length };
    },

    /**
     * replanTasks — substitution replanning (docs/09 §4.3): resolve ratio via
     * one Flash reasoning pass, rewrite ONLY pending/active rows, log the full
     * Replan record, flag allergen introductions for verbal confirmation.
     */
    async replanTasks(args: { fromIngredient: string; toIngredient: string }): Promise<Record<string, unknown>> {
      if (!args.fromIngredient || !args.toIngredient) return { error: 'fromIngredient and toIngredient required' };

      const pending = await db.query.sessionTasks.findMany({
        where: (t, { and }) => and(eq(t.sessionId, sessionId)),
      });
      const needle = args.fromIngredient.toLowerCase();
      const affected = pending.filter((t) => t.status !== 'completed' && t.label.toLowerCase().includes(needle));
      const generation = Math.max(0, ...pending.map((t) => t.replanGeneration)) + 1;

      let announced = `Swapped ${args.fromIngredient} → ${args.toIngredient}. Updated ${affected.length} remaining step${affected.length === 1 ? '' : 's'}.`;
      let allergenIntroduced: string | null = null;
      let quantityRatio = 1;

      // Ratio/technique reasoning via Flash when a key exists; deterministic
      // fallback keeps the engine honest offline.
      const apiKey = process.env.GEMINI_API_KEY;
      if (apiKey && affected.length > 0) {
        try {
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${routeModel('agent_cheap')}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: 'You are a culinary replanning engine. Respond ONLY with JSON {"quantityRatio":number,"techniqueChange":string,"allergenIntroduced":string|null,"announcedText":string}. Compute the standard culinary equivalence ratio; set allergenIntroduced when the swap adds nuts/dairy/gluten/shellfish/soy/egg.' }] },
              contents: [{ role: 'user', parts: [{ text: `FROM ${args.fromIngredient} TO ${args.toIngredient}` }] }],
              generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
            }),
          });
          if (res.ok) {
            const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
            const parsed = JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}') as {
              quantityRatio?: number; techniqueChange?: string; allergenIntroduced?: string | null; announcedText?: string;
            };
            quantityRatio = Number.isFinite(parsed.quantityRatio) && parsed.quantityRatio! > 0 ? parsed.quantityRatio! : 1;
            allergenIntroduced = parsed.allergenIntroduced ?? null;
            if (parsed.announcedText) announced = parsed.announcedText.slice(0, 300);
            else if (parsed.techniqueChange) announced += ` Technique note: ${parsed.techniqueChange}`;
          }
        } catch {
          /* deterministic path already prepared */
        }
      }

      for (const task of affected) {
        await db
          .update(sessionTasks)
          .set({
            label: task.label.replace(new RegExp(escapeRegExp(args.fromIngredient), 'gi'), args.toIngredient),
            replanGeneration: generation,
            payload: { ...((task.payload as object) ?? {}), substitution: { from: args.fromIngredient, to: args.toIngredient, ratio: quantityRatio } } as never,
          })
          .where(and(eq(sessionTasks.sessionId, sessionId), eq(sessionTasks.taskOrder, task.taskOrder)));
      }

      const [session] = await db.select().from(partnerSessions).where(eq(partnerSessions.id, sessionId));
      if (session) {
        await db.update(partnerSessions).set({ substitutionsCount: session.substitutionsCount + 1, updatedAt: new Date() }).where(eq(partnerSessions.id, sessionId));
      }
      await logEvent('replan', {
        substitution: { fromIngredient: args.fromIngredient, toIngredient: args.toIngredient },
        rewrittenTaskOrders: affected.map((t) => t.taskOrder),
        announcedText: announced,
        allergenIntroduced,
      });
      return { announced, rewritten: affected.length, allergenIntroduced };
    },

    /**
     * setCameraVisionMode — mid-session vision toggle (FR-3.4). Persisted on
     * the session so a worker restart honours the cook's choice, and echoed
     * to clients so the camera chip reflects reality.
     */
    async setCameraVisionMode(args: { enabled: boolean }): Promise<Record<string, unknown>> {
      const enabled = Boolean(args?.enabled);
      await db
        .update(partnerSessions)
        .set({ cameraEnabled: enabled, updatedAt: new Date() })
        .where(eq(partnerSessions.id, sessionId));
      await logEvent('vision_mode', { enabled });
      return { cameraVisionEnabled: enabled };
    },

    /**
     * getRecipeContext — the full recipe body for the active recipe so the
     * model can reason about ingredients, step order and expected states
     * without guessing (FR-3.3 / FR-3.6). Returns compact text, not raw JSON:
     * the model transcribes everything it is given into subtitles.
     */
    async getRecipeContext(): Promise<Record<string, unknown>> {
      const [recipe] = await db.select().from(recipes).where(eq(recipes.id, recipeId));
      if (!recipe) return { error: 'recipe not found' };
      const ings = await db.query.recipeIngredients.findMany({
        where: eq(recipeIngredients.recipeId, recipeId),
        orderBy: (i, { asc }) => [asc(i.lineOrder)],
      });
      return {
        title: recipe.title ?? 'Untitled',
        servings: recipe.servings == null ? null : String(recipe.servings),
        ingredients: ings.map((i) => `${i.quantity ?? ''}${i.unit ?? ''} ${i.name ?? ''}`.trim()),
        // Task labels ARE the step text (the compiler produced them), so the
        // ordered task list is the most useful step view the model can read.
        steps: (await db.query.sessionTasks.findMany({
          where: eq(sessionTasks.sessionId, sessionId),
          orderBy: (t, { asc }) => [asc(t.taskOrder)],
        })).map((t) => `${t.taskOrder}. ${t.label}`),
      };
    },

    /** recallCooks — memory-in-context for the session (docs/09 §6.2 MEMORY). */
    async recallCooks(args: { query: string }): Promise<Record<string, unknown>> {
      const owner = await db.query.partnerSessions.findFirst({
        where: eq(partnerSessions.id, sessionId),
        columns: { ownerId: true },
      });
      if (!owner) return { recalls: [] };
      const rows = await db.query.memories.findMany({
        where: (m, { eq }) => eq(m.ownerId, owner.ownerId),
        orderBy: (m, { desc }) => [desc(m.occurredAt)],
        limit: 20,
      });
      const tokens = new Set((args.query ?? '').toLowerCase().split(/\W+/).filter(Boolean));
      const scored = rows
        .map((m) => ({ m, score: tokens.size === 0 ? 0 : [...tokens].filter((t) => m.content.toLowerCase().includes(t)).length / tokens.size }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      return {
        recalls: scored.map(({ m }) => ({ text: m.content.slice(0, 160), occurredAt: m.occurredAt })),
      };
    },

    /** saveSessionSummary — closing summary hook (FR-3.11).
     *  Writes a memory row tagged kind='session_summary' so the long-term
     *  recall layer captures what the cook produced. structured carries the
     *  sessionId + source='partner' for downstream filtering. */
    async saveSessionSummary(args: { summary: string }): Promise<Record<string, unknown>> {
      const text = String(args.summary ?? '').slice(0, 2000);
      const session = await db.query.partnerSessions.findFirst({ where: eq(partnerSessions.id, sessionId) });
      const ownerId = session?.ownerId;
      if (!ownerId) {
        await logEvent('session_summary', { summary: text, error: 'no_owner' });
        return { saved: false, error: 'session has no owner' };
      }
      await db.insert(memories).values({
        ownerId,
        kind: 'session_summary',
        content: text,
        structured: { sessionId, source: 'partner' } as never,
        occurredAt: new Date(),
      });
      await logEvent('session_summary', { summary: text });
      return { saved: true, sessionId };
    },
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
