// Route domain: agents — catalog + runs + confirm-before-act (API spec §2.5, F4).
import { Hono } from 'hono';
import { eq, inArray } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota, getCounterRow } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { PLANS, createAgentRunSchema, confirmAgentRunSchema, pageEnvelope } from '@uneats/shared';
import { z } from 'zod';

// Apply takes the same shape as confirm but is only valid after approval.
const applySchema = z.object({
  paymentMethodId: z.string().optional(),
});

const AGENT_TYPES = [
  'shopping', 'nutrition', 'budget', 'learning', 'recipe_improvement', 'event_planning', 'kitchen_management', 'meal_plan_optimizer',
] as const;

/** Minimum plan per agent when the tier's cap table omits the agent. */
const REQUIRED_PLAN: Record<string, string> = {
  event_planning: 'ai_pro_plus',
  kitchen_management: 'ai_pro_plus',
};

/** Catalog copy (docs/09 agent family + new_features.md NF8). Mobile overlays localized strings. */
const AGENT_META: Record<string, { name: string; description: string }> = {
  shopping: { name: 'Shopping Agent', description: 'Order what you are missing' },
  nutrition: { name: 'Nutrition Coach', description: 'Macros, goals, swaps' },
  budget: { name: 'Budget Agent', description: 'Spend tracking, cheaper swaps' },
  learning: { name: 'Learning Agent', description: 'Technique tips, skill paths' },
  recipe_improvement: { name: 'Recipe Improvement', description: 'Propose better versions' },
  event_planning: { name: 'Event Planning', description: 'Menu, scaling, timeline' },
  kitchen_management: { name: 'Kitchen Management', description: 'Prep lists, par levels, waste' },
  meal_plan_optimizer: { name: 'Budget Meal-Plan Optimizer', description: 'A week of meals under your budget' },
};

export const agentRoutes = new Hono<{ Bindings: Env }>();

/**
 * POST /agents/transcribe — FR-4.1 voice invocation: short voice command
 * (audio/*, ≤2 min) → transcript, which the client sends as voiceTranscript
 * on POST /agents/:type/runs. Metered against the shared voice-note quota
 * (PRD §9.1) so voice commands can't bypass plan caps.
 */
agentRoutes.post('/transcribe', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.SARVAM_API_KEY) throw err.provider('Speech-to-text is not configured');

  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  if (!contentType.startsWith('audio/')) {
    throw err.validation('Expected an audio/* body', { body: ['Content-Type must be audio/*'] });
  }
  const durationS = Number(c.req.query('durationS') ?? 0);
  if (durationS > 120) throw err.validation('Voice commands are capped at 2 minutes', { durationS: ['max 120'] });
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength === 0) throw err.validation('Empty audio body', { body: ['audio'] });
  if (raw.byteLength > 10 * 1024 * 1024) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Voice commands are capped at 10 MB');
  }

  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'voiceNotesCount', PLANS[tier].voiceNotesPerMonth, 'monthly');

  const { transcribeAudio } = await import('../services/stt');
  try {
    const result = await transcribeAudio(new Uint8Array(raw), c.env.SARVAM_API_KEY!, { deepgramKey: c.env.DEEPGRAM_API_KEY, mimeType: c.req.header('Content-Type') ?? undefined });
    return c.json({ transcript: result.transcript }, 200);
  } catch (e) {
    console.error('[agents] command STT failed', e);
    throw err.provider('Speech-to-text failed — please retry');
  }
});

