// Route domain: AI Discovery — chats, SSE messages, proposals (API spec §2.3, F2).
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { DISCOVERY_MODEL, streamChat, generateRecipeProposal, extractRecipeFromText, isLikelyOffTopic, classifyFoodScope, OFF_TOPIC_REFUSAL, GeminiProviderError } from '../lib/gemini';
import { verifyIngredientList } from '@choply/shared';
import { assertPublicHttpUrl, assertResolvesPublic } from '../lib/ssrf';
import { trackEvent } from '../lib/metrics';
import { withDbForUser } from '../db';
import { PLANS, createChatSchema, sendMessageSchema, variantSchema, pageEnvelope, ANALYTICS_EVENTS } from '@choply/shared';

export const discoveryRoutes = new Hono<{ Bindings: Env }>();

discoveryRoutes.get('/chats', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // PRD §9.2 chat retention gates the LIST too: 7 days Free, 1 year Pro,
  // unlimited AI Pro+/Team+. Older chats are hidden, matching the sweeper's
  // message purge so history never outlives the plan's retention window.
  const tier = await resolveTier(db, user.id);
  const retentionDays = PLANS[tier].chatRetentionDays;
  const chats = await db.query.aiChats.findMany({
    where: (ch, { and, eq: eqCol, isNull: isNullCol, gt: gtCol }) =>
      retentionDays > 0
        ? and(eqCol(ch.ownerId, user.id), isNullCol(ch.deletedAt), gtCol(ch.updatedAt, sql`now() - ${`${retentionDays} days`}::interval`))
        : and(eqCol(ch.ownerId, user.id), isNullCol(ch.deletedAt)),
    orderBy: (ch, { desc }) => [desc(ch.updatedAt)],
    limit: 25,
  });
  return c.json({
    data: chats.map((ch) => ({
      id: ch.id,
      title: ch.title ?? 'New chat',
      lastMessageAt: ch.updatedAt,
      messageCount: ch.messageCount,
    })),
    page: { nextCursor: null, hasMore: false },
  });
});

discoveryRoutes.post('/chats', validate(createChatSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { title?: string };

  const [row] = await db
    .insert(s.aiChats)
    .values({ ownerId: user.id, title: body.title ?? null, kind: 'discovery' })
    .returning({ id: s.aiChats.id });
  return c.json({ id: row!.id }, 201);
});

discoveryRoutes.get('/chats/:id/messages', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const chat = await db.query.aiChats.findFirst({
    where: (ch, { and, eq }) => and(eq(ch.id, c.req.param('id')), eq(ch.ownerId, user.id)),
  });
  if (!chat) throw err.notFound('Chat not found');

  const messages = await db.query.aiChatMessages.findMany({
    where: (m, { eq }) => eq(m.chatId, chat.id),
    orderBy: (m, { asc }) => [asc(m.createdAt)],
  });
  // FR-2.4: the proposal card is part of history. Without this join a reloaded
  // chat lost every add/refine action the user could still take.
  const proposals = await db.query.aiProposals.findMany({
    where: (p, { and, eq, isNotNull }) => and(eq(p.chatId, chat.id), isNotNull(p.messageId)),
  });
  const byMessage = new Map(
    proposals.filter((p) => p.messageId).map((p) => [p.messageId as string, p]),
  );

  return c.json(
    pageEnvelope(
      messages
        // A blank assistant row is a placeholder from a stream that never
        // produced text (or one left behind by an older build). It renders as
        // an empty bubble in the transcript, so it is not history.
        .filter((m) => m.role !== 'assistant' || m.content.trim().length > 0)
        .map((m) => {
          const proposal = byMessage.get(m.id);
          return {
            id: m.id,
            role: m.role as 'user' | 'assistant',
            content: m.content,
            sourceCards: (m.citations as unknown) ?? undefined,
            createdAt: m.createdAt,
            ...(proposal ? { proposal: proposalView(proposal, m.citations) } : {}),
          };
        }),
      null,
    ),
  );
});

/** Stable shape for a proposal card, including the FR-11.3 'why' reasons that
 *  were captured when the draft was generated. */
function proposalView(
  p: { id: string; status: string; recipeDraft: unknown; acceptedRecipeId: string | null },
  citations: unknown,
) {
  const draft = (p.recipeDraft ?? {}) as {
    title?: string;
    summary?: string;
    why?: string[];
    description?: string;
    servings?: number;
    ingredients?: Array<{ name: string; quantity?: number | null; unit?: string | null }>;
    steps?: Array<{ position?: number; text: string }>;
  };
  const reasons = Array.isArray(draft.why) ? draft.why.filter((r): r is string => typeof r === 'string') : [];
  const cites = Array.isArray(citations) ? citations : [];
  return {
    id: p.id,
    status: p.status,
    // The FULL draft rides along: a client that wants to file the recipe, or
    // hand its ingredients to an editor form, must not have to re-ask the
    // model for a structure it already produced.
    recipe: {
      title: draft.title ?? 'Recipe',
      summary: draft.summary,
      description: draft.description,
      servings: draft.servings,
      ingredients: draft.ingredients ?? [],
      steps: draft.steps ?? [],
    },
    citations: cites,
    aiCreated: cites.length === 0,
    personalized: reasons.length > 0,
    reasons,
    acceptedRecipeId: p.acceptedRecipeId,
  };
}

