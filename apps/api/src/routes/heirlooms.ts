// Route domain: heirloom capture — NF2 "Grandma mode" (new_features.md §9.8).
// Flow: POST / (register, metered) → POST /:id/audio (R2 upload) → worker
// 'heirloom-process' (Sarvam STT → structured draft in the speaker's language)
// → user edits → POST /:id/confirm (creates a real recipe; audio attaches as
// recipe_media). Playback re-uses the voice-note HMAC token scheme; the R2 key
// resolves through the get_heirloom_audio_key() definer (RLS-safe).
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { signVoiceToken, verifyVoiceToken } from '../lib/mediaSign';
import { trackEvent } from '../lib/metrics';
import { PLANS, heirloomCreateSchema, heirloomConfirmSchema, ANALYTICS_EVENTS } from '@choply/shared';

export const heirloomRoutes = new Hono<{ Bindings: Env }>();

function toView(r: typeof s.heirloomRecordings.$inferSelect) {
  return {
    id: r.id,
    status: r.status,
    language: r.language,
    title: r.title,
    durationSec: r.durationSec,
    transcript: r.transcript,
    draft: r.draft,
    recipeId: r.recipeId,
    hasAudio: Boolean(r.mediaKey),
    errorMessage: r.errorMessage,
    createdAt: r.createdAt,
  };
}

async function ownedRecording(db: DbClient, id: string, userId: string) {
  const row = await db.query.heirloomRecordings.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, id), eq(r.userId, userId)),
  });
  if (!row) throw err.notFound('Recording not found');
  return row;
}

/** POST /heirlooms — register a recording (metered: heirloomRecordingsPerMonth). */
heirloomRoutes.post('/', idempotency(), validate(heirloomCreateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].heirloomRecordingsPerMonth;
  if (cap === 0) {
    throw err.entitlementPlan('Heirloom capture requires Pro or higher');
  }
  // Gate + increment atomically (§1.7); -1 = unlimited* skips the counter.
  await consumeQuota(db, user.id, 'heirloomCount', cap, 'monthly', 'pro');

  const body = c.get('validated') as { language: string; durationSec: number; title?: string };
  const [row] = await db.insert(s.heirloomRecordings).values({
    userId: user.id,
    status: 'transcribing',
    language: body.language,
    durationSec: body.durationSec,
    title: body.title ?? null,
    mediaKey: '',
  }).returning();
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.heirloomRecorded, {
    language: body.language, durationSec: body.durationSec,
  });
  return c.json({ id: row!.id, status: row!.status }, 201);
});

/** POST /heirlooms/:id/audio — upload the recording (audio/*, ≤ 25 MB). The
 *  RLS-own row was created in step 1; the upload attaches the bytes. */
heirloomRoutes.post('/:id/audio', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  if (row.mediaKey) throw err.conflict('Audio already uploaded for this recording');
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured on this deployment');

  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  if (!contentType.startsWith('audio/')) {
    throw err.validation('Expected an audio/* body', { body: ['Content-Type must be audio/*'] });
  }
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength === 0) throw err.validation('Empty audio body', { body: ['audio'] });
  if (raw.byteLength > 25 * 1024 * 1024) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Heirloom recordings are capped at 25 MB');
  }

  const key = `heirlooms/${user.id}/${row.id}`;
  await c.env.MEDIA_BUCKET.put(key, raw, { httpMetadata: { contentType } });
  await db.update(s.heirloomRecordings).set({ mediaKey: key, updatedAt: new Date() })
    .where(eq(s.heirloomRecordings.id, row.id));

  // Pipeline: transcribe → structure (worker). The workers runtime has no R2
  // binding, so the job fetches the bytes through the token-authenticated
  // public streamer; the HMAC token (15-min TTL) is minted now and travels in
  // the payload. If the token expires before the job runs, POST /:id/reprocess
  // re-mints and re-enqueues — the durable row is never lost.
  const playback = await enqueueHeirloomProcessing(c.env, row.id);
  return c.json({ id: row.id, status: 'transcribing', queued: playback.queued }, 202);
});

/** Mint a fresh playback token + enqueue heirloom-process (shared by upload
 *  and reprocess). */
async function enqueueHeirloomProcessing(env: Env, recordingId: string) {
  const signed = await signVoiceToken(env, recordingId);
  if (!signed) {
    return { queued: false, reason: 'media signing not configured' as const };
  }
  const audioPath = `/v1/public/heirloom/${recordingId}/audio`;
  const queued = await triggerTask(env, 'heirloom-process', {
    recordingId,
    audioPath,
    token: signed.token,
  });
  return { queued, audioPath, token: signed.token };
}

