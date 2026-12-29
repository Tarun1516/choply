// Route domain: imports — share-sheet ingestion + voice notes (API spec §2.2, F1).
// POST /imports enqueues (202) with Idempotency-Key; dedupe by canonical URL;
// GET /imports/:id polls pipeline status. The extraction pipeline itself runs
// in apps/workers (Trigger.dev extractRecipe.job.ts) — this route validates +
// persists the request row.
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { eq, type SQL } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { trackEvent } from '../lib/metrics';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { uploadVideoToGemini } from '../services/geminiFiles';
import { PLANS, ANALYTICS_EVENTS, createImportSchema, pageEnvelope, type ImportStatus } from '@uneats/shared';

/**
 * FR-1.4 canonical URL normalization (B1.4).
 * Lowercases the host, strips common tracking params (`utm_*`, `fbclid`,
 * `gclid`, `mc_*`, `igshid`, `ref`, `ref_src`), drops the default port for
 * https, and removes the trailing slash.
 *
 * Returns the original string for anything that doesn't parse as a URL
 * (e.g. `t.co` short-links we haven't resolved yet) so dedupe never widens
 * its match to two distinct non-URL imports.
 *
 * IMPORTANT — back-compat:
 *   This is used as a SECONDARY dedupe key only. The primary dedupe still
 *   matches on the raw payload string so existing user imports stay
 *   reachable. See `importRoutes.post` below.
 */
export function canonicalizeUrl(input: string): string | null {
  let u: URL;
  try { u = new URL(input); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const dropParams = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'fbclid', 'gclid', 'gclsrc', 'msclkid',
    'igshid', 'ig_web_copy_url',
    'ref', 'ref_src', 'ref_url',
    'mc_cid', 'mc_eid',
  ]);
  const params: string[] = [];
  u.searchParams.forEach((v, k) => { if (!dropParams.has(k)) params.push(`${k}=${v}`); });
  params.sort();
  const host = u.hostname.toLowerCase();
  let canonical = `${u.protocol}//${host}${u.port && u.port !== '80' && u.port !== '443' ? ':' + u.port : ''}${u.pathname.replace(/\/$/, '') || '/'}`;
  if (params.length > 0) canonical += `?${params.join('&')}`;
  return canonical;
}

/** Container types a phone shares → the names Gemini accepts for them. */
const VIDEO_TYPES: Record<string, string> = {
  'video/mp4': 'video/mp4',
  'video/quicktime': 'video/mov',
  'video/webm': 'video/webm',
  'video/3gpp': 'video/3gpp',
  'video/mpeg': 'video/mpeg',
};
/** Below the API-wide 32 MB body ceiling. */
export const MAX_SHARED_VIDEO_BYTES = 30 * 1024 * 1024;

export const importRoutes = new Hono<{ Bindings: Env }>();

/** Start the extraction job, keeping the Worker alive until Trigger.dev has it:
 *  an un-awaited request is cancelled once the response is sent. */
function enqueueExtraction(c: Context<{ Bindings: Env }>, importId: string): void {
  const sent = triggerTask(c.env, 'extract-recipe', { importId });
  try {
    c.executionCtx.waitUntil(sent);
  } catch {
    void sent; // no execution context (local stack, tests)
  }
}

importRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const status = c.req.query('status') as ImportStatus | undefined;
  const where: SQL[] = [eq(s.imports.ownerId, user.id)];
  if (status && ['queued', 'processing', 'ready', 'failed', 'not_a_recipe'].includes(status)) {
    where.push(eq(s.imports.status, status));
  }

  const rows = await db.query.imports.findMany({
    where: (imp, { and }) => and(...where),
    orderBy: (imp, { desc }) => [desc(imp.createdAt)],
    limit: 25,
  });

  // FR-1.3 review visibility: ready rows with extraction confidence < 0.85
  // surface needsReview so the Imports tab can chip them (docs/09 §5.3).
  const jobRows = await db.query.importJobs.findMany({
    where: (j, { inArray }) => inArray(j.importId, rows.map((r) => r.id)),
    orderBy: (j, { desc }) => [desc(j.attempt)],
    limit: 100,
  });
  const confByImport = new Map<string, number>();
  for (const j of jobRows) {
    if (!confByImport.has(j.importId) && j.confidence != null) {
      const v = Number(j.confidence);
      if (isFinite(v)) confByImport.set(j.importId, v);
    }
  }

  return c.json(
    pageEnvelope(
      rows.map((r) => ({
        id: r.id,
        kind: (r.payloadKind === 'media' ? 'media' : r.payloadKind) as 'url' | 'text' | 'media' | 'voice',
        status: r.status as ImportStatus,
        failureReason: r.failureReason ?? null,
        recipeId: r.recipeId ?? null,
        createdAt: r.createdAt,
        platform: r.platform ?? null,
        needsReview:
          r.status === 'ready' && confByImport.has(r.id) ? (confByImport.get(r.id) ?? 1) < 0.85 : false,
      })),
      null,
    ),
  );
});

  importRoutes.post('/', idempotency(), validate(createImportSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { kind: 'url' | 'text' | 'media'; url?: string; text?: string; mediaUploadId?: string; mediaDataUrl?: string };

  // PRD §11 ingestion-health tile: a share reached the API (dedupe outcome is
  // recorded separately by import_completed below/extractRecipe.job).
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.shareReceived, {
    kind: body.kind,
    platform: body.url ? (body.url.match(/instagram|youtube|youtu\.be|tiktok|x\.com|twitter|pinterest|reddit/i)?.[0] ?? 'web') : 'unknown',
  });

  // Dedupe by canonical URL per user → already imported (FR-1.4).
  // Two-stage:
  //   (1) primary — exact match on raw payload (preserves back-compat for any
  //       row already imported before this normalisation shipped);
  //   (2) secondary — canonical URL match (lowercased host, tracking-param
  //       stripping, trailing-slash removal) so two share-sheet copies of the
  //       same reel — one with `?utm_source=…` — collapse to one import.
  if (body.kind === 'url' && body.url) {
    const canonical = canonicalizeUrl(body.url);
    const candidates = canonical && canonical !== body.url ? [body.url, canonical] : [body.url];
    const dup = await db.query.imports.findFirst({
      where: (imp, { and, eq, inArray }) =>
        and(eq(imp.ownerId, user.id), eq(imp.payloadKind, 'url'), inArray(imp.rawPayload, candidates as string[])),
    });
    if (dup) {
      return c.json({
        importId: dup.id,
        status: dup.recipeId ? 'ready' : dup.status,
        ...(dup.recipeId ? { recipeId: dup.recipeId } : {}),
        duplicate: true,
      });
    }
  }

  // Charge the import quota only after dedupe (FR-1.4: a re-share must not
  // burn a credit). consumeQuota atomically refuses at the cap with the
  // standard 402 envelope — the old pre-check ran after the counter had
  // already incremented, so the LAST allowed import was rejected too.
  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'importsCount', PLANS[tier].socialImportsPerMonth, 'monthly', 'pro');

  const importId = crypto.randomUUID();
  await db.insert(s.imports).values({
    id: importId,
    ownerId: user.id,
    // Chosen by kind: a stray `url` on a media import must not become its
    // payload (the worker reads some payloads as references to stored files).
    rawPayload:
      (body.kind === 'url' ? body.url : body.kind === 'text' ? body.text : (body.mediaDataUrl ?? body.mediaUploadId)) ?? '',
    payloadKind: body.kind === 'media' ? 'media' : body.kind,
    status: 'queued',
    idempotencyKey: c.req.header('Idempotency-Key')!,
  });

  // Pipeline enqueue — the extraction worker picks the row up immediately.
  enqueueExtraction(c, importId);

  return c.json({ importId, status: 'queued' }, 202);
});

/**
 * POST /imports/video — a video FILE shared from the phone (not a link). The
 * body is the raw bytes, `Content-Type` its video type. The worker watches it
 * and builds the recipe from what is said and shown.
 */
