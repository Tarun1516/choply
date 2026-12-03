// Route domain: memory (F11) — browse, semantic recall (pgvector), edit,
// wipe. Retention is enforced per plan (memoryRetentionDays, PRD §9.6).
import { Hono } from 'hono';
import { eq, and, inArray, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { trackEvent } from '../lib/metrics';
import { RECALL_WEIGHTS } from '@choply/ai';
import {
  recallSchema, wipeMemorySchema, memoryRetentionCutoff, pageEnvelope, memoryPatchSchema, memoryCreateSchema, ANALYTICS_EVENTS,
} from '@choply/shared';

export const memoryRoutes = new Hono<{ Bindings: Env }>();

function toView(m: typeof s.memories.$inferSelect) {
  const structured = m.structured as { recipeId?: string; cookedAt?: string; source?: string; category?: string; pinned?: boolean } | null;
  return {
    id: m.id,
    category: structured?.category ?? m.kind,
    text: m.content,
    recipeId: structured?.recipeId ?? null,
    cookedAt: structured?.cookedAt ?? m.occurredAt,
    source: structured?.source ?? ('manual' as const),
    // Explicit pin state for the mobile pin toggle (POST /:id/pin flips
    // structured.pinned). Defaults to false for rows sealed before pinning.
    pinned: structured?.pinned ?? false,
    createdAt: m.createdAt,
  };
}

/** GET /memories — browse with retention tombstones beyond the plan window. */
memoryRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const cutoff = memoryRetentionCutoff(tier);
  const category = c.req.query('category');

  const rows = await db.query.memories.findMany({
    where: (m, { and, eq }) => {
      const conds = [eq(m.ownerId, user.id)];
      if (category) conds.push(eq(m.kind, category));
      return and(...conds);
    },
    orderBy: (m, { desc }) => [desc(m.occurredAt)],
    limit: 25,
  });

  const data = rows.map((m) => {
    if (cutoff && m.occurredAt < cutoff) {
      return { id: m.id, tombstone: true, category: m.kind, text: null, recipeId: null, cookedAt: m.occurredAt, source: null, pinned: false, createdAt: m.createdAt };
    }
    return toView(m);
  });
  return c.json(pageEnvelope(data as never[], null));
});

/** POST /memories/recall — semantic recall via pgvector (FR-11.2).
 *  When GEMINI_API_KEY is set, the query is embedded and ranked with
 *  cosine similarity over memories.embedding (HNSW), blended with lexical
 *  overlap + recency + exact-ingredient + frequency per docs/09 §8.2.
 *  Without a key the route degrades to pure lexical. */