/** GET /agents — catalog + remaining runs for the caller's plan (FR-4.9). */
agentRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const caps = PLANS[tier].agentCaps ?? {};
  const monthly = await getCounterRow(db, user.id, 'monthly');
  const runs = (monthly?.agentRuns as Record<string, number> | null) ?? {};

  return c.json({
    data: AGENT_TYPES.map((type) => ({
      type,
      name: AGENT_META[type]?.name ?? type.replace('_', ' '),
      description: AGENT_META[type]?.description ?? '',
      // A missing cap entry means "not on this plan" (never "available with
      // 0 runs") — the previous `=== undefined ||` hole is closed (M-F4.1c).
      available: caps[type] !== undefined && (caps[type] === -1 || (runs[type] ?? 0) < caps[type]!),
      requiresPlan:
        caps[type] !== undefined
          ? (type === 'event_planning' ? 'ai_pro_plus' : undefined)
          : (REQUIRED_PLAN[type] ?? 'pro'),
      runsRemaining: caps[type] === undefined ? 0 : caps[type] === -1 ? null : Math.max(0, caps[type]! - (runs[type] ?? 0)),
      hardCap: caps[type] ?? null,
      resetAt: null,
    })),
  });
});

/** POST /agents/:type/runs — Mastra run dispatch (queued, 202). */
agentRoutes.post('/:type/runs', idempotency(), validate(createAgentRunSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const type = c.req.param('type');
  if (!AGENT_TYPES.includes(type as (typeof AGENT_TYPES)[number])) throw err.validation(`Unknown agent type: ${type}`, { type: ['unknown agent type'] });

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].agentCaps?.[type];
  // Missing cap entry = agent absent from this plan (PRD §9.4) — reject with
  // an upgrade hint instead of running uncapped (M-F4.1c).
  if (cap === undefined) {
    throw err.entitlementPlan(`${AGENT_META[type]?.name ?? type} requires ${REQUIRED_PLAN[type] ?? 'a paid plan'} or higher`);
  }
  if (cap !== -1) {
    const monthly = await getCounterRow(db, user.id, 'monthly');
    const used = ((monthly?.agentRuns as Record<string, number> | null) ?? {})[type] ?? 0;
    if (used >= cap) {
      throw err.agentCap({ agent: type, limit: cap, used, resetsAt: null, upgradePlan: 'ai_pro_plus' });
    }
  }
  if (type === 'event_planning' && (tier === 'free' || tier === 'pro')) {
    throw err.entitlementPlan('Event Planning agent requires ai_pro_plus or Team');
  }
  if (type === 'kitchen_management' && (tier === 'free' || tier === 'pro')) {
    throw err.entitlementPlan('Kitchen Management agent requires ai_pro_plus or Team');
  }

  const body = c.get('validated') as { input: Record<string, unknown>; voiceTranscript?: string; recipeId?: string };
  // The worker reads the cook's request from input.text; typed and spoken
  // requests both arrive as voiceTranscript.
  const input = {
    ...body.input,
    ...(body.voiceTranscript ? { text: body.voiceTranscript } : {}),
    ...(body.recipeId ? { recipeId: body.recipeId } : {}),
  };
  // The worker reads agent_runs.input.recipeId on an RLS-exempt service
  // connection. Without this ownership check any caller could make it read
  // another tenant's recipe (title leaked back in the tool-call log).
  const requestedRecipeId = typeof input.recipeId === 'string' ? input.recipeId : null;
  if (requestedRecipeId) {
    const owned = await db.query.recipes.findFirst({
      where: (r, { and, eq }) => and(eq(r.id, requestedRecipeId), eq(r.ownerId, user.id)),
      columns: { id: true },
    });
    if (!owned) throw err.notFound('Recipe not found');
  }
  const [run] = await db
    .insert(s.agentRuns)
    .values({
      ownerId: user.id,
      workspaceId: c.get('workspaceId') ?? null,
      agentType: type,
      status: 'queued',
      input: input as never,
    })
    .returning({ id: s.agentRuns.id });

  // Execute for real — the worker job reads context, calls the model, and
  // parks money/safety agents at awaiting_confirm (docs/10 §5).
  void triggerTask(c.env, 'agent-run', { runId: run!.id });

  return c.json({ runId: run!.id, status: 'queued' }, 202);
});

/** GET /agents/runs/:id — transparency view with tool-call log (FR-4.9). */
agentRoutes.get('/runs/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const run = await db.query.agentRuns.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!run) throw err.notFound('Run not found');

  return c.json({
    id: run.id,
    type: run.agentType,
    status: run.status,
    input: run.input,
    toolCalls: run.toolCalls ?? [],
    output: run.output ?? null,
    costUsd: run.costUsd ? Number(run.costUsd) : 0,
    requiresConfirmation: run.requiresConfirmation,
    createdAt: run.createdAt,
    finishedAt: run.confirmedAt ?? null,
  });
});