importRoutes.post('/video', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.GEMINI_API_KEY) throw err.provider('Video import is not configured on this deployment');

  const type = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
  const mime = VIDEO_TYPES[type];
  if (!mime) throw new ApiError('UNSUPPORTED_MEDIA', 'Share an MP4, MOV, WebM, 3GP or MPEG video');
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength === 0) throw err.validation('The video is empty', { body: ['required'] });
  if (bytes.byteLength > MAX_SHARED_VIDEO_BYTES) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Shared videos are capped at 30 MB — share the post link instead');
  }

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.shareReceived, { kind: 'media', platform: 'video' });

  // Upload before charging, so a failed upload costs the cook nothing.
  const name = await uploadVideoToGemini(c.env.GEMINI_API_KEY, bytes, mime).catch(() => {
    throw err.provider('Could not upload the video — try again');
  });
  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'importsCount', PLANS[tier].socialImportsPerMonth, 'monthly', 'pro');

  const importId = crypto.randomUUID();
  await db.insert(s.imports).values({
    id: importId,
    ownerId: user.id,
    rawPayload: `gemini-video:${name}|${mime}`,
    payloadKind: 'media',
    status: 'queued',
    idempotencyKey: c.req.header('Idempotency-Key')!,
  });
  enqueueExtraction(c, importId);
  return c.json({ importId, status: 'queued' }, 202);
});

importRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const row = await db.query.imports.findFirst({
    where: (imp, { and, eq }) => and(eq(imp.id, c.req.param('id')), eq(imp.ownerId, user.id)),
  });
  if (!row) throw err.notFound('Import not found');

  return c.json({
    id: row.id,
    kind: row.payloadKind as 'url' | 'text' | 'media' | 'voice',
    sourceUrl: row.rawPayload.startsWith('http') ? row.rawPayload : null,
    status: row.status as ImportStatus,
    failureReason: row.failureReason ?? null,
    recipeId: row.recipeId ?? null,
    createdAt: row.createdAt,
  });
});

importRoutes.post('/:id/retry', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const row = await db.query.imports.findFirst({
    where: (imp, { and, eq }) => and(eq(imp.id, c.req.param('id')), eq(imp.ownerId, user.id)),
  });
  if (!row) throw err.notFound('Import not found');
  if ((row.status as ImportStatus) !== 'failed' && (row.status as ImportStatus) !== 'not_a_recipe') {
    throw new ApiError('JOB_NOT_RETRYABLE', `Import is ${row.status} — only failed imports can be retried`);
  }

  await db.update(s.imports).set({ status: 'queued', failureReason: null }).where(eq(s.imports.id, row.id));
  enqueueExtraction(c, row.id);
  return c.json({ importId: row.id, status: 'queued' }, 202);
});

/**
 * POST /imports/:id/bookmark — FR-1.3 manual fallback for not-a-recipe items:
 * save the raw payload as a bookmark-with-notes recipe the user can edit
 * later. No extraction, no re-fetch — what you saw is what gets saved.
 */
importRoutes.post('/:id/bookmark', validate(z.object({ title: z.string().min(1).max(200), notes: z.string().max(5000).optional() })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const row = await db.query.imports.findFirst({
    where: (imp, { and, eq }) => and(eq(imp.id, c.req.param('id')), eq(imp.ownerId, user.id)),
  });
  if (!row) throw err.notFound('Import not found');

  const body = c.get('validated') as { title: string; notes?: string };
  const isUrl = row.rawPayload.startsWith('http');
  const [recipe] = await db
    .insert(s.recipes)
    .values({
      ownerId: user.id,
      createdBy: user.id,
      // FR-1.3 provenance: bookmarks keep their import origin (source URL +
      // attribution), not 'manual' — the user can edit them into full recipes.
      sourceType: 'import',
      sourceUrl: isUrl ? row.rawPayload.slice(0, 2000) : null,
      sourceAttribution: { platform: row.platform ?? 'share', url: isUrl ? row.rawPayload.slice(0, 2000) : undefined },
      title: body.title,
      body: { description: body.notes ?? null, bookmarkedFromImport: row.id, rawPayload: row.rawPayload.slice(0, 20_000) } as never,
      servings: null,
    } as never)
    .returning({ id: s.recipes.id });

  await db.update(s.imports).set({ status: 'ready', recipeId: recipe!.id }).where(eq(s.imports.id, row.id));
  return c.json({ recipeId: recipe!.id }, 201);
});