memoryRoutes.post('/recall', validate(recallSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { query: string; limit?: number };
  const limit = body.limit ?? 5;

  const tier = await resolveTier(db, user.id);
  const cutoff = memoryRetentionCutoff(tier);

  // Candidate pool: retention-filtered rows for this owner.
  const rows = await db.query.memories.findMany({
    where: (m, { and, eq, gte }) => {
      const conds = [eq(m.ownerId, user.id)];
      if (cutoff) conds.push(gte(m.occurredAt, cutoff));
      return and(...conds);
    },
    orderBy: (m, { desc }) => [desc(m.occurredAt)],
    limit: Math.max(limit * 8, 40),
  });

  // Semantic channel: embed the query and cosine-rank against stored vectors.
  // Two paths, one contract:
  //   (a) **pgvector SQL path** (B11.1) — when `PGVECTOR_ENABLED` is set AND the
  //       caller has a Gemini key AND any row has an embedding, we ask Postgres
  //       to do the cosine ranking with `<=>` against a vector literal and let
  //       HNSW do the heavy lifting. This is the production path.
  //   (b) **JS cosine fallback** — when pgvector isn't enabled, we pull the
  //       candidate rows and rank them in-app. Same weights, same output
  //       contract, ~10× slower for >10k rows.
  let queryVec: number[] | null = null;
  let pgvectorRows: Array<{ id: string; distance: number }> | null = null;
  const usePgvector =
    !!c.env.PGVECTOR_ENABLED &&
    !!c.env.GEMINI_API_KEY &&
    rows.some((m) => m.embedding != null);

  if (usePgvector) {
    try {
      const { embedQuery } = await import('../lib/embeddings');
      const apiKey = c.env.GEMINI_API_KEY as string; // narrowed by usePgvector above
      queryVec = await embedQuery(apiKey, body.query);
      if (queryVec) {
        // pgvector `<=>` returns cosine DISTANCE (1 - similarity). Cast to
        // ::vector with the same dimensionality as the schema (3072 for
        // gemini-embedding-001). The user_id + retention filter happens in
        // the WHERE clause — RLS still guards the row visibility.
        const vecLiteral = `[${queryVec.join(',')}]`;
        const result = await db.execute(sql`
          SELECT id, (embedding <=> ${vecLiteral}::vector) AS distance
          FROM memories
          WHERE owner_id = ${user.id}::uuid
            AND embedding IS NOT NULL
            ${cutoff ? sql`AND occurred_at >= ${cutoff}::timestamptz` : sql``}
          ORDER BY embedding <=> ${vecLiteral}::vector
          LIMIT ${Math.max(limit * 4, 20)}
        ` as never);
        // Drizzle's execute() returns { rows: Array<Record<string, unknown>> }
        pgvectorRows = ((result as { rows?: Array<{ id: string; distance: number }> }).rows ?? [])
          .map((r) => ({ id: String(r.id), distance: Number(r.distance) }));
      }
    } catch (e) {
      console.warn('[memory] pgvector recall failed, falling back to JS cosine:', e instanceof Error ? e.message : e);
      pgvectorRows = null;
    }
  }

  if (!pgvectorRows && !queryVec && c.env.GEMINI_API_KEY && rows.some((m) => m.embedding != null)) {
    // Non-pgvector path — embed the query in JS anyway and rank in-app.
    try {
      const { embedQuery } = await import('../lib/embeddings');
      queryVec = await embedQuery(c.env.GEMINI_API_KEY, body.query);
    } catch (e) {
      console.warn('[memory] query embedding failed:', e instanceof Error ? e.message : e);
    }
  }

  // When pgvector gave us a pre-ranked candidate list, narrow `rows` to that
  // ordering. Otherwise we keep the full pool and rank in-app below.
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const orderedRows = pgvectorRows
    ? pgvectorRows.map((p) => rowById.get(p.id)).filter((r): r is (typeof rows)[number] => Boolean(r))
    : rows;
  // Distance→similarity for the pgvector branch: 1 - distance.
  const pgvecSimById = new Map<string, number>(
    pgvectorRows?.map((p) => [p.id, Math.max(0, 1 - p.distance)]) ?? [],
  );

  // Exact-ingredient boost: pull ingredient names from structured body when
  // the user names a specific ingredient ("that thing with spinach and paneer").
  const queryIngredients = new Set(
    body.query
      .toLowerCase()
      .split(/\W+/)
      .filter((w) => w.length > 3),
  );

  // Frequency count: how often the same recipe name appears in memory.
  const freqCount = new Map<string, number>();
  for (const r of rows) {
    const title = (r.structured as { title?: string } | null)?.title;
    if (title) freqCount.set(title, (freqCount.get(title) ?? 0) + 1);
  }

  const now = Date.now();
      const tokens = new Set(body.query.toLowerCase().split(/\W+/).filter(Boolean));
      const scored = orderedRows
        .map((m) => {
          const hay = `${m.content} ${JSON.stringify(m.structured ?? '')}`.toLowerCase();
          const overlap = tokens.size === 0 ? 0 : [...tokens].filter((t) => hay.includes(t)).length / tokens.size;
          let semantic = 0;
          let hasSemanticSignal = false;
          // Prefer pgvector's pre-computed similarity when available (B11.1).
          if (pgvectorRows) {
            semantic = pgvecSimById.get(m.id) ?? 0;
            hasSemanticSignal = pgvecSimById.has(m.id);
          } else if (queryVec && m.embedding != null) {
            semantic = cosine(queryVec, m.embedding as unknown as number[]);
            hasSemanticSignal = true;
          }
      const ageDays = (now - m.occurredAt.getTime()) / 86_400_000;
      const recencyBoost = Math.exp(-ageDays / 365); // decays over a year
      const struct = m.structured as { ingredients?: string[]; title?: string } | null;
      const exactIngredient =
        struct?.ingredients && struct.ingredients.length > 0
          ? struct.ingredients.filter((i) => queryIngredients.has(String(i).toLowerCase())).length / struct.ingredients.length
          : 0;
      const title = struct?.title;
      const frequency = title ? Math.min(1, (freqCount.get(title) ?? 0) / 5) : 0;
      // docs/09 §8.2 weights (with recency ceiling at 0.05). M-F11.2: when
      // NO embedding signal exists for a row (no pgvector, no vectors at
      // all), lexical overlap takes the semantic slot so keyword queries
      // rank by words instead of pure recency.
      const semanticTerm = hasSemanticSignal ? semantic : overlap;
      return {
        m,
        score: RECALL_WEIGHTS.semantic * semanticTerm + RECALL_WEIGHTS.recency * recencyBoost + RECALL_WEIGHTS.frequency * frequency + RECALL_WEIGHTS.exact * exactIngredient,
        // FR-11.3 "why I suggested this": per-signal breakdown surfaced to the
        // UI as chips instead of an opaque score.
        parts: {
          semanticTerm,
          recencyBoost,
          frequency,
          exactIngredient,
          matchedIngredients: (struct?.ingredients ?? [])
            .map(String)
            .filter((i) => queryIngredients.has(i.toLowerCase()))
            .slice(0, 5),
          hasSemanticSignal,
        },
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.memoryRecall, { succeeded: scored.length > 0, candidates: scored.length });

  return c.json({
    candidates: scored.map(({ m, score, parts }) => {
      const structured = m.structured as { recipeId?: string; title?: string } | null;
      return {
        memoryId: m.id,
        recipeId: structured?.recipeId ?? null,
        title: structured?.title ?? null,
        cookedAt: m.occurredAt,
        snippet: m.content.slice(0, 160),
        score: Number(score.toFixed(4)),
        // FR-11.3: human-legible match reasons for the "why this" chips.
        matchedOn: {
          semantic: Number(parts.semanticTerm.toFixed(3)),
          recency: Number(parts.recencyBoost.toFixed(3)),
          frequency: Number(parts.frequency.toFixed(3)),
          ingredientOverlap: Number(parts.exactIngredient.toFixed(3)),
        },
        matchedIngredients: parts.matchedIngredients,
      };
    }),
  });
});

function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/** POST /memories/:id/pin — explicit pinning (CONTEXT §Memory): overrides
 *  automatic exclusions only — NEVER plan retention bounds or hard deletion.
 *  Rating is the light form; pinning is the explicit form for items that
 *  can't be rated. */
memoryRoutes.post('/:id/pin', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const m = await db.query.memories.findFirst({
    where: (mem, { and, eq }) => and(eq(mem.id, c.req.param('id')), eq(mem.ownerId, user.id)),
  });
  if (!m) throw err.notFound('Memory not found');

  const structured = { ...((m.structured as Record<string, unknown> | null) ?? {}) };
  structured.pinned = !structured.pinned;
  await db.update(s.memories).set({ structured: structured as never, updatedAt: new Date() }).where(eq(s.memories.id, m.id));
  return c.json({ id: m.id, pinned: Boolean(structured.pinned) });
});
memoryRoutes.patch('/:id', validate(memoryPatchSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const m = await db.query.memories.findFirst({
    where: (mem, { and, eq }) => and(eq(mem.id, c.req.param('id')), eq(mem.ownerId, user.id)),
  });
  if (!m) throw err.notFound('Memory not found');
  // Retention is enforced on GET by blanking out-of-window rows. PATCH used
  // to return the full text for any old id, letting a Free (30-day) user
  // recover memories the plan says are gone.
  const tier = await resolveTier(db, user.id);
  const cutoff = memoryRetentionCutoff(tier);
  if (cutoff && m.occurredAt < cutoff) throw err.notFound('Memory outside the retention window');

  const body = c.get('validated') as { text?: string; category?: string };
  const patch: Record<string, unknown> = {};
  if (typeof body.text === 'string') patch.content = body.text;
  if (typeof body.category === 'string') {
    const structured = (m.structured as Record<string, unknown> | null) ?? {};
    patch.structured = { ...structured, category: body.category };
  }
  patch.updatedAt = new Date();

  const [row] = await db.update(s.memories).set(patch as never).where(eq(s.memories.id, m.id)).returning();
  return c.json(toView(row!));
});

/** DELETE /memories/:id */
memoryRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const m = await db.query.memories.findFirst({
    where: (mem, { and, eq }) => and(eq(mem.id, c.req.param('id')), eq(mem.ownerId, user.id)),
  });
  if (!m) throw err.notFound('Memory not found');
  await db.delete(s.memories).where(eq(s.memories.id, m.id));
  return c.body(null, 204);
});

