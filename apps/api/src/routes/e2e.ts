// Route domain: community E2E key exchange.
//
// The server is a dumb, authenticated mailbox for PUBLIC keys and SEALED
// blobs. It can never read a conversation key or a message:
//
//   POST /e2e/devices            publish THIS device's public keys
//   GET  /e2e/devices?userIds=a,b public keys of the given cooks' devices
//   POST /e2e/keys/grant         hand a sealed conversation key to a device
//   GET  /e2e/keys/:channelId    MY sealed conversation keys for a channel
//   POST /e2e/keys/:channelId/rotate   drop a member's envelopes (removal)
//
// Sealing is libsodium crypto_box_seal(conversationKey, deviceBoxPublicKey),
// done on the client; `grant_conversation_key` and `revoke_conversation_keys`
// enforce channel membership server-side under RLS.
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { registerE2eDeviceSchema, grantConversationKeySchema } from '@choply/shared';

export const e2eRoutes = new Hono<{ Bindings: Env }>();

const MAX_DEVICES_PER_USER = 10;
const MAX_DEVICE_IDS = 50;

/** Register or rotate one device's public keys for the caller. */
e2eRoutes.post('/e2e/devices', validate(registerE2eDeviceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { deviceId: string; boxPublicKey: string; signPublicKey: string };

  // A cook who reinstalls keeps piling up device rows that can never decrypt
  // anything again; cap the roster instead of letting it grow unbounded.
  const existing = await db.query.e2eKeys.findMany({
    where: (k, { eq }) => eq(k.userId, user.id),
    columns: { deviceId: true },
  });
  const known = existing.some((d) => d.deviceId === body.deviceId);
  if (!known && existing.length >= MAX_DEVICES_PER_USER) {
    throw err.validation(`At most ${MAX_DEVICES_PER_USER} devices per cook`, { deviceId: ['limit reached'] });
  }

  await db
    .insert(s.e2eKeys)
    .values({
      userId: user.id,
      deviceId: body.deviceId,
      boxPublicKey: body.boxPublicKey,
      signPublicKey: body.signPublicKey,
    })
    .onConflictDoUpdate({
      target: [s.e2eKeys.userId, s.e2eKeys.deviceId],
      set: { boxPublicKey: body.boxPublicKey, signPublicKey: body.signPublicKey },
    });
  return c.json({ ok: true, deviceId: body.deviceId });
});

/** Public keys of the given cooks' devices (comma-separated ids). */
e2eRoutes.get('/e2e/devices', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const raw = (c.req.query('userIds') ?? '').split(',').map((v) => v.trim()).filter(Boolean);
  const ids = [...new Set(raw)].slice(0, MAX_DEVICE_IDS);
  if (ids.length === 0) return c.json({ data: [] });
  const rows = await db.query.e2eKeys.findMany({
    where: (k, { inArray }) => inArray(k.userId, ids),
    columns: { userId: true, deviceId: true, boxPublicKey: true, signPublicKey: true },
  });
  return c.json({ data: rows });
});

/** Seal one conversation key to one member device (client did the sealing). */
e2eRoutes.post('/e2e/keys/grant', validate(grantConversationKeySchema), async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    channelId: string; userId: string; deviceId: string; sealedKey: string;
    authorDeviceId?: string; generation?: number;
  };
  // The definer function checks the caller can view the channel; RLS alone
  // cannot express "write a row for another user's device".
  await db.execute(sql`select grant_conversation_key(
    ${body.channelId}::uuid,
    ${body.userId}::uuid,
    ${body.deviceId},
    ${body.sealedKey},
    ${body.authorDeviceId ?? null},
    ${body.generation ?? 1}::integer
  )`);
  return c.json({ ok: true });
});

/** The caller's OWN sealed conversation keys for a channel (all devices). */
e2eRoutes.get('/e2e/keys/:channelId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channelId = c.req.param('channelId');
  const rows = await db.query.e2eConversationKeys.findMany({
    where: (k, { and, eq }) => and(eq(k.channelId, channelId), eq(k.userId, user.id)),
    columns: { deviceId: true, sealedKey: true, authorDeviceId: true, generation: true },
    orderBy: (k, { desc }) => [desc(k.generation)],
  });
  return c.json({ data: rows });
});

/** GET /e2e/my-devices — this cook's devices (the device list screen).
 *
 *  Public keys only, never a private key or a sealed envelope: the list exists
 *  so a cook can spot a device they no longer have and revoke it. */
e2eRoutes.get('/e2e/my-devices', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.e2eKeys.findMany({
    where: (k, { eq }) => eq(k.userId, user.id),
    columns: { deviceId: true, createdAt: true },
    orderBy: (k, { desc }) => [desc(k.createdAt)],
  });
  const thisDevice = (c.req.header('X-Device-Id') ?? '').trim();
  return c.json({ data: rows.map((r) => ({ deviceId: r.deviceId, createdAt: r.createdAt.toISOString(), current: r.deviceId === thisDevice })) });
});

/** DELETE /e2e/my-devices/:deviceId — revoke a device.
 *
 *  Removes its published public keys AND every sealed conversation key for it,
 *  so the device can no longer open anything. The messages it already decrypted
 *  are out of reach (they are on the device); rotation on the next member
 *  change protects what is written afterwards. */
e2eRoutes.delete('/e2e/my-devices/:deviceId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const deviceId = c.req.param('deviceId');
  if (!deviceId || deviceId.length > 200) throw err.validation('deviceId is required', { deviceId: ['required'] });
  await db.delete(s.e2eConversationKeys)
    .where(sql`user_id = ${user.id}::uuid and device_id = ${deviceId}`);
  await db.delete(s.e2eKeys)
    .where(sql`user_id = ${user.id}::uuid and device_id = ${deviceId}`);
  return c.json({ ok: true, deviceId });
});

/** Member removal: delete that member's envelopes so a rotated key can be
 *  re-sealed to the remaining devices. Moderators/owners only. */
e2eRoutes.post('/e2e/keys/:channelId/rotate', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = await c.req.json().catch(() => ({})) as { userId?: string };
  if (!body.userId) throw err.validation('userId is required', { userId: ['required'] });
  await db.execute(sql`select revoke_conversation_keys(${c.req.param('channelId')}::uuid, ${body.userId}::uuid)`);
  return c.json({ ok: true });
});
