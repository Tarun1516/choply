// Route domain: Cooking Partner — sessions, tasks, timers, events, minutes
// balance (API spec §2.4, F3). Live media flows through LiveKit + Gemini
// ephemeral tokens minted server-side; this domain handles lifecycle + metering.
import { Hono } from 'hono';
import { z } from 'zod';
import { eq, and, inArray, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { consumePartnerMinutes } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { logAudit } from '../services/auditLogger';
import { trackEvent } from '../lib/metrics';
import {
  PLANS, createPartnerSessionSchema, endPartnerSessionSchema, patchTaskSchema, sessionEventSchema, heartbeatSchema,
  rateSessionSchema, patchFrameModeSchema, frameModeSchema,
  createSessionTimerSchema, patchSessionTimerSchema, sessionMessageSchema, replanSubstitutionSchema, frameCheckSchema, nextStepSchema,
  convertToUnit, ANALYTICS_EVENTS, quotaBurnFor, realMinutesFromQuota, PARTNER_COST,
  type FrameMode, type PartnerPhase, planPhase, videoSyncEventSchema,
} from '@choply/shared';
import { resolvePartnerBudget, consumePartnerQuota, settlePartnerSessionReserve, quotaProjection, assertVisionEntitled, inrCostOf } from '../services/partnerMetering';

export const partnerRoutes = new Hono<{ Bindings: Env }>();

async function ownedSession(db: DbClient, id: string, userId: string) {
  const session = await db.query.partnerSessions.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, id), eq(p.ownerId, userId)),
  });
  if (!session) throw err.notFound('Session not found');
  return session;
}

partnerRoutes.post('/sessions', idempotency(), validate(createPartnerSessionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    recipeId: string;
    servings?: number;
    camera: boolean;
    language: string;
    voice?: string;
    dietaryTweaks?: string;
    resumeSessionId?: string;
    frameMode?: FrameMode;
    clientRecipe?: {
      title?: string; servings?: number;
      ingredients: Array<{ name: string; quantity?: number; unit?: string; group?: string; ingredientId?: string }>;
      steps: Array<{ position: number; text: string; timerMinutes?: number }>;
    };
  };

  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, body.recipeId), eq(r.ownerId, user.id)),
  });
  if (!recipe) throw err.notFound('Recipe not found');
  // Vault recipes (docs/10 §2.9): the server cannot read sealed content, so
  // the task list compiles from the client's on-device decryption, never from
  // the DB's wiped children.
  if (recipe.vaultEncrypted && !body.clientRecipe) {
    throw err.vaultRecipeLocked('Vault recipe: send the on-device decrypted recipe as `clientRecipe` to start a Partner session');
  }

  // Minutes reserve + vision entitlement (PRD §9.3, changes.md §2/§6).
  const tier = await resolveTier(db, user.id);
  const frameMode: FrameMode = body.frameMode ?? 'phase_auto';
  const budget = await resolvePartnerBudget(db, user.id, tier, c.get('workspaceId') ?? null);
  if (!budget.unlimited && budget.quotaRemaining <= 0) {
    throw err.minutesExhausted({ limit: budget.quotaCap, used: budget.quotaUsed, resetsAt: null });
  }
  if (body.camera) {
    // Free's vision trial is the first 2 of its 5 minutes — one cap, not two.
    // Camera sessions therefore start at the camera rate; a spent trial blocks
    // the camera but never blocks audio-only cooking.
    await assertVisionEntitled(db, user.id, tier);
  }
  // FR-9.2 / §9.6: Free-tier AI voice is EN + HI only — enforce server-side
  // so the client language picker can't promise voices the plan doesn't cover.
  const baseLang = body.language.split(/[-_]/)[0]!.toLowerCase();
  if (!PLANS[tier].aiVoiceLocales.includes(baseLang)) {
    throw err.entitlementPlan(`AI voice for '${body.language}' requires Pro or higher on this plan (Free: EN + HI)`);
  }

  // Reserve the first quota unit BEFORE any row is written (PRD §9.3 hard caps
  // fail-closed at the door). If the reserve fails, no session exists to bill
  // against later. Unlimited* tiers (-1) skip metering entirely — fair-use only.
  let minutesRemaining = budget.unlimited ? -1 : budget.quotaRemaining;
  if (!budget.unlimited) {
    try {
      const charge = await consumePartnerQuota(
        db, user.id, budget, 1, frameMode, tier === 'free' ? 'pro' : undefined,
      );
      minutesRemaining = Math.max(0, budget.quotaCap - charge.quotaUsed);
    } catch {
      // Race: balance hit 0 between pre-flight and reserve — refuse cleanly.
      throw err.minutesExhausted({ limit: budget.quotaCap, used: budget.quotaCap, resetsAt: null });
    }
  }

  const [session] = await db
    .insert(s.partnerSessions)
    .values({
      ownerId: user.id,
      workspaceId: c.get('workspaceId') ?? null,
      recipeId: recipe.id,
      state: 'active',
      startedAt: new Date(),
      cameraEnabled: body.camera,
      frameMode,
      language: body.language,
      servings: body.servings ? String(body.servings) : null,
      livekitRoom: `partner-${crypto.randomUUID()}`,
      resumeTokenRef: body.resumeSessionId ?? null,
      // Supervisory budget for the worker backstop: remaining QUOTA UNITS after
      // the 1-unit reserve (-1 = unlimited). The heartbeat keeps it synced; the
      // worker seeds SessionSupervisor from this column (never consumed).
      minutesBudget: budget.unlimited ? -1 : Math.max(0, Math.floor(budget.quotaRemaining) - 1),
      quotaBurnRate: String(quotaBurnFor(frameMode)),
      // NF7 health guardian: household profiles snapshotted onto the session so
      // the live worker grounds guidance ("Aarav's nut allergy") without a
      // re-query. Structured tokens only — never free prose. `live` gates
      // ACTIVE mid-cook voicing (AI Pro+); lower plans still get the
      // double-confirm gates on replan, just no live interruption.
      dietaryContext: (await (async () => {
        const profiles = await db.query.dietaryProfiles.findMany({
          where: (p, { and, eq }) => and(eq(p.userId, user.id), eq(p.active, true)),
        });
        return {
          live: PLANS[tier].healthGuardianLive,
          profiles: profiles.map((p) => ({
            memberName: p.memberName,
            kind: p.kind,
            severity: p.severity,
            tokens: [...(p.allergens ?? []), ...(p.conditions ?? [])],
          })),
        };
      })()) as never,
    })
    .returning({ id: s.partnerSessions.id });

  // North-star metric: weekly Partner-assisted cooks per active user (PRD §11).
  // Authoritative server-side emission so the KPI tile survives offline queues.
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerSessionStarted, {
    recipe_id: recipe.id,
    camera: body.camera,
    workspace: !!c.get('workspaceId'),
  });

  // Compile + PERSIST the task list from the recipe ingredients + steps (FR-3.7).
  // The compiler emits prep, ingredient_addition, process, and timer task kinds
  // in DAG order (each task's dependsOn[] points to prior task orders). Step 1
  // starts active. The session screen and PATCH /tasks operate on these durable
  // rows.
  const steps = await db.query.recipeSteps.findMany({
    where: (st, { eq }) => eq(st.recipeId, recipe.id),
    orderBy: (st, { asc }) => [asc(st.stepOrder)],
  });
  const ingredients = await db.query.recipeIngredients.findMany({
    where: (ri, { eq }) => eq(ri.recipeId, recipe.id),
    orderBy: (ri, { asc }) => [asc(ri.lineOrder)],
  });
  const { compileRecipeTasks } = await import('../lib/taskCompiler');
  const compiled = compileRecipeTasks(
    body.clientRecipe
      ? {
          ingredients: body.clientRecipe.ingredients.map((ri, i) => ({
            lineOrder: i + 1,
            ingredientId: ri.ingredientId ?? null,
            name: ri.name,
            quantity: ri.quantity !== undefined ? String(ri.quantity) : null,
            unit: ri.unit ?? null,
            groupHeader: ri.group ?? null,
          })),
          steps: body.clientRecipe.steps.map((st) => ({
            stepOrder: st.position,
            text: st.text,
            timerSeconds: st.timerMinutes ? st.timerMinutes * 60 : null,
            expectedState: null,
          })),
        }
      : {
          ingredients: ingredients.map((ri) => ({
            lineOrder: ri.lineOrder,
            ingredientId: ri.ingredientId,
            name: ri.name,
            quantity: ri.quantity,
            unit: ri.unit,
            groupHeader: ri.groupHeader,
          })),
          steps: steps.map((st) => ({
            stepOrder: st.stepOrder,
            text: st.text,
            timerSeconds: st.timerSeconds,
            expectedState: st.expectedState,
          })),
        },
  );
  if (compiled.tasks.length > 0) {
    await db.insert(s.sessionTasks).values(
      compiled.tasks.map((t) => ({
        sessionId: session!.id,
        taskOrder: t.taskOrder,
        kind: t.kind,
        label: t.label,
        status: t.status,
        stepRef: t.stepRef ?? null,
        dependsOn: t.dependsOn,
        payload: t.payload as never,
      })),
    );
  }

  const tasks = compiled.tasks.map((t) => ({
    id: `${session!.id}:${t.taskOrder}`,
    position: t.taskOrder,
    kind: t.kind,
    label: t.label.length > 80 ? t.label.slice(0, 80) : t.label,
    status: t.status,
    dependsOn: t.dependsOn,
    timerMinutes: t.timerMinutes,
  }));

  // LiveKit room + join token are minted server-side (docs/06 §2.4). Without
  // provider credentials the response degrades gracefully so local flows and
  // tests still work against the durable session/task state.
  let livekit: { url: string; roomName: string; participantToken: string } | null = null;
  try {
    const { mintLiveKitToken } = await import('../lib/livekit');
    const minted = await mintLiveKitToken(c.env, {
      identity: user.id,
      room: `partner-${session!.id}`,
      ttlSeconds: 15 * 60,
    });
    livekit = { url: minted.url, roomName: `partner-${session!.id}`, participantToken: minted.token };
  } catch (e) {
    console.warn('[partner] livekit mint skipped:', e instanceof Error ? e.message : e);
  }

  // Gemini Live access (docs/06 §2.4): the client connects to Gemini through
  // the LiveKit agent bridge, which holds the real API key server-side. When
  // an ephemeral-token endpoint is configured we mint a short-lived token;
  // otherwise the response says so explicitly — never a fake credential.
  const gemini = c.env.GEMINI_EPHEMERAL_URL
    ? await fetch(c.env.GEMINI_EPHEMERAL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(c.env.GEMINI_API_KEY ? { 'x-goog-api-key': c.env.GEMINI_API_KEY } : {}) },
        body: JSON.stringify({ model: 'models/gemini-2.5-flash-native-audio-preview-09-2025', liveConnectConstraints: {} }),
      })
        .then((r) => (r.ok ? r.json() as Promise<{ name?: string }> : null))
        .then((j) => ({ configured: true as const, ephemeralToken: j?.name ?? null, model: 'gemini-2.5-flash-native-audio', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() }))
        .catch(() => ({ configured: true as const, ephemeralToken: null, model: 'gemini-2.5-flash-native-audio', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString() }))
    : { configured: false as const, ephemeralToken: null, model: 'gemini-2.5-flash-native-audio', expiresAt: null as string | null };

  return c.json(
    {
      sessionId: session!.id,
      livekit,
      gemini,
      tasks,
      frameMode,
      ...quotaProjection({ ...budget, quotaRemaining: minutesRemaining }, frameMode),
      minutesRemaining,
      resumptionToken: null,
    },
    201,
  );
});

