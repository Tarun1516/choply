// Route domain: voice notes (FR-1.6 playback + "delete audio only").
// Authed surface under /v1/voice-notes (owner-scoped; RLS is the final layer);
// the public streamer rides under /v1/public/voice/:tokenPath — its auth IS
// the HMAC playback token (docs/06 §5.4: signed media URLs expire ≤15 min).
import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { voiceNotes } from '@choply/db';
import { err } from '../middleware/errors';
import { signVoiceToken, verifyVoiceToken } from '../lib/mediaSign';

export const voiceRoutes = new Hono<{ Bindings: Env }>();

async function ownedNote(db: DbClient, id: string, userId: string) {
  const note = await db.query.voiceNotes.findFirst({
    where: (v, { and, eq }) => and(eq(v.id, id), eq(v.ownerId, userId)),
  });
  if (!note) throw err.notFound('Voice note not found');
  return note;
}

/** POST /voice-notes/:id/playback — mint a 15-min playback token (FR-1.6). */
voiceRoutes.post('/:id/playback', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const note = await ownedNote(db, c.req.param('id'), user.id);

  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured on this deployment');
  const signed = await signVoiceToken(c.env, note.id);
  if (!signed) throw err.provider('Media signing is not configured (set MEDIA_SIGNING_SECRET)');

  return c.json({
    url: `/v1/public/voice/${note.id}/audio?token=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt,
    transcript: note.transcript,
    locale: note.locale,
    durationS: note.durationS ? Number(note.durationS) : null,
    sttProvider: note.sttProvider,
  });
});

/** GET /voice-notes/:id — metadata for the recipe detail player. */
voiceRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const note = await ownedNote(db, c.req.param('id'), user.id);
  return c.json({
    id: note.id,
    transcript: note.transcript,
    locale: note.locale,
    durationS: note.durationS ? Number(note.durationS) : null,
    sttProvider: note.sttProvider,
    hasAudio: Boolean(note.r2Key),
    createdAt: note.createdAt.toISOString(),
  });
});

/**
 * DELETE /voice-notes/:id/audio — FR-1.6 "delete audio only": drop the R2
 * object and blank the key; the transcript (structured text) persists so the
 * recipe keeps working. §7.1 data minimization default.
 */
voiceRoutes.delete('/:id/audio', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const note = await ownedNote(db, c.req.param('id'), user.id);
  if (c.env.MEDIA_BUCKET && note.r2Key) {
    await c.env.MEDIA_BUCKET.delete(note.r2Key);
    await db.update(voiceNotes).set({ r2Key: '' }).where(eq(voiceNotes.id, note.id));
  }
  return c.body(null, 204);
});

// ── Public (token-authenticated) streamer ──

export const voicePublicRoutes = new Hono<{ Bindings: Env }>();

/** GET /voice/:id/audio?token= — stream the clip. Token IS the auth. */
voicePublicRoutes.get('/voice/:id/audio', async (c) => {
  const id = c.req.param('id');
  const token = c.req.query('token') ?? '';
  if (!token || !(await verifyVoiceToken(c.env, id, token))) {
    throw err.forbidden('Playback token invalid or expired');
  }
  if (!c.env.MEDIA_BUCKET) throw err.provider('Media storage is not configured');

  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  // Public context has no RLS identity → resolve the key through the
  // security-definer function (mirrors get_shared_recipe's pattern).
  const rows = await db.execute<{ get_voice_audio_key: string | null }>(
    sql`select get_voice_audio_key(${id}::uuid)`,
  );
  const r2Key = rows[0]?.get_voice_audio_key ?? null;
  if (!r2Key) throw err.notFound('Voice audio unavailable');

  const obj = await c.env.MEDIA_BUCKET.get(r2Key);
  if (!obj) throw err.notFound('Voice audio unavailable');
  const type = obj.httpMetadata?.contentType ?? 'application/octet-stream';
  c.header('Content-Type', type);
  c.header('Cache-Control', 'private, no-store');
  c.header('Accept-Ranges', 'bytes');
  return c.body(obj.body);
});