/** POST /memories — create a memory row (FR-11 manual write), then enqueue
 *  embedding so semantic recall covers it immediately. */
/**
 * FR-9.7 / FR-11.4 — memory category toggles.
 *
 * `user_settings.memory_toggles` holds three switches (preferences,
 * cook_history, session_summaries). The app could flip them and read them
 * back, but nothing ever *honoured* them: a user who turned off session
 * summaries still got a `session_summary` memory written for every ended
 * session. This maps a memory category to its toggle and is the single place
 * the mapping lives.
 */
const CATEGORY_TOGGLE: Record<string, 'preferences' | 'cook_history' | 'session_summaries'> = {
  preference: 'preferences',
  dietary: 'preferences',
  cook_history: 'cook_history',
  cook_event: 'cook_history',
  session_summary: 'session_summaries',
};

/** Toggles for a user, defaulting every switch ON when unset or corrupt. */
export async function memoryTogglesFor(
  db: DbClient,
  userId: string,
): Promise<Record<string, boolean>> {
  const row = await db.query.userSettings.findFirst({
    where: (us, { eq }) => eq(us.userId, userId),
    columns: { memoryToggles: true },
  });
  const raw = (row?.memoryToggles as Record<string, unknown> | null) ?? {};
  return {
    preferences: raw.preferences !== false,
    cook_history: raw.cook_history !== false,
    session_summaries: raw.session_summaries !== false,
  };
}

