// Route domain: inbox & devices (API spec §2.11).
import { Hono } from 'hono';
import { eq, and, sql } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import {
  pageEnvelope, registerDeviceSchema,
} from '@choply/shared';
import { getCopyForType } from '../services/notificationTemplates';
import { err } from '../middleware/errors';
import { validate } from '../middleware/validate';

export const inboxRoutes = new Hono<{ Bindings: Env }>();

/** GET /inbox — unified inbox with deep-link payloads. */
inboxRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const unread = c.req.query('unread') === 'true';
  const rows = await db.query.inboxItems.findMany({
    where: (i, { and, eq, isNull }) => {
      const conds = [eq(i.userId, user.id)];
      if (unread) conds.push(isNull(i.readAt));
      return and(...conds);
    },
    orderBy: (i, { desc }) => [desc(i.createdAt)],
    limit: 25,
  });

  return c.json(
    pageEnvelope(
      rows.map((r) => {
        // docs/06 §2.11: title/body are human-readable — derive from the same
        // notification templates push uses, so inbox and push never disagree.
        const copy = getCopyForType(r.type);
        const payload = (r.payload ?? {}) as { recipeTitle?: string; workspaceName?: string };
        const fill = (text: string): string => text
          .replace('{recipeTitle}', payload.recipeTitle ?? '')
          .replace('{workspaceName}', payload.workspaceName ?? '');
        return ({
        id: r.id,
        kind: r.type,
        title: fill(copy.title),
        body: fill(copy.body),
        payload: r.payload,
        readAt: r.readAt?.toISOString() ?? null,
        createdAt: r.createdAt,
        });
      }),
      null,
    ),
  );
});

inboxRoutes.post('/:id/read', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  await db
    .update(s.inboxItems)
    .set({ readAt: new Date() })
    .where(and(eq(s.inboxItems.id, c.req.param('id')), eq(s.inboxItems.userId, user.id)));
  return c.body(null, 204);
});

inboxRoutes.post('/read-all', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await db.update(s.inboxItems).set({ readAt: new Date() }).where(eq(s.inboxItems.userId, user.id));
  return c.body(null, 204);
});

/** POST /devices — push token registration (idempotent per token). */
inboxRoutes.post('/devices', validate(registerDeviceSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { expoPushToken: string; platform?: string; deviceName?: string; locale?: string };
  if (!body.expoPushToken) throw err.validation('expoPushToken required');

  const existing = await db.query.devices.findFirst({
    where: (d, { and, eq }) => and(eq(d.userId, user.id), eq(d.expoPushToken, body.expoPushToken!)),
  });
  if (existing) return c.json({ deviceId: existing.id });

  const [row] = await db
    .insert(s.devices)
    .values({
      userId: user.id,
      platform: body.platform ?? 'ios',
      expoPushToken: body.expoPushToken,
    })
    .returning({ id: s.devices.id });
  return c.json({ deviceId: row!.id }, 201);
});

inboxRoutes.delete('/devices/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const device = await db.query.devices.findFirst({
    where: (d, { and, eq }) => and(eq(d.id, c.req.param('id')), eq(d.userId, user.id)),
    columns: { id: true },
  });
  if (!device) return c.body(null, 204);
  await db.delete(s.devices).where(and(eq(s.devices.id, device.id), eq(s.devices.userId, user.id)));
  // Revoking a device must revoke what it could READ, not just its push
  // token: drop this cook's sealed E2E key envelopes for that device, or a
  // lost phone keeps opening every message it already holds a key for.
  // Remaining devices keep their envelopes; rotation on the next member
  // change mints a fresh key for the rest.
  await db.execute(sql`
    delete from e2e_conversation_keys
    where user_id = ${user.id}::uuid and device_id = (
      select device_id from e2e_keys where user_id = ${user.id}::uuid
        and device_id = ${c.req.param('id')}
    )
  `);
  return c.body(null, 204);
});