/** GET /heirlooms — the user's recordings, newest first. */
heirloomRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.heirloomRecordings.findMany({
    where: (r, { eq }) => eq(r.userId, user.id),
    orderBy: (r, { desc }) => [desc(r.createdAt)],
    limit: 50,
  });
  return c.json({ data: rows.map(toView) });
});

/** GET /heirlooms/:id — status + transcript + draft (pollable). */
heirloomRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  return c.json(toView(row));
});

/** POST /heirlooms/:id/confirm — user reviewed/edited the draft → create the
 *  real recipe. The original audio attaches as recipe_media ('audio' kind);
 *  vault sealing happens through the normal recipe vault flow afterwards. */
heirloomRoutes.post('/:id/confirm', idempotency(), validate(heirloomConfirmSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  if (row.status !== 'ready' && row.draft == null) {
    throw err.conflict(`Recording is not ready (status: ${row.status})`);
  }
  if (row.recipeId) throw err.conflict('This recording already created a recipe');

  const body = c.get('validated') as {
    title: string; body: Record<string, unknown>; language: string;
    servings?: number; cuisine?: string;
  };

  const [recipe] = await db.insert(s.recipes).values({
    ownerId: user.id,
    createdBy: user.id,
    sourceType: 'voice',
    sourceAttribution: { heirloomRecordingId: row.id } as never,
    title: body.title,
    titleSource: 'user',
    body: body.body as never,
    servings: body.servings != null ? String(body.servings) : null,
    cuisine: body.cuisine ?? null,
    language: body.language,
  }).returning({ id: s.recipes.id });

  await db.update(s.heirloomRecordings).set({ recipeId: recipe!.id, updatedAt: new Date() })
    .where(eq(s.heirloomRecordings.id, row.id));

  // Attach the original recording to the recipe so the recipe detail screen
  // can play "her voice" (recipe_media kind 'audio', R2-backed).
  if (row.mediaKey) {
    await db.insert(s.recipeMedia).values({
      recipeId: recipe!.id,
      kind: 'audio',
      r2Key: row.mediaKey,
    } as never);
  }

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.heirloomRecipeCreated, { language: body.language });
  return c.json({ recipeId: recipe!.id }, 201);
});

/** DELETE /heirlooms/:id — drop the row AND the R2 object (§7.1 minimization). */
heirloomRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  if (c.env.MEDIA_BUCKET && row.mediaKey) {
    await c.env.MEDIA_BUCKET.delete(row.mediaKey);
  }
  await db.delete(s.heirloomRecordings).where(eq(s.heirloomRecordings.id, row.id));
  return c.body(null, 204);
});

/** POST /heirlooms/:id/playback — mint a 15-min playback token (owner only). */
heirloomRoutes.post('/:id/playback', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured on this deployment');
  const signed = await signVoiceToken(c.env, row.id);
  if (!signed) throw err.provider('Media signing is not configured (set MEDIA_SIGNING_SECRET)');
  return c.json({
    url: `/v1/public/heirloom/${row.id}/audio?token=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt,
  });
});

/** POST /heirlooms/:id/reprocess — re-run the transcribe→structure pipeline
 *  (used after a failed/expired job run; idempotent). */
heirloomRoutes.post('/:id/reprocess', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await ownedRecording(db, c.req.param('id'), user.id);
  if (!row.mediaKey) throw err.conflict('Upload the audio first');
  const result = await enqueueHeirloomProcessing(c.env, row.id);
  if (!result.queued) throw err.provider(`Could not enqueue processing: ${result.reason ?? 'unknown'}`);
  await db.update(s.heirloomRecordings).set({ status: 'transcribing', errorMessage: null, updatedAt: new Date() })
    .where(eq(s.heirloomRecordings.id, row.id));
  return c.json({ id: row.id, status: 'transcribing' }, 202);
});

// ── Public (token-authenticated) streamer ──
export const heirloomPublicRoutes = new Hono<{ Bindings: Env }>();

/** GET /heirloom/:id/audio?token= — token IS the auth; the R2 key resolves via
 *  the security-definer function because this context has no RLS identity. */
heirloomPublicRoutes.get('/heirloom/:id/audio', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  if (!token || !(await verifyVoiceToken(c.env, id, token))) {
    throw err.forbidden('Playback token invalid or expired');
  }
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured');

  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.execute<{ get_heirloom_audio_key: string | null }>(
    sql`select get_heirloom_audio_key(${id}::uuid)`,
  );
  const mediaKey = rows[0]?.get_heirloom_audio_key ?? null;
  if (!mediaKey) throw err.notFound('Recording audio unavailable');

  const obj = await c.env.MEDIA_BUCKET.get(mediaKey);
  if (!obj) throw err.notFound('Recording audio unavailable');
  c.header('Content-Type', obj.httpMetadata?.contentType ?? 'audio/webm');
  c.header('Cache-Control', 'private, no-store');
  return c.body(obj.body);
});