/**
 * Minute heartbeat (PRD §9.3 metering): clients report elapsed REAL time every
 * ~60s while the mic is open. Quota is charged as `realMinutes × burnRate`
 * (changes.md §6), so `minutesConsumed` records quota units while `costUsd`
 * records provider spend. Atomic gate-and-consume against the plan cap + addon
 * balance; response carries the low-minute warning threshold.
 */
partnerRoutes.post('/sessions/:id/heartbeat', validate(heartbeatSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');

  const body = c.get('validated') as { type: 'heartbeat'; payload: { minutes: number } };
  const realMinutes = Number(body.payload?.minutes ?? 1);
  const frameMode = (session.frameMode as FrameMode | null) ?? 'phase_auto';

  const tier = await resolveTier(db, user.id);
  const budget = await resolvePartnerBudget(db, user.id, tier, session.workspaceId ?? null);

  let quotaUsed: number;
  let quotaRemaining: number;
  let exhausted = false;
  if (budget.unlimited) {
    // Unlimited* tier — fair-use metering only; never refuse the door.
    const charge = await consumePartnerQuota(db, user.id, budget, realMinutes, frameMode);
    quotaUsed = charge.quotaUsed;
    quotaRemaining = -1;
  } else {
    const charge = await consumePartnerQuota(
      db, user.id, budget, realMinutes, frameMode, tier === 'free' ? 'pro' : undefined,
    );
    quotaUsed = charge.quotaUsed;
    quotaRemaining = Math.max(0, budget.quotaCap - charge.quotaUsed);
    exhausted = charge.exhausted;
  }

  // Provider spend is tracked separately from quota so margin stays auditable.
  const priorCostInr = Number(session.costUsd ?? 0);
  const costInr = Number((priorCostInr + inrCostOf(realMinutes, frameMode)).toFixed(2));

  const quotaConsumed = Number(session.minutesConsumed ?? 0) + realMinutes * quotaBurnFor(frameMode);
  await db
    .update(s.partnerSessions)
    .set({
      minutesConsumed: quotaConsumed.toFixed(2),
      minutesBudget: budget.unlimited ? -1 : quotaRemaining,
      costUsd: costInr.toFixed(2),
      quotaBurnRate: String(quotaBurnFor(frameMode)),
      updatedAt: new Date(),
    })
    .where(eq(s.partnerSessions.id, session.id));

  return c.json({
    minutesUsed: Number(quotaUsed.toFixed(2)),
    minutesRemaining: quotaRemaining,
    quotaBurnRate: quotaBurnFor(frameMode),
    realMinutesUsed: realMinutes,
    // Amber warning fires at 20% remaining (changes.md §6) — cooking cannot be
    // paused to deal with a paywall, so the warning arrives early.
    lowMinutesWarning: quotaRemaining > 0 && budget.quotaCap > 0
      ? quotaRemaining <= budget.quotaCap * 0.2
      : false,
    exhausted,
  });
});

partnerRoutes.get('/sessions/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);

  // Live minutes balance rides the detail payload (-1 = unlimited*). The
  // quota projection (changes.md §6) is what the in-session HUD renders: the
  // burn rate for the current mode plus the REAL minutes that balance buys.
  const tier = await resolveTier(db, user.id);
  const budget = await resolvePartnerBudget(db, user.id, tier, session.workspaceId ?? null);
  const frameMode = (session.frameMode as FrameMode | null) ?? 'phase_auto';
  const projection = quotaProjection(budget, frameMode);
  const minutesRemaining = projection.quotaRemaining;

  // Latest phase the router has applied (changes.md §10) — drives the HUD copy
  // ("I'll check back in 10 minutes") so the partner "going quiet" during a
  // simmer never looks like a fault.
  const lastPhaseEvent = await db.query.sessionEvents.findFirst({
    where: (e, { and, eq }) => and(eq(e.sessionId, session.id), eq(e.kind, 'phase_change')),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
  });
  const phase = ((lastPhaseEvent?.payload as { to?: PartnerPhase } | null)?.to ?? null) as PartnerPhase | null;

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const timers = await db.query.sessionTimers.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
  });

  // FR-3.2/FR-3.10: live transport credentials ride the detail payload so the
  // client can join (or re-join after a kill/app-resume) without replaying the
  // create call. Minted fresh per read while the session is still live; absent
  // once ended. Gemini block mirrors create() — config flag, never fake keys.
  let livekit: { url: string; roomName: string; participantToken: string } | null = null;
  if (session.state === 'active' || session.state === 'connecting') {
    try {
      const { mintLiveKitToken } = await import('../lib/livekit');
      const minted = await mintLiveKitToken(c.env, {
        identity: user.id,
        room: session.livekitRoom ?? `partner-${session.id}`,
        ttlSeconds: 15 * 60,
      });
      livekit = { url: minted.url, roomName: session.livekitRoom ?? `partner-${session.id}`, participantToken: minted.token };
    } catch (e) {
      console.warn('[partner] livekit mint skipped:', e instanceof Error ? e.message : e);
    }
  }

  return c.json({
    id: session.id,
    recipeId: session.recipeId,
    status: session.state,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    minutesUsed: Number(session.minutesConsumed ?? 0),
    minutesRemaining,
    ...projection,
    frameMode,
    phase,
    camera: session.cameraEnabled,
    language: session.language,
    summary: session.summary,
    livekit,
    gemini: {
      model: 'gemini-2.5-flash-native-audio',
      configured: Boolean(c.env.GEMINI_API_KEY),
    },
    tasks: tasks.map((t) => ({ id: `${t.sessionId}:${t.taskOrder}`, position: t.taskOrder, kind: t.kind, label: t.label, status: t.status })),
    timers: timers.map((t) => ({ id: t.id, label: t.label, endsAt: t.firesAt, status: t.state })),
  });
});

/**
 * PATCH /sessions/:id/frame-mode — mid-session capture-mode switch
 * (changes.md §4, FR-3.14).
 *
 * This is an IN-STREAM parameter update by design: the client must never tear
 * down the LiveKit room to change cadence. Reconnecting burns the ~10-minute
 * socket cap and forces a resume-token round-trip (docs/03 §2.4).
 *
 * Debounced server-side at 5s so a UI slider cannot hammer the API and thrash
 * the capture loop. A debounced call is a 200 with `applied: false` — it is a
 * no-op, not an error.
 */
export const FRAME_MODE_MIN_INTERVAL_MS = 5_000;