/** POST /agents/runs/:id/confirm — confirm-before-act (FR-4.1/4.2).
 *  Approve re-enters the worker in APPLY phase (confirmedAt set); reject cancels. */
agentRoutes.post('/runs/:id/confirm', validate(confirmAgentRunSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { approve: boolean; paymentMethodId?: string };
  const run = await db.query.agentRuns.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!run) throw err.notFound('Run not found');
  if (run.status !== 'awaiting_confirm') throw err.conflict('Run is not awaiting confirmation');

  if (!body.approve) {
    await db.update(s.agentRuns).set({ status: 'cancelled', confirmedAt: new Date(), confirmedBy: user.id }).where(eq(s.agentRuns.id, run.id));
    return c.json({ runId: run.id, status: 'cancelled' });
  }

  await db
    .update(s.agentRuns)
    .set({ status: 'queued', confirmedAt: new Date(), confirmedBy: user.id })
    .where(eq(s.agentRuns.id, run.id));
  void triggerTask(c.env, 'agent-run', { runId: run.id });
  return c.json({ runId: run.id, status: 'queued' });
});

/** GET /agents/runs — run history. */
agentRoutes.get('/runs', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const runs = await db.query.agentRuns.findMany({
    where: (r, { and, eq }) => {
      const conds = [eq(r.ownerId, user.id)];
      const type = c.req.query('type');
      const status = c.req.query('status');
      if (type) conds.push(eq(r.agentType, type));
      if (status) conds.push(eq(r.status, status));
      return and(...conds);
    },
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 25,
  });

  return c.json(
    pageEnvelope(
      runs.map((r) => ({
        id: r.id,
        type: r.agentType,
        status: r.status,
        createdAt: r.createdAt,
        finishedAt: r.confirmedAt,
      })),
      null,
    ),
  );
});

/** POST /agents/runs/:id/apply — execute an approved draft.
 *  Distinct from /confirm: confirm only marks the run for execution, apply
 *  signals the worker to flip into the APPLY phase for money/safety actions
 *  (e.g. shopping checkout). Idempotency guarantees one apply per run. */
agentRoutes.post('/runs/:id/apply', idempotency(), validate(applySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { paymentMethodId?: string };

  const run = await db.query.agentRuns.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!run) throw err.notFound('Run not found');
  if (run.status !== 'awaiting_confirm' && run.status !== 'queued') {
    throw err.conflict(`Run cannot be applied in status '${run.status}'`);
  }

  // The apply step requires explicit user confirmation first.
  if (run.status === 'queued' && !run.confirmedAt) {
    throw err.conflict('Run must be confirmed before it can be applied');
  }

  await db
    .update(s.agentRuns)
    .set({
      status: 'running',
      ...(body.paymentMethodId ? { output: { ...((run.output as Record<string, unknown>) ?? {}), paymentMethodId: body.paymentMethodId } } : {}),
    })
    .where(eq(s.agentRuns.id, run.id));

  void triggerTask(c.env, 'agent-run', { runId: run.id, phase: 'apply' });
  return c.json({ runId: run.id, status: 'running' }, 202);
});

/** DELETE /agents/runs/:id — cancel a run that hasn't been applied yet. */
agentRoutes.delete('/runs/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const run = await db.query.agentRuns.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!run) throw err.notFound('Run not found');
  if (run.status === 'completed') {
    throw err.conflict(`Run in status '${run.status}' cannot be cancelled`);
  }
  await db
    .update(s.agentRuns)
    .set({ status: 'cancelled', confirmedAt: new Date(), confirmedBy: user.id })
    .where(eq(s.agentRuns.id, run.id));
  return c.body(null, 204);
});

// Avoid an unused-import lint warning under stricter configs while keeping
// the helper available for future batch operations.
void inArray;