discoveryRoutes.post('/chats/:id/messages', validate(sendMessageSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const chat = await db.query.aiChats.findFirst({
    where: (ch, { and, eq }) => and(eq(ch.id, c.req.param('id')), eq(ch.ownerId, user.id)),
  });
  if (!chat) throw err.notFound('Chat not found');

  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'chatMsgsCount', PLANS[tier].discoveryMsgsPerDay, 'daily', 'pro');

  const body = c.get('validated') as { content: string; contextRecipeId?: string };

  // FR-2.1 off-topic gate (two stages, zero tool spend on refusal):
  // 1) free keyword gate for the obvious cases;
  // 2) one cheap no-tool model classification for everything ambiguous.
  // Either way the refusal consumes ≤1 LLM turn and zero tool calls.
  const sendRefusal = async () => {
    const [offTopicUser] = await db
      .insert(s.aiChatMessages)
      .values({ chatId: chat.id, role: 'user', content: body.content })
      .returning({ id: s.aiChatMessages.id });
    const [refusalMsg] = await db
      .insert(s.aiChatMessages)
      .values({ chatId: chat.id, role: 'assistant', content: OFF_TOPIC_REFUSAL, model: DISCOVERY_MODEL })
      .returning({ id: s.aiChatMessages.id });
    await db.update(s.aiChats).set({ messageCount: chat.messageCount + 2, updatedAt: new Date() }).where(eq(s.aiChats.id, chat.id));
    return c.json({
      refused: true as const,
      messageId: refusalMsg!.id,
      userMessageId: offTopicUser!.id,
      reply: OFF_TOPIC_REFUSAL,
    });
  };

  if (isLikelyOffTopic(body.content)) return sendRefusal();
  const apiKeyForScope = c.env.GEMINI_API_KEY;
  if (apiKeyForScope && (await classifyFoodScope(apiKeyForScope, body.content)) === 'offtopic') {
    return sendRefusal();
  }

  await db
    .insert(s.aiChatMessages)
    .values({ chatId: chat.id, role: 'user', content: body.content, toolCalls: body.contextRecipeId ? JSON.parse(JSON.stringify({ contextRecipeId: body.contextRecipeId })) : null } as never);

  await db.update(s.aiChats).set({ messageCount: chat.messageCount + 1, updatedAt: new Date() }).where(eq(s.aiChats.id, chat.id));

  // Context window: last 12 turns keeps latency + cost bounded while covering
  // variants ("make it vegan") that FR-2.3 expects.
  const history = await db.query.aiChatMessages.findMany({
    where: (m, { eq }) => eq(m.chatId, chat.id),
    orderBy: (m, { desc }) => [desc(m.createdAt)],
    limit: 12,
  });
  const turns = history
    .reverse()
    .filter((m) => m.content.trim().length > 0)
    .map((m) => ({ role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), content: m.content }));

  const [assistantMsg] = await db
    .insert(s.aiChatMessages)
    .values({ chatId: chat.id, role: 'assistant', content: '', model: DISCOVERY_MODEL })
    .returning({ id: s.aiChatMessages.id });

  // Auto-title from the first exchange (chat list reads this). waitUntil keeps
  // the write alive after the SSE response returns on Workers.
  if (!chat.title && body.content.trim()) {
    const writeTitle = db
      .update(s.aiChats)
      .set({ title: body.content.slice(0, 60) })
      .where(eq(s.aiChats.id, chat.id));
    // `executionCtx` only exists under the Workers runtime; in the local stack
    // (plain Node) reading it throws, and that throw cancelled the whole turn —
    // the chat 500'd before a single token was generated. The title write is
    // cosmetic either way, so fall back to a detached write.
    try {
      c.executionCtx.waitUntil(writeTitle);
    } catch {
      void Promise.resolve(writeTitle).catch(() => undefined);
    }
  }

  const apiKey = c.env.GEMINI_API_KEY;
  const RECIPE_INTENT = /\b(recipe|cook|make|dish|meal|dinner|lunch|breakfast|prepare)\b/i;

  // FR-2.5 personalization + FR-11.3 memory-in-context — consent-gated by
  // user_settings.memoryToggles (docs/10 §7.2). Built before streaming starts.
  const discoveryContext = await buildDiscoveryContext(db, apiKey, user.id, body.content);
  let systemSuffix = discoveryContext.text;
  const whySuggested = [...discoveryContext.reasons];

  // FR-2.6: the context recipe (find-similar entry, or an explicit per-message
  // id) is injected into the model prompt — previously stored but never read.
  const ctxId = body.contextRecipeId;
  if (ctxId) {
    const ctx = await db.query.recipes.findFirst({
      where: (r, { eq }) => eq(r.id, ctxId),
      columns: { id: true, title: true, cuisine: true, ownerId: true, workspaceId: true },
    });
    if (ctx && (ctx.ownerId === user.id || ctx.workspaceId)) {
      const lines = await db.query.recipeIngredients.findMany({
        where: (i, { eq }) => eq(i.recipeId, ctx.id),
        columns: { name: true, quantity: true, unit: true },
        limit: 30,
      });
      systemSuffix += `\nContext recipe ("Find similar" source): ${ctx.title ?? 'untitled'}${ctx.cuisine ? ` (${ctx.cuisine})` : ''}. Ingredients: ${lines.map((l) => `${l.quantity ?? ''} ${l.unit ?? ''} ${l.name ?? ''}`.trim()).join('; ').slice(0, 800) || 'n/a'}. Suggest similar dishes the user can cook at home.`;
      whySuggested.push(`Similar to "${ctx.title ?? 'your recipe'}"`);
    }
  }

  c.header('Content-Type', 'text/event-stream');
  c.header('Cache-Control', 'no-cache');
  // A buffering proxy in front of the worker would hold every token until the
  // stream closed, which reads as "the AI never answered".
  c.header('X-Accel-Buffering', 'no');

  // Writes issued from inside the stream body happen AFTER the request
  // transaction that carries the RLS identity has committed: Hono's `next()`
  // resolves as soon as the handler returns the Response object, and a stream
  // only produces its body afterwards. Under FORCE RLS those writes matched
  // zero rows — silently — so neither the assistant turn nor its proposal was
  // ever stored, while the request still answered 200. Every stream write
  // therefore opens its own user-scoped transaction.
  const writeAsUser = <T,>(work: (tx: DbClient) => Promise<T>): Promise<T | null> =>
    withDbForUser(c.env, user.id, work);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      const push = (payload: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(payload)}\n\n`));
      let full = '';
      let sourceCards: Array<{ title: string; site: string; url: string }> = [];

      if (!apiKey) {
        // An unconfigured deployment is a deployment error, not an answer.
        // Reporting it on the error channel means the client shows its retry
        // banner instead of filing "set GEMINI_API_KEY" in the transcript as if
        // Choply had said it — and no assistant row is written for the turn.
        push({
          type: 'error',
          message: 'AI discovery is not configured on this deployment yet — set GEMINI_API_KEY to enable it.',
        });
      } else {
        try {
          for await (const evt of streamChat({ apiKey, contents: turns, systemPromptSuffix: systemSuffix || undefined })) {
            if (evt.type === 'text') {
              full += evt.delta;
              push({ type: 'token', delta: evt.delta });
            } else {
              sourceCards = evt.sources;
              push({ type: 'sources', sourceCards });
            }
          }
          if (!full.trim()) {
            full = "I couldn't find anything useful for that — try naming a dish or ingredient.";
            push({ type: 'token', delta: full });
          }
        } catch (e) {
          // A provider failure is reported as its own event, never as model
          // prose: writing "the AI hiccuped" into the assistant bubble made a
          // broken deployment look like Choply's answer, and the client had no
          // way to offer a retry. Whatever text did stream stays in `full`.
          const message = e instanceof GeminiProviderError
            ? e.message
            : 'Choply could not answer that just now. Please try again.';
          console.error('[discovery] chat stream failed', {
            message,
            status: e instanceof GeminiProviderError ? e.status : undefined,
            model: e instanceof GeminiProviderError ? e.model : undefined,
            detail: e instanceof GeminiProviderError ? e.detail : e instanceof Error ? e.message : undefined,
          });
          push({ type: 'error', message });
        }
      }

      // FR-2.3 Proposal flow: materialise a structured draft when the ask is
      // recipe-shaped. Failures here must not kill the streamed answer, and a
      // turn that produced no text at all has nothing to propose.
      let proposalId: string | undefined;
      // An EXTRACT_RECIPE: message is a faithful transcription request
      // (the recipe editor pastes a recipe in), not a creative one.
      const EXTRACT_PREFIX = 'EXTRACT_RECIPE:';
      const isExtraction = body.content.startsWith(EXTRACT_PREFIX);
      if (apiKey && full.trim() && (isExtraction || RECIPE_INTENT.test(body.content))) {
        try {
          const pastedText = body.content.slice(EXTRACT_PREFIX.length);
          const draft = isExtraction
            ? await extractRecipeFromText(apiKey, pastedText)
            : await generateRecipeProposal(apiKey, body.content);
          // NF18 — self-critique pass. A transcription is checked back against
          // the text it came from before the card is shown, so a hallucinated
          // "2 tsp" is marked as inferred instead of passing as the cook's own
          // words. Only extractions are checked: a creative proposal is meant
          // to invent, and flagging every line there would be noise.
          const verification = isExtraction
            ? verifyIngredientList(
                (draft.ingredients ?? []).map((i) => ({ name: i.name, quantity: i.quantity ?? null, unit: i.unit ?? null })),
                pastedText,
              )
            : null;
          // A creative proposal needs steps to be cookable; an extraction
          // only needs the ingredients the cook pasted — a pasted list of
          // ingredients is a legitimate thing to file. An extraction without
          // a title is still usable (the client shows a fallback title), so
          // requiring one here silently threw away good extractions.
          const usable = (isExtraction || draft.title)
            && (isExtraction
              ? Array.isArray(draft.ingredients) && draft.ingredients.length > 0
              : Array.isArray(draft.steps) && draft.steps.length > 0);
          if (usable) {
            proposalId = (await writeAsUser(async (tx) => {
              const [row] = await tx
                .insert(s.aiProposals)
                .values({ chatId: chat.id, messageId: assistantMsg!.id, status: 'proposed', recipeDraft: { ...draft, why: whySuggested, ...(verification ? { verification } : {}) } as never })
                .returning({ id: s.aiProposals.id });
              return row?.id;
            })) ?? undefined;
          }
          if (proposalId) {
            // PRD §11 funnel tile (docs/12 §8 "Paywall funnel" + "AI retention"):
            // a proposal reached the client.
            trackEvent(c.env, user.id, ANALYTICS_EVENTS.proposalShown, { chatId: chat.id });
            push({
              type: 'proposal',
              proposal: {
                id: proposalId,
                // The structured draft travels with the card, so the client can
                // act on it (add to the library, fill an ingredient form,
                // start a session) without another model round-trip.
                recipe: {
                  title: draft.title || (isExtraction ? 'Pasted recipe' : undefined),
                  summary: draft.summary,
                  servings: draft.servings,
                  ingredients: draft.ingredients ?? [],
                  steps: draft.steps ?? [],
                  ...(verification ? { verification } : {}),
                },
                citations: sourceCards,
                // FR-2.2: uncited generations are honestly labeled AI-created.
                aiCreated: sourceCards.length === 0,
                // FR-2.5/11.3: user-visible "why I suggested this" signal.
                personalized: whySuggested.length > 0,
                reasons: whySuggested,
              },
            });
          }
        } catch (e) {
          console.error('[discovery] proposal generation failed', e);
        }
      }

      // Persist the final turn BEFORE the stream closes.
      //
      // It used to run after `controller.close()`, which is a best-effort write
      // at best: on Workers the isolate may be torn down the moment the
      // response ends, and in the local stack the statement executed with no
      // request session, so RLS matched zero rows and the assistant reply was
      // silently missing from history. `done` is now only sent once the
      // transcript is durable — the client may drop its buffer on it.
      // A turn that produced no text (provider failure) leaves no assistant
      // row at all, so reopening the chat never shows an empty bubble.
      try {
        if (full.trim()) {
          await writeAsUser(async (tx) => {
            await tx
              .update(s.aiChatMessages)
              .set({ content: full, citations: sourceCards.length ? sourceCards : null })
              .where(eq(s.aiChatMessages.id, assistantMsg!.id));
          });
        } else {
          await writeAsUser(async (tx) => {
            await tx.delete(s.aiChatMessages).where(eq(s.aiChatMessages.id, assistantMsg!.id));
          });
        }
      } catch (e) {
        // A failed history write must not cost the cook the answer already on
        // screen, so this is logged rather than thrown into the stream.
        console.error('[discovery] persisting the assistant turn failed', e);
      }

      push({ type: 'done', messageId: assistantMsg!.id, ...(proposalId ? { proposalId } : {}) });
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: c.res.headers });
});

discoveryRoutes.post('/proposals/:id/accept', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const proposal = await db.query.aiProposals.findFirst({
    where: (p, { eq }) => eq(p.id, c.req.param('id')),
  });
  if (!proposal) throw err.notFound('Proposal not found');
  // Proposals resolve only inside their owner's chat.
  const owned = await db.query.aiChats.findFirst({
    where: (ch, { and, eq }) => and(eq(ch.id, proposal.chatId), eq(ch.ownerId, user.id)),
    columns: { id: true },
  });
  if (!owned) throw err.notFound('Proposal not found');

  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'importsCount', PLANS[tier].socialImportsPerMonth, 'monthly', 'pro');

  const draft = proposal.recipeDraft as { title: string; servings?: number } & Record<string, unknown>;
  const [recipe] = await db
    .insert(s.recipes)
    .values({
      ownerId: user.id,
      createdBy: user.id,
      sourceType: 'ai_discovery',
      title: draft.title ?? 'Untitled',
      body: proposal.recipeDraft as never,
      servings: draft.servings ? String(draft.servings) : null,
    })
    .returning({ id: s.recipes.id });

  await db
    .update(s.aiProposals)
    .set({ status: 'accepted', acceptedRecipeId: recipe!.id, resolvedAt: new Date() })
    .where(eq(s.aiProposals.id, proposal.id));

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.proposalAdded, { chat_id: proposal.chatId });
  return c.json({ recipeId: recipe!.id }, 201);
});

discoveryRoutes.post('/proposals/:id/decline', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const proposal = await db.query.aiProposals.findFirst({ where: (p, { eq }) => eq(p.id, c.req.param('id')) });
  if (!proposal) throw err.notFound('Proposal not found');
  const ownedDecline = await db.query.aiChats.findFirst({
    where: (ch, { and, eq }) => and(eq(ch.id, proposal.chatId), eq(ch.ownerId, user.id)),
    columns: { id: true },
  });
  if (!ownedDecline) throw err.notFound('Proposal not found');
  await db.update(s.aiProposals).set({ status: 'discarded', resolvedAt: new Date() }).where(eq(s.aiProposals.id, proposal.id));
  return c.body(null, 204);
});

/** POST /recipes/:id/find-similar — FR-2.6 third entry point: mints a
 *  discovery chat AND posts the grounded seed ask as the first user message,
 *  so the user lands in the chat with the ask already sent (no retyping).
 *  The recipe id rides in the message toolCalls for model context. */
discoveryRoutes.post('/recipes/:id/find-similar', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const recipe = await db.query.recipes.findFirst({
    where: (r, { eq }) => eq(r.id, c.req.param('id')),
    columns: { id: true, title: true, cuisine: true, dietTags: true, ownerId: true, workspaceId: true },
  });
  if (!recipe) throw err.notFound('Recipe not found');
  if (recipe.ownerId !== user.id && !recipe.workspaceId) throw err.notFound('Recipe not found');

  const [chat] = await db
    .insert(s.aiChats)
    .values({
      ownerId: user.id,
      title: `Similar to ${recipe.title ?? 'a recipe'}`.slice(0, 60),
      kind: 'discovery',
    })
    .returning({ id: s.aiChats.id });

  const ask = `Find recipes similar to "${recipe.title ?? 'this dish'}"${recipe.cuisine ? ` (${recipe.cuisine} cuisine)` : ''}${recipe.dietTags?.length ? `, ${recipe.dietTags.join('/')}` : ''} — same style, achievable at home.`;
  const [seed] = await db
    .insert(s.aiChatMessages)
    .values({ chatId: chat!.id, role: 'user', content: ask, toolCalls: { contextRecipeId: recipe.id } as never })
    .returning({ id: s.aiChatMessages.id });
  await db.update(s.aiChats).set({ messageCount: 1 }).where(eq(s.aiChats.id, chat!.id));
  return c.json({ chatId: chat!.id, seedAsk: ask, seedMessageId: seed!.id, contextRecipeId: recipe.id }, 201);
});
discoveryRoutes.post('/proposals/:id/variants', validate(variantSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const parent = await db.query.aiProposals.findFirst({ where: (p, { eq }) => eq(p.id, c.req.param('id')) });
  if (!parent) throw err.notFound('Proposal not found');
  const ownedChat = await db.query.aiChats.findFirst({
    where: (ch, { and, eq }) => and(eq(ch.id, parent.chatId), eq(ch.ownerId, user.id)),
    columns: { id: true },
  });
  if (!ownedChat) throw err.notFound('Proposal not found');

  const body = c.get('validated') as { instruction: string };
  const apiKey = c.env.GEMINI_API_KEY;
  if (!apiKey) throw err.provider('Variant generation needs GEMINI_API_KEY');

  // One constrained pass: rewrite the parent draft under the variant ask.
  const { generateVariantDraft } = await import('../lib/gemini');
  const draft = await generateVariantDraft(apiKey, body.instruction, parent.recipeDraft as { title?: string } & Record<string, unknown>).catch((e) => {
    console.warn('[discovery] variant failed:', e instanceof Error ? e.message : e);
    return null;
  });
  if (!draft?.title) throw err.provider('Variant generation failed — try again');

  const [row] = await db
    .insert(s.aiProposals)
    .values({
      chatId: parent.chatId,
      messageId: parent.messageId,
      recipeDraft: draft as never,
      status: 'proposed',
      parentProposalId: parent.id,
    })
    .returning({ id: s.aiProposals.id });

  return c.json({ proposalId: row!.id, parentId: parent.id }, 201);
});

/** GET /proposals?status=discarded — the Proposals inbox (FR-2.4 recovery):
 *  discarded-but-recoverable cards across all of the caller's threads. */
discoveryRoutes.get('/proposals', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const status = c.req.query('status') ?? 'discarded';
  if (!['proposed', 'discarded', 'accepted'].includes(status)) {
    throw err.validation(`Unknown status '${status}'`, { status: ['proposed|discarded|accepted'] });
  }

  const chats = await db.query.aiChats.findMany({ where: (ch, { eq }) => eq(ch.ownerId, user.id), columns: { id: true, title: true } });
  const chatById = new Map(chats.map((ch) => [ch.id, ch]));
  const rows = await db.query.aiProposals.findMany({
    where: (p, { and, eq }) => and(eq(p.status, status)),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 50,
  });
  return c.json({
    data: rows
      .filter((r) => chatById.has(r.chatId))
      .map((r) => ({
        id: r.id,
        chatId: r.chatId,
        chatTitle: chatById.get(r.chatId)?.title ?? null,
        title: (r.recipeDraft as { title?: string }).title ?? 'Untitled',
        status: r.status,
        hasParent: r.parentProposalId != null,
        createdAt: r.createdAt,
      })),
  });
});

// ── FR-2.5 / FR-11.3: consent-gated personalization + memory context ──

async function buildDiscoveryContext(db: DbClient, apiKey: string | undefined, userId: string, query: string): Promise<{ text: string; reasons: string[] }> {
  const settings = await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, userId) });
  const toggles = (settings?.memoryToggles ?? {}) as { pantryContext?: boolean; memoryPersonalization?: boolean };
  const parts: string[] = [];
  const reasons: string[] = [];

  // Dietary/skill personalization — the pantry-context toggle gates it.
  if (apiKey && toggles.pantryContext !== false && settings?.dietaryPrefs) {
    const prefs = settings.dietaryPrefs as { diets?: string[]; allergies?: string[]; dislikes?: string[]; skillLevel?: string } | null;
    const bits = [
      ...(prefs?.diets?.length ? [`diets: ${prefs.diets.join(', ')}`] : []),
      ...(prefs?.allergies?.length ? [`ALLERGIES (hard avoid): ${prefs.allergies.join(', ')}`] : []),
      ...(prefs?.dislikes?.length ? [`dislikes: ${prefs.dislikes.join(', ')}`] : []),
    ];
    if (bits.length || settings.skillLevel !== 'beginner') {
      parts.push(`User profile (${[...bits, `skill: ${settings.skillLevel}`].join('; ')}). Personalize suggestions and show a brief "why I suggested this" note when relevant.`);
      if (prefs?.diets?.length) reasons.push(`Matches your ${prefs.diets.join('/')} diet`);
      if (prefs?.allergies?.length) reasons.push(`Avoids your allergies (${prefs.allergies.join(', ')})`);
      if (settings.skillLevel && settings.skillLevel !== 'beginner') reasons.push(`Suited to your ${settings.skillLevel} skill level`);
    }
  }

  // Long-term memory recall — top recent cook summaries as soft context.
  if (apiKey && toggles.memoryPersonalization !== false) {
    const memories = await db.query.memories.findMany({
      where: (m, { eq }) => eq(m.ownerId, userId),
      orderBy: (m, { desc }) => [desc(m.occurredAt)],
      limit: 5,
    });
    if (memories.length > 0) {
      parts.push(`Recent cooking memory:\n${memories.map((m) => `- ${m.content.slice(0, 140)}`).join('\n')}`);
      reasons.push(`Based on ${memories.length} recent cook${memories.length === 1 ? '' : 's'}`);
    }
  }

  // FR-2.5 pantry_lookup: with consent, the discovery ranker sees what the
  // user actually has (names only, bounded) so proposals prefer in-stock
  // ingredients and call out missing ones explicitly.
  if (toggles.pantryContext !== false) {
    try {
      const stock = await db.query.pantryItems.findMany({
        where: (p, { and, eq, isNull, ne }) =>
          and(eq(p.ownerId, userId), isNull(p.deletedAt), ne(p.status, 'expired'), ne(p.status, 'run_out')),
        orderBy: (p, { desc }) => [desc(p.updatedAt)],
        limit: 30,
        columns: { customName: true, quantity: true, unit: true, status: true },
      });
      if (stock.length > 0) {
        const names = stock.map((s) => `${s.customName ?? 'item'}${s.status === 'expiring_soon' ? ' (use soon)' : ''}`);
        parts.push(`Pantry on hand (${stock.length} items): ${names.slice(0, 20).join(', ')}. Prefer these; flag anything missing.`);
        reasons.push(`Uses ingredients already in your pantry (${stock.length} items)`);
      }
    } catch {
      /* pantry context is optional enrichment */
    }
  }

  // FR-2.2 youtube_transcript tool: a shared YouTube URL enriches the ask
  // with its spoken transcript (best-effort; public timedtext captions).
  const ytUrl = query.match(/https?:\/\/(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/i);
  if (ytUrl && apiKey) {
    try {
      const transcript = await fetchYoutubeTranscript(ytUrl[3]!);
      if (transcript) parts.push(`YouTube transcript for the shared video:\n${transcript.slice(0, 4000)}`);
    } catch {
      /* transcript is optional enrichment */
    }
  }

  // FR-2.2 fetch_page tool: any other shared URL is read (capped) and fed to
  // the model so blog recipes arrive with real content, not just the link.
  const otherUrl = query.match(/https?:\/\/[^\s)]+/i);
  if (otherUrl && apiKey && !/youtube\.com|youtu\.be/i.test(otherUrl[0])) {
    try {
      // recipe_site_parse for known recipe hosts (structured JSON-LD first),
      // falling back to the generic page reader.
      const page = await parseRecipeSite(otherUrl[0]).then((r) => r ?? fetchPageTool(otherUrl[0]!));
      if (page) parts.push(`Content of ${otherUrl[0]}:\n${page.slice(0, 6000)}`);
    } catch {
      /* page read is optional enrichment */
    }
  }

  // FR-2.2 social_fetch tool: Instagram/X/Pinterest/Reddit post URLs ride the
  // oEmbed/og-metadata path so social recipes arrive with caption + author.
  const socialUrl = query.match(/https?:\/\/[^\s)]*(instagram\.com|pinterest\.[a-z.]+|reddit\.com|(x|twitter)\.com)\/[^\s)]+/i);
  if (socialUrl && apiKey) {
    try {
      const social = await socialFetchTool(socialUrl[0]);
      if (social) parts.push(`Social post content (${hostOf(socialUrl[0])}):\n${social.slice(0, 4000)}`);
    } catch {
      /* social fetch is optional enrichment */
    }
  }

  // FR-2.2 web_search — env-driven provider (SERP_API_KEY, BRAVE_API_KEY, or
  // DDG HTML fallback). Lightweight result lines for grounding.
  if (apiKey && !ytUrl && !otherUrl && !socialUrl) {
    try {
      const hits = await webSearchTool(query, 5);
      if (hits.length > 0) parts.push(`Web search results:\n${hits.map((h, i) => `${i + 1}. ${h.title}\n${h.snippet}\n${h.url}`).join('\n')}`);
    } catch {
      /* search is optional */
    }
  }
  return { text: parts.join('\n\n'), reasons };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** FR-2.2 web_search: env-driven; SERP API → Brave → DDG HTML fallback. */
async function webSearchTool(query: string, maxResults: number): Promise<Array<{ title: string; snippet: string; url: string }>> {
  const limit = Math.max(1, Math.min(10, maxResults));
  if (process.env.SERP_API_KEY) {
    const res = await fetch(`https://serpapi.com/search.json?q=${encodeURIComponent(query)}&num=${limit}&key=${encodeURIComponent(process.env.SERP_API_KEY)}`);
    if (res.ok) {
      const data = (await res.json()) as { organic_results?: Array<{ title: string; snippet: string; link: string }> };
      return (data.organic_results ?? []).slice(0, limit).map((r) => ({ title: r.title, snippet: r.snippet, url: r.link }));
    }
  }
  if (process.env.BRAVE_API_KEY) {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`, {
      headers: { 'X-Subscription-Token': process.env.BRAVE_API_KEY },
    });
    if (res.ok) {
      const data = (await res.json()) as { web?: { results?: Array<{ title: string; description: string; url: string }> } };
      return (data.web?.results ?? []).slice(0, limit).map((r) => ({ title: r.title, snippet: r.description, url: r.url }));
    }
  }
  // DuckDuckGo HTML lite (no key) — guard-profiled fetch.
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Choply/1.0' },
    });
    if (!res.ok) return [];
    const html = (await res.text()).slice(0, 200_000);
    const links = [...html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, limit);
    const snippets = [...html.matchAll(/<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)].slice(0, limit);
    return links.map((l, i) => ({
      title: l[2]?.replace(/<[^>]+>/g, '').trim() ?? '',
      snippet: (snippets[i]?.[1] ?? '').replace(/<[^>]+>/g, '').trim(),
      url: l[1] ?? '',
    }));
  } catch {
    return [];
  }
}

/** FR-2.2 recipe_site_parse: structured JSON-LD (schema.org/Recipe) extraction
 *  from known recipe hosts, with the same Workers guard profile as fetchPage.
 *  Returns null when the page isn't structured — caller falls back to HTML. */
async function parseRecipeSite(rawUrl: string): Promise<string | null> {
  const html = await fetchRawHtml(rawUrl);
  if (!html) return null;
  const ldMatches = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldMatches.slice(0, 5)) {
    try {
      const parsed = JSON.parse(m[1]!.trim()) as Record<string, unknown> | Array<Record<string, unknown>>;
      const nodes = Array.isArray(parsed) ? parsed : [parsed, ...((parsed['@graph'] as Array<Record<string, unknown>>) ?? [])];
      const recipeNode = nodes.find((n) => String(n?.['@type'] ?? '').toLowerCase().includes('recipe'));
      if (recipeNode) {
        return JSON.stringify({
          name: recipeNode.name,
          description: recipeNode.description,
          recipeYield: recipeNode.recipeYield,
          totalTime: recipeNode.totalTime,
          recipeIngredient: recipeNode.recipeIngredient,
          recipeInstructions: recipeNode.recipeInstructions,
        }).slice(0, 8000);
      }
    } catch {
      continue; // malformed JSON-LD block — try the next one
    }
  }
  return null;
}

/** FR-2.2 social_fetch: public oEmbed/og-metadata for IG/Pinterest/Reddit/X
 *  post URLs. Caption text + author is what matters for recipe extraction. */
async function socialFetchTool(rawUrl: string): Promise<string | null> {
  const og = await fetchOgMetadata(rawUrl);
  if (!og) return null;
  const bits = [
    og['og:title'] ? `title: ${og['og:title']}` : null,
    og['og:description'] ? `description: ${og['og:description']}` : null,
    og.author ? `author: ${og.author}` : null,
    og['article:published_time'] ? `posted: ${og['article:published_time']}` : null,
  ].filter(Boolean);
  return bits.length > 0 ? bits.join('\n') : null;
}

async function fetchPublicResponse(
  rawUrl: string,
  contentType: RegExp,
): Promise<Response | null> {
  // SSRF pre-flight (docs/10 §6.4.2): reject cloud metadata, RFC1918, CGNAT,
  // loopback, ULA/link-local, IPv4-mapped IPv6, and internal hostnames BEFORE
  // fetch. Fail-closed — a denied URL returns null (no fetch), never a bypass.
  const u = assertPublicHttpUrl(rawUrl);
  if (!u) return null;
  // Resolve the hostname and reject private/metadata answers: a public name
  // pointing at 169.254.169.254 or 127.0.0.1 passes the literal check above.
  if (!(await assertResolvesPublic(u.hostname))) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    // redirect:'manual' + revalidation of every Location. The default fetch
    // follows up to 20 redirects, so an attacker host could 302 to
    // http://169.254.169.254/ after the initial guard passed.
    let current = u;
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(current.toString(), { signal: controller.signal, redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return null;
        const next = assertPublicHttpUrl(new URL(location, current).toString());
        if (!next) return null;
        current = next;
        continue;
      }
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') ?? '';
      if (!contentType.test(ct)) return null;
      return res;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Read at most `limit` bytes so a huge/chunked body cannot exhaust Worker memory. */
async function readCapped(res: Response, limit = 512_000): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Independent body deadline: clearing the header timer on return left a slow
  // or trickling body able to hold the request open indefinitely.
  const bodyTimer = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 8000);
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const take = value.subarray(0, limit - size);
        chunks.push(take);
        size += take.byteLength;
      }
    }
  } finally {
    clearTimeout(bodyTimer);
  }
  await reader.cancel().catch(() => undefined);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(out);
}

async function fetchRawHtml(rawUrl: string): Promise<string | null> {
  const res = await fetchPublicResponse(rawUrl, /text\/html/i);
  return res ? readCapped(res) : null;
}

async function fetchOgMetadata(rawUrl: string): Promise<Record<string, string> & { author?: string } | null> {
  const html = await fetchRawHtml(rawUrl);
  if (!html) return null;
  const meta: Record<string, string> & { author?: string } = {};
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](og:[\w:]+|author|article:published_time)["'][^>]+content=["']([^"']*)["']/gi)) {
    meta[m[1]!] = m[2]!;
  }
  return meta;
}

/** FR-2.2 fetch_page — Cloudflare-Workers guard profile: HTTPS-only, private
 *  IP/internal-host denylist (assertPublicHttpUrl), 8s deadline, 512KB cap,
 *  HTML/plain only. (The Workers runtime provides egress isolation; full
 *  DNS-pinning lives in apps/workers.) */
async function fetchPageTool(rawUrl: string): Promise<string | null> {
  const res = await fetchPublicResponse(rawUrl, /text\/html|text\/plain|application\/xhtml/i);
  if (!res) return null;
  try {
    const html = await readCapped(res);
    // Strip tags/scripts → readable text.
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 12_000) || null;
  } catch {
    return null;
  }
}

/** Public caption track fetch for youtube_transcript (FR-2.2 tool).
 *  Workers-runtime guard: https-only, YouTube CDN hosts, size+time caps. */
async function fetchYoutubeTranscript(videoId: string, langs: string[] = ['en', 'hi', 'es', 'pt']): Promise<string | null> {
  // FR-2.2: try the caller's languages in order (caption-list discovery needs
  // a YouTube API key, so fall back through public timedtext tracks instead
  // of failing silently on non-English videos).
  for (const lang of langs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        `https://video.google.com/timedtext?v=${encodeURIComponent(videoId)}&lang=${lang}&fmt=vtt`,
        { signal: controller.signal },
      );
      if (!res.ok) continue;
      const text = await readCapped(res, 100_000);
      if (!text.trim() || (text.includes('<?xml') && !text.includes('<text'))) continue;
      const clean = text
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 12_000);
      if (clean) return clean;
    } catch {
      /* try next language */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}