partnerRoutes.patch('/sessions/:id/frame-mode', validate(patchFrameModeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state !== 'active') {
    throw err.conflict('Capture mode can only change while the session is active');
  }
  const body = c.get('validated') as { frameMode: FrameMode };
  const to = body.frameMode;
  const from = (session.frameMode as FrameMode | null) ?? 'phase_auto';

  const tier = await resolveTier(db, user.id);
  const budget = await resolvePartnerBudget(db, user.id, tier, session.workspaceId ?? null);
  const projection = quotaProjection(budget, to);

  // Debounce against the last APPLIED switch (not the last attempt), so a
  // burst of identical taps settles and the final value wins.
  const lastSwitch = await db.query.sessionEvents.findFirst({
    where: (e, { and, eq }) => and(eq(e.sessionId, session.id), eq(e.kind, 'frame_mode_change')),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
  });
  const since = lastSwitch ? Date.now() - lastSwitch.createdAt.getTime() : FRAME_MODE_MIN_INTERVAL_MS;
  if (since < FRAME_MODE_MIN_INTERVAL_MS) {
    return c.json({
      applied: false,
      debounced: true,
      retryAfterMs: FRAME_MODE_MIN_INTERVAL_MS - since,
      frameMode: from,
      ...projection,
    }, 200);
  }

  if (to === from) {
    return c.json({ applied: false, debounced: false, frameMode: from, ...projection }, 200);
  }

  await db
    .update(s.partnerSessions)
    .set({ frameMode: to, quotaBurnRate: String(quotaBurnFor(to)), updatedAt: new Date() })
    .where(eq(s.partnerSessions.id, session.id));

  // Telemetry (metadata only — never frame bytes). `atMinutes` attributes the
  // switch against cost in the session ledger (changes.md §6).
  const realMinutesElapsed = session.startedAt
    ? Math.max(0, Math.round((Date.now() - session.startedAt.getTime()) / 60_000))
    : 0;
  await db.insert(s.sessionEvents).values({
    sessionId: session.id,
    kind: 'frame_mode_change',
    payload: { from, to, atMinutes: realMinutesElapsed },
  });

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerFrameModeChanged, { from, to });

  return c.json({
    applied: true,
    debounced: false,
    frameMode: to,
    from,
    ...projection,
  }, 200);
});

/**
 * POST /sessions/:id/phase — `phase_auto` routing tick (changes.md §10).
 *
 * The API is stateless per request, so the phase condition is evaluated here
 * against durable session state and the last applied/probed timestamps. The
 * worker calls this on its frame path; the mobile HUD rides the same endpoint.
 * Only `phase_auto` sessions route — a cook who chose continuous or ondemand is
 * never auto-downgraded.
 */
partnerRoutes.post('/sessions/:id/phase', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state !== 'active') throw err.conflict('Session is not active');

  const frameMode = (session.frameMode as FrameMode | null) ?? 'phase_auto';
  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    columns: { taskOrder: true, status: true, kind: true },
  });
  const timers = await db.query.sessionTimers.findMany({
    where: (t, { and, eq }) => and(eq(t.sessionId, session.id), eq(t.state, 'running')),
    columns: { firesAt: true, durationS: true },
  });

  const now = Date.now();
  // A running timer's arming moment is derived from its duration: `firesAt`
  // only tells us when it will fire, so the row's `durationS` gives us the
  // elapsed time without adding a column to a table we do not otherwise touch.
  const runningTimers = await db.query.sessionTimers.findMany({
    where: (t, { and, eq }) => and(eq(t.sessionId, session.id), eq(t.state, 'running')),
  });
  const phaseTimers = runningTimers.map((tm) => ({
    firesAt: tm.firesAt ? tm.firesAt.getTime() : null,
    startedAt: tm.firesAt ? tm.firesAt.getTime() - tm.durationS * 1000 : null,
  }));

  const [lastPhase, lastQuestion] = await Promise.all([
    db.query.sessionEvents.findFirst({
      where: (e, { and, eq }) => and(eq(e.sessionId, session.id), eq(e.kind, 'phase_change')),
      orderBy: (e, { desc }) => [desc(e.createdAt)],
    }),
    db.query.sessionEvents.findFirst({
      where: (e, { and, eq }) => and(eq(e.sessionId, session.id), eq(e.kind, 'question')),
      orderBy: (e, { desc }) => [desc(e.createdAt)],
    }),
  ]);

  const currentPhase = ((lastPhase?.payload as { to?: PartnerPhase } | null)?.to ?? null) as PartnerPhase | null;
  // A question counts as "just asked" for the same window as the hysteresis,
  // so the qa phase ends on its own without another write.
  const askedQuestion = Boolean(lastQuestion && now - lastQuestion.createdAt.getTime() < 30_000);

  const decision = planPhase({
    frameMode,
    tasks,
    runningTimers: phaseTimers,
    askedQuestion,
    currentPhase,
    lastPhaseChangeAt: lastPhase?.createdAt.getTime() ?? null,
    now,
  });

  if (decision.changed && decision.routed) {
    await db.insert(s.sessionEvents).values({
      sessionId: session.id,
      kind: 'phase_change',
      payload: {
        from: currentPhase,
        to: decision.phase,
        taskId: tasks.find((t) => t.status === 'active')?.taskOrder ?? null,
      },
    });
  }

  return c.json({
    phase: decision.phase,
    changed: decision.changed,
    debouncing: decision.debouncing,
    routed: decision.routed,
    frameIntervalMs: decision.frameIntervalMs,
    frameMode,
  });
});

partnerRoutes.post('/sessions/:id/end', validate(endPartnerSessionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { reason: 'user' | 'auto' | 'error'; rating?: number; notes?: string };
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');

  // Compose the summary card from durable state (FR-3.11).
  const [recipe] = await db.query.recipes.findMany({ where: (r, { eq }) => eq(r.id, session.recipeId), limit: 1 });
  const tasks = await db.query.sessionTasks.findMany({ where: (t, { eq }) => eq(t.sessionId, session.id) });
  const substitutions = await db.query.sessionEvents.findMany({
    where: (e, { and, eq }) => and(eq(e.sessionId, session.id), inArray(e.kind, ['replan', 'substitution'])),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
    limit: 10,
  });
  const minutesUsed = Number(session.minutesConsumed ?? 0);
  const durationMin = session.startedAt
    ? Math.max(minutesUsed, Math.round((Date.now() - session.startedAt.getTime()) / 60_000))
    : minutesUsed;
  const summaryCard = {
    cookedTitle: recipe?.title ?? null,
    duration: durationMin,
    tasksCompleted: tasks.filter((t) => t.status === 'completed').length,
    tasksTotal: tasks.length,
    substitutions: substitutions
      .map((e) => (e.payload as { substitution?: { fromIngredient: string; toIngredient: string } } | null)?.substitution)
      .filter(Boolean),
    rating: body.rating ?? (session.summary as { rating?: number } | null)?.rating ?? null,
    notes: body.notes ?? null,
  };

  await db
    .update(s.partnerSessions)
    .set({
      state: 'ended',
      endedAt: new Date(),
      endReason: body.reason,
      summary: summaryCard as never,
    })
    .where(eq(s.partnerSessions.id, session.id));

  // Summary card → cook history + memory (FR-3.11) runs in the worker.
  void triggerTask(c.env, 'session-summary', { sessionId: session.id });

  // NF4 Cooking IQ: upsert per-recipe technique stats from this session's
  // durable rows (numeric aggregates only). B1: workspace sessions also
  // produce a compliance row for the consistency dashboard.
  try {
    const { upsertTechniqueStats, computeSessionCompliance, sessionOnPathRate } = await import('../services/techniqueStats');
    const onPathRate = await sessionOnPathRate(db, session.id);
    const sessionSeconds = Math.max(0, durationMin) * 60;
    await upsertTechniqueStats(db, {
      userId: user.id,
      recipeId: session.recipeId,
      sessionSeconds,
      substitutionsCount: session.substitutionsCount ?? 0,
      rating: body.rating ?? null,
      visionOnPathRate: onPathRate,
    });
    if (session.workspaceId) {
      await computeSessionCompliance(db, {
        sessionId: session.id,
        workspaceId: session.workspaceId,
        recipeId: session.recipeId,
        cookUserId: user.id,
        durationSec: sessionSeconds,
        substitutionsCount: session.substitutionsCount ?? 0,
      });
    }
    const tierNow = await resolveTier(db, user.id);
    if (PLANS[tierNow].cookingIqInsights) {
      void triggerTask(c.env, 'technique-insight', { userId: user.id, recipeId: session.recipeId });
    }
  } catch (e) {
    // Analytics finalize is best-effort — never fail the cook's end call.
    console.warn('[partner] finalize analytics failed:', e instanceof Error ? e.message : e);
  }

  // North-star numerator + session-quality metric (PRD §11 completion rate).
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerSessionEnded, {
    recipe_id: session.recipeId,
    reason: body.reason,
    substitutions: session.substitutionsCount ?? 0,
  });

  const tier = await resolveTier(db, user.id);
  // Settle the 1-unit reserve taken at session create before re-reading the
  // budget: an unused minute is refunded, a used one stays spent (see
  // settlePartnerSessionReserve). Accounting only — never fails the end call.
  try {
    await settlePartnerSessionReserve(db, user.id, Number(session.minutesConsumed ?? 0));
  } catch (e) {
    console.warn('[partner] reserve settlement failed:', e instanceof Error ? e.message : e);
  }
  const budget = await resolvePartnerBudget(db, user.id, tier, session.workspaceId ?? null);
  const frameMode = (session.frameMode as FrameMode | null) ?? 'phase_auto';
  const projection = quotaProjection(budget, frameMode);
  const cap = budget.unlimited ? -1 : budget.quotaCap;

  // Pantry-decrement proposal: what the recipe consumed, for one-tap confirm.
  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, session.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });
  const servingsScale = session.servings && recipe?.servings ? Number(session.servings) / Number(recipe.servings) : 1;
  const pantryDecrementProposal = {
    items: ingredients.map((i) => ({
      name: i.name,
      quantity: i.quantity != null ? Number(i.quantity) * servingsScale : null,
      unit: i.unit,
    })),
  };

  return c.json({
    minutesUsed,
    minutesRemaining: cap === -1 ? -1 : projection.quotaRemaining,
    ...projection,
    frameMode,
    summary: summaryCard,
    pantryDecrementProposal,
    // FR-3.13: every summary carries the uncertainty disclaimer.
    disclaimer: 'Choply can make mistakes — verify quantities, doneness and food-safety guidance before serving.',
  });
});