/** True when a memory of this category may be stored for this user. */
export async function memoryCategoryAllowed(
  db: DbClient,
  userId: string,
  category: string,
): Promise<boolean> {
  const toggle = CATEGORY_TOGGLE[category];
  // An unmapped category (e.g. a future one) is allowed — refusing to store
  // data we do not understand would silently lose it.
  if (!toggle) return true;
  const toggles = await memoryTogglesFor(db, userId);
  return toggles[toggle] !== false;
}

memoryRoutes.post('/', validate(memoryCreateSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { category: string; text: string; recipeId?: string; source?: string };
  if (!body || typeof body.text !== 'string' || body.text.length === 0 || typeof body.category !== 'string') {
    throw err.validation('category and text are required');
  }
  const category = body.category;
  if (!['cook_history', 'preference', 'session_summary', 'dietary', 'cook_event'].includes(category)) {
    throw err.validation(`unknown category: ${category}`);
  }
  // Honour the user's category toggle (FR-11.4). Silently dropping the write
  // would look like a bug to the user, so it is a 403 with a clear message.
  if (!(await memoryCategoryAllowed(db, user.id, category))) {
    throw err.forbidden(`Memory category "${category}" is switched off in Privacy settings`);
  }
  const [row] = await db
    .insert(s.memories)
    .values({
      ownerId: user.id,
      kind: category,
      content: body.text,
      structured: { recipeId: body.recipeId ?? null, source: body.source ?? 'manual', category },
      occurredAt: new Date(),
    })
    .returning({ id: s.memories.id });
  try {
    const { triggerTask } = await import('../services/jobQueue');
    if (row) await triggerTask(c.env, 'memory-embed', { memoryId: row.id });
  } catch {
    /* embedding is best-effort */
  }
  return c.json({ id: row?.id ?? null, category, text: body.text }, 201);
});

/** POST /memories/wipe — "forget everything" (FR-11.4). Synchronous hard
 *  delete scoped to the caller's rows (optionally per-category); embeddings go
 *  with the rows. Bounded by the user's memory volume — no queue needed, and a
 *  synchronous 200 is honest in a way the old fake-202 never was. */
memoryRoutes.post('/wipe', validate(wipeMemorySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { confirm: boolean; categories?: string[] };
  if (!body.confirm) throw err.validation('confirm must be true');

  const where = body.categories?.length
    ? and(eq(s.memories.ownerId, user.id), inArray(s.memories.kind, body.categories))
    : eq(s.memories.ownerId, user.id);

  const deleted = await db.delete(s.memories).where(where).returning({ id: s.memories.id });
  return c.json({ deleted: deleted.length }, 200);
});