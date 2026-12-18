// Profile endpoints — public + private.

import { Hono } from 'hono';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { z } from 'zod';

export const profileRoutes = new Hono<{ Bindings: Env }>();

/** GET /profile — current profile. */
profileRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const [p] = await db
    .select()
    .from(s.profiles)
    .where(eq(s.profiles.id, user.id))
    .limit(1);
  if (!p) throw err.notFound('Profile not found');
  return c.json(p);
});

/** PATCH /profile — update display name, avatar URL, bio. */
profileRoutes.patch('/', validate(z.object({
  displayName: z.string().min(1).max(80).optional(),
  avatarUrl: z.string().url().max(500).optional(),
  bio: z.string().max(500).optional(),
})), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { displayName?: string; avatarUrl?: string; bio?: string };
  const [p] = await db
    .update(s.profiles)
    .set({
      ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      ...(body.avatarUrl !== undefined ? { avatarUrl: body.avatarUrl } : {}),
      ...(body.bio !== undefined ? { bio: body.bio } : {}),
      updatedAt: new Date(),
    })
    .where(eq(s.profiles.id, user.id))
    // Return only the editable, non-sensitive columns: the row also holds the
    // account email, which no profile response should echo back.
    .returning({
      id: s.profiles.id,
      displayName: s.profiles.displayName,
      avatarUrl: s.profiles.avatarUrl,
      bio: s.profiles.bio,
      updatedAt: s.profiles.updatedAt,
    });
  return c.json(p);
});

/** GET /profile/:id — public profile (for community post authors, workspace members). */
profileRoutes.get('/:id', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const [p] = await db
    .select({ id: s.profiles.id, displayName: s.profiles.displayName, avatarUrl: s.profiles.avatarUrl, bio: s.profiles.bio, cookedCount: sql<number>`coalesce((select count(*) from memories where owner_id = profiles.id and kind = 'cook_event'), 0)::int` })
    .from(s.profiles)
    .where(eq(s.profiles.id, id))
    .limit(1);
  if (!p) throw err.notFound('Profile not found');
  return c.json(p);
});