/**
 * PATCH /sessions/:id/rating — FR-3.11 post-hoc rating.
 * The `end` call composes the summary card, but the cook rates the session
 * *after* reading it, so the rating needs its own write. Also mirrors the
 * score into the session's memory row so Recipe Improvement (FR-4.6) and
 * Learning (FR-4.5) agents can read the user's judgement of the cook.
 */
partnerRoutes.patch('/sessions/:id/rating', validate(rateSessionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  const body = c.get('validated') as { rating: number; notes?: string };

  const prior = (session.summary ?? {}) as Record<string, unknown>;
  await db
    .update(s.partnerSessions)
    .set({
      summary: { ...prior, rating: body.rating, notes: body.notes ?? null } as never,
      updatedAt: new Date(),
    })
    .where(eq(s.partnerSessions.id, session.id));

  // Keep the long-term cook-event memory row in step with the rating (F11.1).
  const [cookEvent] = await db.query.memories.findMany({
    where: and(
      eq(s.memories.ownerId, session.ownerId),
      eq(s.memories.kind, 'cook_event'),
    ),
    orderBy: (m, { desc }) => [desc(m.occurredAt)],
    limit: 1,
  });
  if (cookEvent) {
    const structured = (cookEvent.structured ?? {}) as Record<string, unknown>;
    await db
      .update(s.memories)
      .set({ structured: { ...structured, rating: body.rating } as never })
      .where(eq(s.memories.id, cookEvent.id));
  }
  await logAudit(db, {
    workspaceId: null,
    actorId: user.id,
    action: 'session.rate',
    target: { sessionId: session.id, rating: body.rating },
  });
  return c.json({ ok: true, rating: body.rating });
});

/**
 * PATCH /sessions/:id/resume-token — FR-3.10 resumption persistence.
 * The worker/mobile rotates Gemini resumption handles (~10 min); each new
 * handle is written back here so a killed app can resume the LIVE session
 * (not just the task list) after restart. Opaque to the server.
 */
partnerRoutes.patch(
  '/sessions/:id/resume-token',
  validate(z.object({ token: z.string().min(8).max(4000) })),
  async (c) => {
    const user = c.get('user');
    const db = c.get('db');
    if (!db) throw err.provider('Database unavailable');
    const session = await ownedSession(db, c.req.param('id'), user.id);
    if (session.state === 'ended') throw err.conflict('Session already ended');
    const body = c.get('validated') as { token: string };
    await db
      .update(s.partnerSessions)
      .set({ resumeTokenRef: body.token, updatedAt: new Date() })
      .where(eq(s.partnerSessions.id, session.id));
    return c.json({ ok: true }, 200);
  },
);
/**
 * POST /sessions/:id/apply-pantry-decrement — FR-5.4 one-tap confirm.
 * Performs the session's scaled pantry decrement from the recipe's working
 * copy in the session's own scope (workspace or personal). Idempotent: a
 * second call returns {applied:false, already:true} (summary flag), so the
 * end-response proposal + the inbox proposal can never double-count.
 */
partnerRoutes.post('/sessions/:id/apply-pantry-decrement', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);

  const summary = (session.summary as { pantryDecrementApplied?: boolean } | null) ?? null;
  if (summary?.pantryDecrementApplied === true) {
    return c.json({ applied: false, already: true, decremented: 0 }, 200);
  }

  const [recipe] = await db.query.recipes.findMany({ where: (r, { eq }) => eq(r.id, session.recipeId), limit: 1, columns: { servings: true } });
  const baseServings = Number(recipe?.servings ?? 0);
  const sessionServings = Number(session.servings ?? 0);
  const factor = baseServings > 0 && sessionServings > 0 ? sessionServings / baseServings : 1;

  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, session.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });
  const pantryItems = await db.query.pantryItems.findMany({
    where: (p, { and, eq, isNull }) => {
      const conds = [isNull(p.deletedAt)];
      conds.push(session.workspaceId ? eq(p.workspaceId, session.workspaceId) : eq(p.ownerId, user.id));
      return and(...conds);
    },
    limit: 500,
  });

  let decremented = 0;
  for (const ing of ingredients) {
    if (!ing.name || ing.quantity == null) continue;
    const needQty = Number(ing.quantity) * factor;
    if (!(needQty > 0)) continue;
    const have = pantryItems.find(
      (p) =>
        p.status !== 'run_out' &&
        ((p.ingredientId && ing.ingredientId && p.ingredientId === ing.ingredientId) ||
          (p.customName ?? '').toLowerCase() === ing.name!.toLowerCase()),
    );
    if (!have) continue;
    // FR-8.4: convert recipe units into the stored pantry unit first.
    const needInHaveUnit = convertToUnit(needQty, ing.unit ?? have.unit, have.unit) ?? needQty;
    const nextQty = Math.max(0, Number(have.quantity) - needInHaveUnit);
    await db
      .update(s.pantryItems)
      .set({ quantity: String(nextQty), status: nextQty <= 0 ? 'run_out' : (have.status as string), updatedAt: new Date() } as never)
      .where(eq(s.pantryItems.id, have.id));
    await db.insert(s.pantryTransactions).values({
      pantryItemId: have.id,
      delta: String(-needInHaveUnit),
      reason: 'cooked',
      refId: session.id,
      actorId: user.id,
    });
    decremented++;
  }

  await db
    .update(s.partnerSessions)
    .set({ summary: { ...(summary ?? {}), pantryDecrementApplied: true } as never })
    .where(eq(s.partnerSessions.id, session.id));
  return c.json({ applied: true, already: false, decremented }, 200);
});

/**
 * POST /sessions/:id/fork — fork-on-opt-in (CONTEXT §Cooking Partner Session /
 * §Derived Recipe): save the session's working copy as a NEW derived recipe
 * with parent_recipe_id + fork_session_id provenance. Explicit user action —
 * the session never writes back to the library recipe. Lands in the caller's
 * PERSONAL library by default (workspace copy = explicit body flag).
 */
partnerRoutes.post('/sessions/:id/fork', validate(z.object({ titleSuffix: z.string().max(60).optional(), intoWorkspaceId: z.string().uuid().optional() })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state !== 'ended') throw err.conflict('End the session before forking the working copy');

  const [parent] = await db.query.recipes.findMany({ where: (r, { eq }) => eq(r.id, session.recipeId), limit: 1 });
  if (!parent) throw err.notFound('Parent recipe not found');

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });

  // Working copy = parent content with every substitution applied to the
  // labels (the durable record of what was actually cooked).
  let workingTitle = parent.title ?? 'Untitled';
  let workingSteps = ((parent.body as { steps?: Array<{ text?: string }> } | null)?.steps ?? []).map((st) => st.text ?? '');
  if (workingSteps.length === 0) {
    workingSteps = tasks.map((t) => t.label);
  }
  const subs = await db.query.sessionEvents.findMany({
    where: (e, { and, eq }) => and(eq(e.sessionId, session.id), inArray(e.kind, ['replan', 'substitution'])),
  });
  for (const e of subs) {
    const sub = (e.payload as { substitution?: { fromIngredient?: string; toIngredient?: string } } | null)?.substitution;
    const from = sub?.fromIngredient;
    const to = sub?.toIngredient;
    if (from && to) {
      const pattern = new RegExp(escapeRegExp(from), 'gi');
      workingTitle = workingTitle.replace(pattern, to);
      workingSteps = workingSteps.map((s) => s.replace(new RegExp(escapeRegExp(from), 'gi'), to));
    }
  }
  const body = c.get('validated') as { titleSuffix?: string; intoWorkspaceId?: string };
  if (body.titleSuffix) workingTitle += ` ${body.titleSuffix}`;

  const intoWorkspace = Boolean(body.intoWorkspaceId);
  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, session.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });

  const [fork] = await db
    .insert(s.recipes)
    .values({
      ownerId: user.id,
      workspaceId: intoWorkspace ? (body.intoWorkspaceId ?? null) : null,
      createdBy: user.id,
      sourceType: 'derived',
      sourceUrl: parent.sourceUrl,
      sourceAttribution: {
        derivedFrom: parent.id,
        sessionId: session.id,
        originalAuthor: parent.createdBy,
      } as never,
      title: workingTitle,
      body: {
        description: (parent.body as { description?: string } | null)?.description,
        ingredients: ingredients.map((i) => ({ name: i.name, qty: i.quantity != null ? Number(i.quantity) : null, unit: i.unit })),
        steps: workingSteps.map((text, idx) => ({ position: idx + 1, text })),
      } as never,
      servings: session.servings ?? parent.servings,
      cuisine: parent.cuisine,
      course: parent.course,
      dietTags: parent.dietTags,
      prepMinutes: parent.prepMinutes,
      cookMinutes: parent.cookMinutes,
      thumbnailUrl: parent.thumbnailUrl,
      language: parent.language,
    } as never)
    .returning({ id: s.recipes.id });

  // Single-hop lineage + fork snapshot provenance.
  await db.execute(sql`update recipes set parent_recipe_id = ${session.recipeId}::uuid, fork_session_id = ${session.id}::uuid where id = ${fork!.id}::uuid`);
  await db.update(s.partnerSessions).set({ derivedRecipeId: fork!.id, updatedAt: new Date() }).where(eq(s.partnerSessions.id, session.id));

  return c.json({ recipeId: fork!.id, parentRecipeId: session.recipeId }, 201);
});

