// Route domain: community substitution graph (NF5, new_features.md §9.8).
// Crowd-sourced "what instead of X" knowledge. The replan engine queries
// lookupForPair() BEFORE any LLM pass; hits are cheaper, deterministic, and
// logged to session_events with their source. Browsing active rows is free;
// /lookup is daily-metered for the free tier (substitutionLookupsPerDay) and
// contributing requires a paid plan (substitutionContribute).
import { Hono } from 'hono';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { trackEvent } from '../lib/metrics';
import { PLANS, substitutionContributeSchema, substitutionStatusSchema, ANALYTICS_EVENTS } from '@choply/shared';

export const substitutionRoutes = new Hono<{ Bindings: Env }>();

export function normalizeKey(raw: string): string {
  return raw.toLowerCase().trim().replace(/\s+/g, '_').slice(0, 120);
}

function toView(r: typeof s.substitutions.$inferSelect) {
  return {
    id: r.id,
    fromKey: r.fromKey,
    toKey: r.toKey,
    ratioText: r.ratioText,
    techniqueDelta: r.techniqueDelta,
    flavorNote: r.flavorNote,
    source: r.source,
    status: r.status,
    useCount: r.useCount,
    upvotes: r.upvotes,
    createdAt: r.createdAt,
  };
}

/**
 * Graph lookup used by the replan engine (partner.ts) BEFORE the LLM pass.
 * Returns the active curated/community row for the exact pair, if any.
 */
export async function lookupForPair(
  db: DbClient,
  fromRaw: string,
  toRaw: string,
): Promise<typeof s.substitutions.$inferSelect | null> {
  const from = normalizeKey(fromRaw);
  const to = normalizeKey(toRaw);
  if (!from || !to) return null;
  const row = await db.query.substitutions.findFirst({
    where: (sub, { and, eq }) => and(
      eq(sub.fromKey, from),
      eq(sub.toKey, to),
      eq(sub.status, 'active'),
    ),
    orderBy: (sub, { desc }) => [desc(sub.useCount)],
  });
  return row ?? null;
}

/** GET /substitutions?from=&q= — browse the active graph (free, capped page). */
substitutionRoutes.get('/', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const from = c.req.query('from');
  const q = c.req.query('q');
  const rows = await db.query.substitutions.findMany({
    where: (sub, { and, eq, ilike }) => {
      const conds = [eq(sub.status, 'active')];
      if (from) conds.push(eq(sub.fromKey, normalizeKey(from)));
      if (q) conds.push(ilike(sub.fromKey, `%${normalizeKey(q)}%`));
      return and(...conds);
    },
    orderBy: (sub, { desc }) => [desc(sub.useCount), desc(sub.upvotes)],
    limit: 25,
  });
  return c.json({ data: rows.map(toView) });
});

/** GET /substitutions/lookup?from=&to= — metered exact-pair lookup.
 *  Free tier: substitutionLookupsPerDay (10/day); paid: unlimited*. */
substitutionRoutes.get('/lookup', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!from || !to) throw err.validation('from and to are required', { from: ['required'], to: ['required'] });

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].substitutionLookupsPerDay;
  // Gate + increment atomically (§1.7): -1 = unlimited* skips the counter.
  await consumeQuota(db, user.id, 'substitutionLookupsCount', cap, 'daily', 'pro');

  const row = await lookupForPair(db, from, to);
  if (row) {
    await db.update(s.substitutions).set({ useCount: row.useCount + 1 }).where(eq(s.substitutions.id, row.id));
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.substitutionGraphHit, {
      fromKey: row.fromKey, toKey: row.toKey,
    });
  }
  return c.json({ hit: Boolean(row), substitution: row ? toView(row) : null });
});

/** POST /substitutions — contribute (paid gate). Upserts on the (from,to) pair:
 *  a re-contribution refreshes the body instead of forking the entry. New
 *  community rows land as 'pending' until a curator approves them. */
substitutionRoutes.post('/', idempotency(), validate(substitutionContributeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].substitutionContribute) {
    throw err.entitlementPlan('Contributing to the substitution graph requires Pro or higher');
  }

  const body = c.get('validated') as {
    fromKey: string; toKey: string; ratioText?: string; techniqueDelta?: string; flavorNote?: string;
  };
  const from = normalizeKey(body.fromKey);
  const to = normalizeKey(body.toKey);
  if (from === to) throw err.validation('from and to must differ');

  const existing = await db.query.substitutions.findFirst({
    where: (sub, { and, eq }) => and(eq(sub.fromKey, from), eq(sub.toKey, to)),
  });

  if (existing) {
    const [row] = await db.update(s.substitutions).set({
      ratioText: body.ratioText ?? existing.ratioText,
      techniqueDelta: body.techniqueDelta ?? existing.techniqueDelta,
      flavorNote: body.flavorNote ?? existing.flavorNote,
      source: existing.source === 'curated' ? 'curated' : 'community',
      updatedAt: new Date(),
    }).where(eq(s.substitutions.id, existing.id)).returning();
    trackEvent(c.env, user.id, ANALYTICS_EVENTS.substitutionContributed, { source: 'community' });
    return c.json(toView(row!), 200);
  }

  const [row] = await db.insert(s.substitutions).values({
    fromKey: from,
    toKey: to,
    ratioText: body.ratioText ?? null,
    techniqueDelta: body.techniqueDelta ?? null,
    flavorNote: body.flavorNote ?? null,
    source: 'community',
    status: 'pending',
    submittedBy: user.id,
  }).returning();
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.substitutionContributed, { source: 'community' });
  return c.json(toView(row!), 201);
});

/** POST /substitutions/:id/vote — idempotent upvote. */
substitutionRoutes.post('/:id/vote', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const sub = await db.query.substitutions.findFirst({ where: (r, { eq }) => eq(r.id, id) });
  if (!sub) throw err.notFound('Substitution not found');

  const inserted = await db.insert(s.substitutionVotes).values({ substitutionId: id, userId: user.id })
    .onConflictDoNothing()
    .returning({ substitutionId: s.substitutionVotes.substitutionId });
  if (inserted.length > 0) {
    await db.update(s.substitutions).set({ upvotes: sub.upvotes + 1 }).where(eq(s.substitutions.id, id));
  }
  const [fresh] = await db.select({ upvotes: s.substitutions.upvotes }).from(s.substitutions).where(eq(s.substitutions.id, id));
  return c.json({ id, upvotes: fresh?.upvotes ?? sub.upvotes });
});

/** PATCH /substitutions/:id/status — curation (trust console). Auth IS the
 *  moderation bearer key (FR-12.4 pattern — no user JWT: curators are not
 *  in-app accounts). */
substitutionRoutes.patch('/:id/status', validate(substitutionStatusSchema), async (c) => {
  const expected = c.env.MODERATION_API_KEY;
  if (!expected || c.req.header('Authorization') !== `Bearer ${expected}`) {
    throw err.forbidden('Curation requires the moderation console');
  }
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const body = c.get('validated') as { status: 'active' | 'pending' | 'rejected' };
  const [row] = await db.update(s.substitutions).set({ status: body.status, updatedAt: new Date() })
    .where(eq(s.substitutions.id, id)).returning();
  if (!row) throw err.notFound('Substitution not found');
  return c.json(toView(row));
});