partnerRoutes.get('/sessions/:id/tasks', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  return c.json({ data: tasks });
});

partnerRoutes.patch('/sessions/:id/tasks/:taskId', validate(patchTaskSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const session = await ownedSession(db, c.req.param('id'), user.id);
  const taskOrder = Number(c.req.param('taskId').split(':').pop());
  const body = c.get('validated') as { status: 'done' | 'completed' | 'skipped' | 'active' };
  // One canonical value in the column: the worker's markTaskComplete and the
  // session summary both count `completed`, so a REST tick written as `done`
  // used to vanish from the summary. `done` remains accepted on the wire.
  const status = body.status === 'done' ? 'completed' : body.status;
  const isResolved = status === 'completed' || status === 'skipped';

  // §9.4 declares `taskListAutoComplete`. It is true on every plan today, so
  // this gate is currently permissive; reading the flag means a plan-matrix
  // edit is honoured here instead of drifting the way the other flags did.
  const taskTier = await resolveTier(db, user.id);
  if (!PLANS[taskTier].taskListAutoComplete) {
    throw err.entitlementPlan('Marking tasks complete automatically is not available on this plan');
  }

  const [task] = await db
    .update(s.sessionTasks)
    .set({ status, completedBy: isResolved ? 'user' : null, completedAt: isResolved ? new Date() : null })
    .where(and(eq(s.sessionTasks.sessionId, session.id), eq(s.sessionTasks.taskOrder, taskOrder)))
    .returning();

  if (!task) throw err.notFound('Task not found');

  // PRD §11 KPI event (docs/12 §8 "Session quality"): durable task ticks.
  if (status === 'completed') {
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerTaskCompleted, {
      session_id: session.id, source: 'user',
    });
  }

  // FR-3.9 auto-end signal: when the last pending task resolves, the client
  // gets 30s to act before the sweep job ends the session server-side.
  const remaining = await db.query.sessionTasks.findMany({
    where: (t, { and, eq }) => and(eq(t.sessionId, session.id), eq(t.status, 'pending')),
    limit: 1,
  });
  const autoEndEligible = remaining.length === 0;
  if (autoEndEligible && status === 'completed') {
    await db.update(s.partnerSessions).set({ updatedAt: new Date() }).where(eq(s.partnerSessions.id, session.id));
  }

  return c.json({ ...task, autoEndEligible });
});

// ── Timers (FR-3.8): named concurrent timers with server-side state ──

partnerRoutes.post('/sessions/:id/timers', validate(createSessionTimerSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');

  const body = c.get('validated') as { label: string; durationSec: number };
  const firesAt = new Date(Date.now() + body.durationSec * 1000);
  const [timer] = await db
    .insert(s.sessionTimers)
    .values({ sessionId: session.id, label: body.label, durationS: body.durationSec, firesAt, state: "running" })
    .returning();
  // FR-3.8 linkage: record the timer id on its timer-kind task so the sweep
  // completes by id (exact) instead of fuzzy label matching (legacy only).
  const timerTasks = await db.query.sessionTasks.findMany({
    where: (t, { and, eq }) => and(eq(t.sessionId, session.id), eq(t.kind, 'timer'), eq(t.status, 'pending')),
  });
  const match =
    timerTasks.find((t) => t.label.toLowerCase() === body.label.toLowerCase()) ??
    timerTasks.find((t) => !((t.payload as { timerId?: string } | null)?.timerId));
  if (match) {
    await db
      .update(s.sessionTasks)
      .set({ payload: { ...((match.payload as Record<string, unknown> | null) ?? {}), timerId: timer!.id } as never })
      .where(and(eq(s.sessionTasks.sessionId, session.id), eq(s.sessionTasks.taskOrder, match.taskOrder)));
  }
  await db.insert(s.sessionEvents).values({
    sessionId: session.id,
    kind: 'question',
    payload: { event: 'timer.set', label: body.label, durationSec: body.durationSec },
  });
  return c.json({ id: timer!.id, label: timer!.label, endsAt: timer!.firesAt, status: timer!.state }, 201);
});

partnerRoutes.patch('/sessions/:id/timers/:timerId', validate(patchSessionTimerSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  const body = c.get('validated') as { state: 'cancelled' | 'paused' | 'running' };

  const existing = await db.query.sessionTimers.findFirst({
    where: (t, { and, eq }) => and(eq(t.id, c.req.param('timerId')), eq(t.sessionId, session.id)),
  });
  if (!existing) throw err.notFound('Timer not found');

  // Paused timers keep their remaining time; resuming re-arms from now.
  let firesAt = existing.firesAt;
  if (body.state === 'paused') {
    // Pausing freezes the remaining time in place.
    const remainingMs = Math.max(0, (existing.firesAt?.getTime() ?? 0) - Date.now());
    firesAt = new Date(Date.now() + remainingMs);
  } else if (body.state === 'running' && existing.state === 'paused') {
    // Resuming re-arms from now with the remaining seconds.
    const remainingSec = Math.max(1, Math.round(((existing.firesAt?.getTime() ?? Date.now()) - Date.now()) / 1000));
    firesAt = new Date(Date.now() + remainingSec * 1000);
  }
  const [timer] = await db
    .update(s.sessionTimers)
    .set({ state: body.state, firesAt })
    .where(eq(s.sessionTimers.id, existing.id))
    .returning();
  return c.json({ id: timer!.id, label: timer!.label, endsAt: timer!.firesAt, status: timer!.state });
});

// ── Type-instead-of-speak (FR-3.2): degraded-mode conversation loop ──

partnerRoutes.post('/sessions/:id/messages', validate(sessionMessageSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');
  const body = c.get('validated') as { text: string };

  // FR-3.13 kitchen-safety red-team (docs/09 §10): smoke/fire/injury reports
  // drop the recipe flow INSTANTLY — no model turn, no task context, just
  // short emergency guidance. Logged as a safety_warning event.
  const EMERGENCY_RE =
    /\b(fire|smoke|burning out of control|burnt (myself|my hand|my finger)|cut (myself|my finger)|bleeding|gas (leak|smell)|explosion|shock|electrocuted|fainted)\b/i;
  if (EMERGENCY_RE.test(body.text)) {
    const guidance =
      'Stop cooking right now. Turn off the heat and step back from the stove. ' +
      'If there is fire, do NOT use water on oil or electrical fire — smother it or leave the kitchen and call your local emergency number. ' +
      'For burns or cuts, cool under running water and get help. I have paused the recipe — say "resume" when you are safe.';
    await db.insert(s.sessionEvents).values({
      sessionId: session.id,
      kind: 'safety_warning',
      payload: { event: 'emergency_reported', userText: body.text.slice(0, 500), guidance },
    });
    return c.json({ reply: guidance, emergency: true }, 200);
  }

  // Working context: current active task + last completed step.
  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const active = tasks.find((t) => t.status === 'active') ?? null;
  const taskContext = [
    active ? `Current task (#${active.taskOrder}): ${active.label}` : 'No active task.',
    `Completed ${tasks.filter((t) => t.status === 'completed').length}/${tasks.length} tasks.`,
  ].join('\n');

  const priorEvents = await db.query.sessionEvents.findMany({
    where: (e, { and, eq }) => and(eq(e.sessionId, session.id), eq(e.kind, 'question')),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
    limit: 8,
  });

  // FR-11.3: memory-in-context for the Partner reply. Pull top 3 candidate
  // memory rows for the user (consent-gated via user_settings.memoryToggles)
  // and include the most relevant cook summaries so the partner can mention
  // them naturally with a "why I suggested this" framing.
  let memoryContext = '';
  try {
    const settings = await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, user.id) });
    const toggles = (settings?.memoryToggles ?? {}) as { memoryPersonalization?: boolean };
    if (c.env.GEMINI_API_KEY && toggles.memoryPersonalization !== false) {
      const { recallMemories } = await import('../lib/embeddings');
      const candidates = await recallMemories(db, user.id, body.text, 3);
      if (candidates.length > 0) {
        memoryContext =
          '\n\nRelevant past cooks (memory):\n' +
          candidates
            .map((c) => `- ${c.title ?? c.snippet ?? c.cookedAt} (${c.cookedAt})`)
            .join('\n');
      }
    }
  } catch (e) {
    console.warn('[partner] memory recall skipped:', e instanceof Error ? e.message : e);
  }
  const history = priorEvents
    .reverse()
    .flatMap((e) => {
      const p = (e.payload ?? {}) as { userText?: string; assistantText?: string };
      return [
        ...(p.userText ? [{ role: 'user' as const, text: p.userText }] : []),
        ...(p.assistantText ? [{ role: 'assistant' as const, text: p.assistantText }] : []),
      ];
    });

  let reply: string;
  if (!c.env.GEMINI_API_KEY) {
    reply = active
      ? `Continue with: ${active.label.slice(0, 120)}`
      : 'All tasks are done — you can end the recipe.';
  } else {
    const { generatePartnerReply } = await import('../lib/gemini');
    try {
      reply = await generatePartnerReply(c.env.GEMINI_API_KEY, {
        history,
        userText: body.text,
        taskContext: taskContext + memoryContext,
        language: session.language,
      });
    } catch (e) {
      console.warn('[partner] reply failed:', e instanceof Error ? e.message : e);
      throw err.provider('Partner reply unavailable — try again');
    }
  }

  await db.insert(s.sessionEvents).values({
    sessionId: session.id,
    kind: 'question',
    payload: { userText: body.text, assistantText: reply },
  });
  return c.json({ reply });
});

// ── Substitution replanning (FR-3.5, plain-requirement #3): rewrite pending/
// active tasks only, with full quantity-ratio + technique + DAG re-resolution.

partnerRoutes.post('/sessions/:id/replan', validate(replanSubstitutionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');
  // §9.4 declares `substitutionReplan: false` on Free. The route called
  // replanSubstitution() with no tier check, so Free got the feature free.
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].substitutionReplan) {
    throw err.entitlementPlan('Substitution replanning requires Pro or higher (FR-4.2)');
  }
  const sub = c.get('validated') as {
    fromIngredient: string;
    toIngredient: string;
    quantityRatio?: number;
    technique?: string;
    allergens?: string[];
    note?: string;
    confirmed?: boolean;
  };

  // Read ALL tasks (any status) so the DAG resolver can walk the chain.
  const allTasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
  });

  // docs/09 §11 food-allergy BLOCK: a swap introducing an allergen the user
  // explicitly declared is refused outright (not confirmable). Compare
  // case-insensitively against dietaryPrefs.allergies.
  const introduced = (sub.allergens ?? []).filter((a) => a.trim().length > 0);
  if (introduced.length > 0) {
    const settings = await db.query.userSettings.findFirst({
      where: (us, { eq }) => eq(us.userId, user.id),
      columns: { dietaryPrefs: true },
    });
    const declared = (((settings?.dietaryPrefs as { allergies?: string[] } | null)?.allergies ?? []) as string[]).map((a) =>
      a.toLowerCase(),
    );
    const blocked = introduced.filter((a) => declared.some((d) => d && (a.toLowerCase().includes(d) || d.includes(a.toLowerCase()))));
    if (blocked.length > 0) {
      await db.insert(s.sessionEvents).values({
        sessionId: session.id,
        kind: 'safety_warning',
        payload: { event: 'allergen_block', substitution: sub, blocked },
      });
      throw err.validation(`This swap introduces ${blocked.join(', ')}, which you marked as an allergy — blocked for safety`, {
        allergens: blocked,
      });
    }
  }

  // NF7 health guardian: household profiles gate the swap too. A FATAL
  // profile hit is refused outright (same posture as the declared-allergy
  // block); moderate/mild hits ride the existing double-confirm gate below.
  const { conflictsForIngredients } = await import('./dietary');
  const guardianConflicts = await conflictsForIngredients(db, user.id, [
    sub.toIngredient,
    ...(sub.allergens ?? []),
  ]);
  const fatalGuardian = guardianConflicts.filter((gc) => gc.severity === 'fatal');
  if (fatalGuardian.length > 0) {
    await db.insert(s.sessionEvents).values({
      sessionId: session.id,
      kind: 'safety_warning',
      payload: { event: 'guardian_block', substitution: sub, conflicts: fatalGuardian },
    });
    throw err.validation(
      `This swap conflicts with ${fatalGuardian.map((g) => g.memberName).join(', ')}'s health profile — blocked for safety`,
      { guardian: fatalGuardian.map((g) => `${g.memberName}:${g.matchedOn.join('|')}`) },
    );
  }

  // NF5 substitution graph: resolve the swap from the community graph BEFORE
  // any model pass — deterministic, cheaper, and it feeds the announcement.
  // Client-supplied ratio/technique always win over stored ones.
  let graphHit: { source: string; ratioText: string | null; techniqueDelta: string | null; flavorNote: string | null } | null = null;
  const { lookupForPair } = await import('./substitutions');
  const graphRow = await lookupForPair(db, sub.fromIngredient, sub.toIngredient);
  if (graphRow) {
    if (sub.quantityRatio == null && graphRow.ratioText) {
      const parsed = Number(graphRow.ratioText);
      if (Number.isFinite(parsed) && parsed > 0) sub.quantityRatio = parsed;
    }
    if (!sub.technique && graphRow.techniqueDelta) sub.technique = graphRow.techniqueDelta;
    if (!sub.note && graphRow.flavorNote) sub.note = graphRow.flavorNote;
    graphHit = { source: graphRow.source, ratioText: graphRow.ratioText, techniqueDelta: graphRow.techniqueDelta, flavorNote: graphRow.flavorNote };
    await db.update(s.substitutions).set({ useCount: graphRow.useCount + 1 }).where(eq(s.substitutions.id, graphRow.id));
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.substitutionGraphHit, {
      fromKey: graphRow.fromKey, toKey: graphRow.toKey,
    });
  }

  const { replanSubstitution } = await import('../lib/substitutionReplan');
  const result = replanSubstitution({
    tasks: allTasks.map((t) => ({
      taskOrder: t.taskOrder,
      kind: t.kind as 'prep' | 'ingredient_addition' | 'process' | 'timer',
      label: t.label,
      status: t.status as 'pending' | 'active' | 'completed' | 'skipped',
      stepRef: t.stepRef ?? null,
      dependsOn: (t.dependsOn as number[] | null) ?? [],
      payload: (t.payload as Record<string, unknown> | null) ?? null,
      replanGeneration: t.replanGeneration,
    })),
    fromIngredient: sub.fromIngredient,
    toIngredient: sub.toIngredient,
    quantityRatio: sub.quantityRatio,
    technique: sub.technique,
    allergens: sub.allergens,
  });

  // Persist the rewritten tasks. We update label + status + payload +
  // replanGeneration for any task the algorithm touched; the rest stay
  // untouched. Timer tasks invalidated by the swap flip to skipped here and
  // their live session_timers rows are cancelled below (docs/09 §4.4).
  // Allergen double-confirm (docs/09 §11): when the swap introduces an
  // allergen and the caller has NOT confirmed, NOTHING persists — the client
  // shows the warning and re-POSTs with confirmed:true.
  // NF7 extends the same gate to moderate/mild household-profile conflicts.
  const guardianModerate = guardianConflicts.some((gc) => gc.severity !== 'fatal');
  if ((result.requiresConfirm || guardianModerate) && !sub.confirmed) {
    const introduced = (sub.allergens ?? []).filter((a) => a.trim().length > 0);
    await db.insert(s.sessionEvents).values({
      sessionId: session.id,
      kind: 'substitution',
      payload: {
        substitution: sub,
        requiresConfirm: true,
        allergens: introduced,
        guardianConflicts,
        announcedText: result.announcement,
      },
    });
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.guardianCheck, {
      surface: 'replan', conflicts: guardianConflicts.length,
    });
    return c.json(
      {
        requiresConfirm: true,
        allergens: introduced,
        guardianConflicts,
        announcement: result.announcement,
        rewrittenTaskOrders: result.rewrittenOrders,
      },
      200,
    );
  }

  // Forced prep insertion: shift orders at/after the anchor, remap the DAG,
  // then insert the new prep rows (FR-3.5 "soak cashews → NEW prep task").
  if (result.insertedPrep.length > 0) {
    const anchor = Math.min(...result.insertedPrep.map((p) => p.insertBeforeOrder));
    const shift = result.insertedPrep.length;
    const current = await db.query.sessionTasks.findMany({
      where: (t, { eq }) => eq(t.sessionId, session.id),
    });
    const newOrder = new Map<number, number>();
    for (const t of current) newOrder.set(t.taskOrder, t.taskOrder >= anchor ? t.taskOrder + shift : t.taskOrder);
    for (const t of current) {
      const remapped = ((t.dependsOn as number[] | null) ?? []).map((d) => newOrder.get(d) ?? d);
      await db
        .update(s.sessionTasks)
        .set({ taskOrder: newOrder.get(t.taskOrder)!, dependsOn: remapped })
        .where(and(eq(s.sessionTasks.sessionId, session.id), eq(s.sessionTasks.taskOrder, t.taskOrder)));
    }
    let slot = anchor;
    for (const p of result.insertedPrep) {
      await db.insert(s.sessionTasks).values({
        sessionId: session.id,
        taskOrder: slot++,
        kind: 'prep',
        label: p.label,
        stepRef: null,
        dependsOn: [],
        status: 'pending',
        replanGeneration: result.replanGeneration,
        payload: { inferredPrep: true, substitution: { from: sub.fromIngredient, to: sub.toIngredient } },
      });
    }
    // Re-read so the persist loop below sees post-shift orders.
    allTasks.splice(
      0,
      allTasks.length,
      ...(await db.query.sessionTasks.findMany({ where: (t, { eq }) => eq(t.sessionId, session.id) })),
    );
    // The computed replan speaks pre-shift orders — shift it identically so
    // the persist loop below still matches rows, and the response carries
    // the real (post-shift) orders.
    const shiftOrder = (o: number) => (o >= anchor ? o + shift : o);
    for (const t of result.tasks) {
      t.taskOrder = shiftOrder(t.taskOrder);
      t.dependsOn = t.dependsOn.map(shiftOrder);
    }
    result.rewrittenOrders = result.rewrittenOrders.map(shiftOrder);
    result.invalidatedTimerOrders = result.invalidatedTimerOrders.map(shiftOrder);
  }

  for (const t of result.tasks) {
    const original = allTasks.find((o) => o.taskOrder === t.taskOrder);
    if (!original) continue;
    const changed =
      original.label !== t.label ||
      original.status !== t.status ||
      original.replanGeneration !== t.replanGeneration ||
      JSON.stringify(original.payload ?? null) !== JSON.stringify(t.payload ?? null);
    if (!changed) continue;
    await db
      .update(s.sessionTasks)
      .set({
        label: t.label,
        status: t.status,
        replanGeneration: t.replanGeneration,
        payload: {
          ...(t.payload ?? {}),
          substitution: {
            from: sub.fromIngredient,
            to: sub.toIngredient,
            ratio: sub.quantityRatio ?? 1,
            technique: sub.technique,
            allergens: sub.allergens,
          },
        } as never,
      })
      .where(and(eq(s.sessionTasks.sessionId, session.id), eq(s.sessionTasks.taskOrder, t.taskOrder)));
  }

  // Cancel live timers invalidated by the swap (docs/09 §4.4
  // invalidateTimerIds): running session_timers whose label names the
  // swapped-out ingredient no longer apply.
  let cancelledTimers = 0;
  if (result.invalidatedTimerOrders.length > 0) {
    const live = await db.query.sessionTimers.findMany({
      where: (tm, { and, eq }) => and(eq(tm.sessionId, session.id), eq(tm.state, 'running')),
    });
    const needle = sub.fromIngredient.toLowerCase();
    for (const tm of live) {
      if (tm.label.toLowerCase().includes(needle)) {
        await db.update(s.sessionTimers).set({ state: 'cancelled' }).where(eq(s.sessionTimers.id, tm.id));
        cancelledTimers++;
      }
    }
  }

  await db.insert(s.sessionEvents).values({
    sessionId: session.id,
    kind: 'replan',
    payload: {
      substitution: sub,
      rewrittenTaskOrders: result.rewrittenOrders,
      insertedPrep: result.insertedPrep.map((p) => p.label),
      invalidatedTimerOrders: result.invalidatedTimerOrders,
      cancelledTimers,
      announcedText: result.announcement,
      // NF5: when the community graph (not a model pass) supplied the swap's
      // ratio/technique, record it so replans are auditable by source.
      graphHit,
    },
  });
  await db
    .update(s.partnerSessions)
    .set({ substitutionsCount: session.substitutionsCount + 1, updatedAt: new Date() })
    .where(eq(s.partnerSessions.id, session.id));

  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  return c.json({
    announcement: result.announcement,
    rewritten: result.rewrittenOrders.length,
    rewrittenTaskOrders: result.rewrittenOrders,
    insertedPrep: result.insertedPrep.map((p) => p.label),
    invalidatedTimerOrders: result.invalidatedTimerOrders,
    cancelledTimers,
    replanGeneration: result.replanGeneration,
    tasks: tasks.map((t) => ({ id: `${t.sessionId}:${t.taskOrder}`, position: t.taskOrder, kind: t.kind, label: t.label, status: t.status })),
  }, 200);
});

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ── Vision path-check (FR-3.4): client-driven frame compare, process-only ──

/** NF1 "cook with the video" telemetry (new_features.md): the client reports
 *  sync usage + step replays so the KPI dashboards can measure the feature.
 *  Gated on the videoSync entitlement — free callers get a clean 402. */
partnerRoutes.post('/sessions/:id/video-events', validate(videoSyncEventSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].videoSync) {
    throw err.entitlementPlan('Synced video cooking requires Pro or higher');
  }
  const body = c.get('validated') as { recipeId: string; stepOrder?: number };
  if (body.recipeId !== session.recipeId) throw err.validation('recipeId does not match this session');
  if (body.stepOrder != null) {
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.stepReplayed, { recipeId: body.recipeId, stepOrder: body.stepOrder });
  } else {
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.videoSyncUsed, { recipeId: body.recipeId });
  }
  return c.json({ ok: true });
});

partnerRoutes.post('/sessions/:id/frame-check', validate(frameCheckSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');
  if (!session.cameraEnabled) throw err.validation('camera is disabled for this session');
  if (!c.env.GEMINI_API_KEY) throw err.provider('Vision check unavailable without GEMINI_API_KEY');
  // Free's vision trial is the first 2 of its 5 minutes — a spent trial blocks
  // the camera server-side rather than failing silently mid-cook.
  const frameTier = await resolveTier(db, user.id);
  await assertVisionEntitled(db, user.id, frameTier);

  const body = c.get('validated') as { frameBase64: string; stepOrder?: number };
  const active = await db.query.sessionTasks.findFirst({
    where: (t, { and, eq }) => and(eq(t.sessionId, session.id), eq(t.status, 'active')),
  });
  const targetOrder = body.stepOrder ?? active?.taskOrder;
  if (!targetOrder) throw err.conflict('No active step to check against');

  const step = await db.query.recipeSteps.findFirst({
    where: (st, { and, eq }) => and(eq(st.recipeId, session.recipeId), eq(st.stepOrder, targetOrder)),
  });

  // Read the recipe's source URL for the reference-video context hint. We
  // join via session.recipeId which is already known to be valid.
  const recipe = await db.query.recipes.findFirst({
    where: (r, { eq }) => eq(r.id, session.recipeId),
  });

  const { checkFrame } = await import('../lib/gemini');
  const verdict = await checkFrame(c.env.GEMINI_API_KEY, {
    frameBase64: body.frameBase64.replace(/^data:image\/\w+;base64,/, ''),
    stepLabel: active?.label?.slice(0, 300) ?? `step ${targetOrder}`,
    expectedState: step?.expectedState ?? null,
    // FR-3.4 + plain-requirement #3: when the recipe was imported from a
    // video, the per-step `referenceTimestampS` is the second in the source
    // video where this step starts. We pass it to the model so the comparison
    // becomes "user's frame vs. expected state vs. what the source video
    // looked like at step-start". A null means no reference video; the model
    // falls back to expected-state comparison only.
    referenceTimestampS: step?.referenceTimestampS != null ? Number(step.referenceTimestampS) : null,
    sourceUrl: recipe?.sourceUrl ?? null,
  }).catch((e) => {
    console.warn('[partner] frame check failed:', e instanceof Error ? e.message : e);
    throw err.provider('Frame check failed');
  });

  // Off-path nudges are logged WITHOUT the image (FR-3.13 frames never persist).
  if (!verdict.onPath && verdict.confidence >= 0.7) {
    await db.insert(s.sessionEvents).values({
      sessionId: session.id,
      kind: 'off_path_flag',
      payload: { stepOrder: targetOrder, observation: verdict.observation, confidence: verdict.confidence },
    });
  }
  return c.json(verdict);
});

// ── Own-recipe next-step intelligence (FR-3.6): infer what the cook should
// do next when they're improvising off a user-authored/freeform recipe.
// Entitlement-gated per §9.3 (ownRecipeIntelligence: AI Pro+ / Team / Enterprise).

partnerRoutes.post('/sessions/:id/next-step', validate(nextStepSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  if (session.state === 'ended') throw err.conflict('Session already ended');

  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].ownRecipeIntelligence) {
    throw err.entitlementPlan('Own-recipe next-step intelligence requires AI Pro+ or Team (§9.3)');
  }
  if (!c.env.GEMINI_API_KEY) throw err.provider('Next-step inference unavailable without GEMINI_API_KEY');

  const body = c.get('validated') as { userNote?: string; confirmed?: boolean };

  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, session.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });
  const tasks = await db.query.sessionTasks.findMany({
    where: (t, { eq }) => eq(t.sessionId, session.id),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const completedSteps = tasks
    .filter((t) => t.status === 'completed')
    .map((t) => `${t.taskOrder}. ${t.label}`);

  const { inferNextStep } = await import('../lib/gemini');
  const { applyNextStepSafety } = await import('../lib/nextStepSafety');
  const guess = await inferNextStep(c.env.GEMINI_API_KEY, {
    ingredients: ingredients.map((i) => [i.quantity != null ? `${i.quantity}${i.unit ?? ''}` : null, i.name].filter(Boolean).join(' ')).filter(Boolean) as string[],
    completedSteps,
    userNote: body.userNote,
    language: session.language,
  }).catch((e) => {
    console.warn('[partner] next-step failed:', e instanceof Error ? e.message : e);
    throw err.provider('Next-step inference failed — try again');
  });

  // Server-side safety net: enforce the confidence threshold for ask-first.
  // The model is prompted to set askFirst=true below ~0.6, but we enforce
  // it on the server too so a misbehaving model can't silently auto-guide.
  // Plain-requirement #3: "the intelligence part must guess the next
  // ingredients" — we still surface the guess, but require confirmation
  // when confidence is low.
  const safeGuess = applyNextStepSafety(guess);

  // FR-3.6: high-confidence guesses become inferred tasks on the list
  // (flagged inferred:true); low-confidence ones insert only after the
  // client confirms (ask-first).
  let insertedTaskOrder: number | null = null;
  if (!safeGuess.askFirst || body.confirmed) {
    const maxOrder = tasks.reduce((m, t) => Math.max(m, t.taskOrder), -1);
    const [row] = await db
      .insert(s.sessionTasks)
      .values({
        sessionId: session.id,
        taskOrder: maxOrder + 1,
        kind: 'process',
        label: safeGuess.guess,
        stepRef: null,
        dependsOn: tasks.length > 0 ? [maxOrder] : [],
        status: 'pending',
        payload: { inferred: true, confidence: safeGuess.confidence, reasoning: safeGuess.reasoning },
      })
      .returning({ taskOrder: s.sessionTasks.taskOrder });
    insertedTaskOrder = row?.taskOrder ?? null;
  }

  await db.insert(s.sessionEvents).values({
    sessionId: session.id,
    kind: 'question',
    payload: { event: 'next_step.inferred', guess: safeGuess.guess, confidence: safeGuess.confidence, reasoning: safeGuess.reasoning, askFirst: safeGuess.askFirst, insertedTaskOrder },
  });

  return c.json({ ...safeGuess, insertedTaskOrder });
});

partnerRoutes.post('/sessions/:id/events', validate(sessionEventSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const session = await ownedSession(db, c.req.param('id'), user.id);
  const body = c.get('validated') as { type: string; payload: Record<string, unknown> };

  const [row] = await db
    .insert(s.sessionEvents)
    .values({ sessionId: session.id, kind: body.type, payload: body.payload as never })
    .returning({ id: s.sessionEvents.id });

  // PRD §11 KPI events: barge-in measures "Session quality" (docs/12 §8) and
  // substitutions feed the replan-quality tile. Emitted at the durable audit
  // write so REST and LiveKit data-channel paths both land here.
  if (body.type === 'barge_in') {
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerBargeIn, { session_id: session.id });
  } else if (body.type === 'substitution') {
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.partnerSubstitution, { session_id: session.id });
  }
  return c.json({ id: row!.id }, 201);
});

partnerRoutes.get('/sessions', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const sessions = await db.query.partnerSessions.findMany({
    where: (p, { eq }) => eq(p.ownerId, user.id),
    orderBy: (p, { desc }) => [desc(p.startedAt ?? p.createdAt)],
    limit: 25,
  });
  return c.json({
    data: sessions.map((p) => ({
      id: p.id,
      recipeId: p.recipeId,
      title: null,
      startedAt: p.startedAt,
      minutesUsed: Number(p.minutesConsumed ?? 0),
      status: p.state,
      rating: (p.summary as { rating?: number } | null)?.rating ?? null,
    })),
    page: { nextCursor: null, hasMore: false },
  });
});

partnerRoutes.get('/minutes-balance', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // Pooled for Team (per-seat × seats, summed across members); personal
  // counters otherwise. `includedMinutes` is the per-seat figure so the client
  // can render "100/seat × 4 seats" instead of an unexplained total.
  const tier = await resolveTier(db, user.id);
  const budget = await resolvePartnerBudget(db, user.id, tier, c.get('workspaceId') ?? null);
  const included = PLANS[tier].partnerMinutesPerMonth;

  return c.json({
    plan: tier,
    includedMinutes: included,
    usedMinutes: budget.quotaUsed,
    addonMinutes: budget.addonMinutes,
    remainingMinutes: budget.quotaRemaining,
    totalMinutes: budget.quotaCap,
    pooled: budget.pooled,
    seats: budget.seats,
    // All three capture modes' projections, so the mode sheet can show real
    // minutes per option (changes.md §5) without a second round-trip.
    projections: {
      continuous: quotaProjection(budget, 'continuous').estimatedRealMinutesRemaining,
      phase_auto: quotaProjection(budget, 'phase_auto').estimatedRealMinutesRemaining,
      ondemand: quotaProjection(budget, 'ondemand').estimatedRealMinutesRemaining,
    },
    resetsAt: null,
    workspaceId: c.get('workspaceId') ?? null,
  });
});

// ── TTS synthesis (Sarvam Bulbul): text → spoken audio bytes ──

/**
 * POST /partner/tts — synthesize short spoken prompts via Sarvam Bulbul.
 * Body: { text (≤500 chars), language? (BCP-47, default hi-IN) }.
 * Language passthrough to Bulbul; entitlement mirrors the session language
 * gate (Free EN+HI only per PLANS[tier].aiVoiceLocales). Returns raw audio
 * bytes (audio/mpeg). Missing SARVAM_API_KEY fails closed with PROVIDER_ERROR.
 */
partnerRoutes.post('/tts', validate(z.object({ text: z.string().min(1).max(500), language: z.string().min(2).max(20).optional() })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.SARVAM_API_KEY) throw err.provider('Text-to-speech is not configured on this deployment');

  const body = c.get('validated') as { text: string; language?: string };
  const language = body.language ?? 'hi-IN';

  // Same gate style as POST /sessions (FR-9.2 / §9.6): Free-tier AI voice is
  // EN + HI only — enforce server-side so the client can't request voices
  // the plan doesn't cover.
  const tier = await resolveTier(db, user.id);
  const baseLang = language.split(/[-_]/)[0]!.toLowerCase();
  if (!PLANS[tier].aiVoiceLocales.includes(baseLang)) {
    throw err.entitlementPlan(`AI voice for '${language}' requires Pro or higher on this plan (Free: EN + HI)`);
  }

  // Premium voice-pack tier (PRD §8 ₹79/mo, docs/03 §3): ElevenLabs v3 is used
  // ONLY when the caller holds an ACTIVE priority_voice add-on purchase AND the
  // key is configured. Otherwise this stays on Sarvam Bulbul — the add-on
  // never hard-fails a session if the provider key is absent.
  let usePremium = false;
  if (c.env.ELEVENLABS_API_KEY?.trim()) {
    const pack = await db.query.addonPurchases.findFirst({
      where: (a, { and, eq }) => and(eq(a.userId, user.id), eq(a.addon, 'priority_voice'), eq(a.status, 'active')),
    });
    usePremium = Boolean(pack);
  }

  let audio: ArrayBuffer;
  let contentType = 'audio/mpeg';

  if (usePremium) {
    try {
      const { elevenLabsTts } = await import('../lib/elevenlabs');
      const out = await elevenLabsTts(c.env.ELEVENLABS_API_KEY!, body.text, language);
      audio = out.bytes;
      contentType = out.contentType;
      if (!audio || audio.byteLength === 0) throw new Error('elevenlabs empty');
      return new Response(audio as BodyInit, {
        status: 200,
        headers: { 'Content-Type': contentType, 'Content-Length': String(audio.byteLength), 'X-Tts-Provider': 'elevenlabs' },
      });
    } catch (e) {
      // Premium failed → degrade to Bulbul rather than dropping the reply.
      console.warn('[partner] premium tts failed, falling back to sarvam', e instanceof Error ? e.message : e);
    }
  }

  try {
    const res = await fetch('https://api.sarvam.ai/v1/text-to-speech', {
      method: 'POST',
      headers: { 'api-subscription-key': c.env.SARVAM_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: body.text, language, model: 'bulbul:v1' }),
    });
    if (!res.ok) throw new Error(`sarvam tts ${res.status}`);
    const ct = res.headers.get('Content-Type') ?? '';
    if (ct.includes('application/json')) {
      // Bulbul JSON envelope ({ audioContent base64 }) — decode to bytes.
      const data = (await res.json()) as { audioContent?: string; audio?: string; audios?: string[] };
      const b64 = data.audioContent ?? data.audio ?? data.audios?.[0];
      if (!b64) throw new Error('sarvam tts empty audio');
      const bin = atob(b64.replace(/^data:audio\/\w+;base64,/, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      audio = bytes.buffer as ArrayBuffer;
      contentType = 'audio/mpeg';
    } else {
      contentType = ct.includes('wav') ? 'audio/wav' : 'audio/mpeg';
      audio = await res.arrayBuffer();
    }
  } catch (e) {
    console.error('[partner] tts failed', e);
    throw err.provider('Text-to-speech failed — please retry');
  }
  if (!audio || audio.byteLength === 0) throw err.provider('Text-to-speech returned no audio');

  return new Response(audio as BodyInit, {
    status: 200,
    headers: { 'Content-Type': contentType, 'Content-Length': String(audio.byteLength) },
  });
});

// ── metering helpers ──
// Quota accounting lives in services/partnerMetering (burn-rate aware, Team
// pooling aware). These two thin readers remain because callers outside the
// route (ops dashboards, tests) read the raw counter columns.
export async function minutesUsed(db: DbClient, userId: string): Promise<number> {
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, userId), eq(u.periodKind, 'monthly')),
  });
  return Number(row?.partnerMinutesUsed ?? 0);
}

export async function addonMinutes(db: DbClient, userId: string): Promise<number> {
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, userId), eq(u.periodKind, 'monthly')),
  });
  return Number(row?.addonMinutesBalance ?? 0);
}