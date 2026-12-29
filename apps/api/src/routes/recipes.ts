// Route domain: recipes — CRUD, scale, versions, export, voice notes (API spec §2.2 / F1, F10).
// Storage: recipes row + recipe_ingredients/recipe_steps child rows +
// recipe_versions snapshot (version 1 on create). Vault (E2E) recipes keep the
// ciphertext envelopes in the row and skip structured children (FR-6.3).
import { Hono } from 'hono';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { eq, and, asc, desc, inArray, isNull, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@uneats/db';
import * as s from '@uneats/db';
import { validate } from '../middleware/validate';
import { structureTranscript } from '../lib/gemini';
import { trackEvent } from '../lib/metrics';
import { err, ApiError } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { idempotency } from '../middleware/idempotency';
import { logAudit } from '../services/auditLogger';
import { consumeQuota } from '../services/billingService';
import { PLANS, createRecipeSchema, scaleRecipeSchema, pageEnvelope, scaleQuantity, batchingAdvice, predictServings, ANALYTICS_EVENTS } from '@uneats/shared';
import { requireProfile } from './me';

export const recipeRoutes = new Hono<{ Bindings: Env }>();

const toSummary = (r: {
  id: string; title: string | null; thumbnailUrl: string | null; cuisine: string | null;
  dietTags: string[] | null; tags?: string[] | null; course?: string | null; body?: unknown;
  servings: string | null; prepMinutes: number | null;
  cookMinutes: number | null; sourceType: string | null; sourceAttribution: unknown; updatedAt: Date;
  cookedCount?: number | null; lastCookedAt?: Date | null;
}) => ({
  id: r.id,
  title: r.title ?? 'Untitled recipe',
  coverUrl: r.thumbnailUrl,
  cuisine: r.cuisine,
  course: r.course,
  description: typeof r.body === 'object' && r.body ? ((r.body as Record<string, unknown>).description as string) ?? null : null,
  notes: typeof r.body === 'object' && r.body ? ((r.body as Record<string, unknown>).notes as string) ?? null : null,
  // FR-1.7 separates free-form tags from the dietary taxonomy. Before 0022
  // this aliased diet_tags, so a user tag and a diet label were the same
  // field and `tags` from the client was silently dropped on write.
  tags: r.tags ?? [],
  dietTags: r.dietTags ?? [],
  servings: r.servings ? Number(r.servings) : null,
  totalMinutes: (r.prepMinutes ?? 0) + (r.cookMinutes ?? 0),
  source: { type: r.sourceType ?? 'manual', ...(typeof r.sourceAttribution === 'object' && r.sourceAttribution ? (r.sourceAttribution as object) : {}) },
  // Real cook history (sessionSummary.job increments these) so the client can
  // sort by most-cooked and show "last cooked" (FR-1.7).
  lastCookedAt: r.lastCookedAt ?? null,
  cookCount: r.cookedCount ?? 0,
  updatedAt: r.updatedAt,
});

export async function recipeRow(db: DbClient, id: string, userId: string) {
  const recipe = await db.query.recipes.findFirst({
    // Soft-deleted recipes are gone to every reader, including this lookup —
    // otherwise a deleted recipe stays fetchable and re-deletable.
    where: (r, { and, eq, isNull }) => and(eq(r.id, id), eq(r.ownerId, userId), isNull(r.deletedAt)),
  });
  if (!recipe) throw err.notFound('Recipe not found');
  return recipe;
}

export async function materializeRecipe(db: DbClient, id: string, userId: string) {
  const recipe = await recipeRow(db, id, userId);
  const ingredients = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, id),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });
  const steps = await db.query.recipeSteps.findMany({
    where: (st, { eq }) => eq(st.recipeId, id),
    orderBy: (st, { asc }) => [asc(st.stepOrder)],
  });
  const versions = await db.query.recipeVersions.findMany({
    where: (v, { eq }) => eq(v.recipeId, id),
    orderBy: (v, { desc }) => [desc(v.version)],
    limit: 1,
  });
  // Voice notes linked by the extract-recipe job (voice_notes.recipe_id).
  // Transcripts only — there is no signed audio-URL endpoint, so the client
  // must render transcript + metadata and never invent a playback URL.
  // Owner-scoped like the recipe itself; a lookup failure degrades to an
  // empty list rather than failing the whole recipe read.
  let voiceNotes: Array<{ id: string; transcript: string | null; locale: string | null; createdAt: Date }> = [];
  try {
    const notes = await db.query.voiceNotes.findMany({
      where: (vn, { and, eq }) => and(eq(vn.recipeId, id), eq(vn.ownerId, userId)),
      orderBy: (vn, { desc }) => [desc(vn.createdAt)],
      limit: 5,
    });
    voiceNotes = notes.map((n) => ({ id: n.id, transcript: n.transcript, locale: n.locale, createdAt: n.createdAt }));
  } catch {
    voiceNotes = [];
  }

  // FR-9.3 ingredient localization: ingredient lines render in the caller's
  // UI locale when a canonical ingredient_name exists (user aliases win per
  // the pantry read path's rules); the authored name stays the fallback so a
  // recipe is never blank in an unseeded locale.
  const locale = (await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, userId), columns: { uiLocale: true } }))?.uiLocale ?? 'en';
  const ingredientIds = [...new Set(ingredients.map((i) => i.ingredientId).filter((x): x is string => x != null))];
  const nameOverrides = new Map<string, string>();
  if (ingredientIds.length > 0 && locale !== 'en') {
    const names = await db.query.ingredientNames.findMany({
      where: (n, { and, inArray, or, eq }) => and(inArray(n.ingredientId, ingredientIds), or(eq(n.locale, locale), eq(n.locale, 'en'))),
    });
    // Locale match wins over the English fallback (same ordering rule as
    // pantry.ts localizedNames — first write per id after the sort).
    for (const row of names.sort((a, _b) => (a.locale === locale ? -1 : 1))) {
      if (!nameOverrides.has(row.ingredientId)) nameOverrides.set(row.ingredientId, row.name);
    }
  }

  return {
    id: recipe.id,
    title: recipe.title ?? (recipe.titleCiphertext ? '[encrypted]' : 'Untitled'),
    // changes.md §8 — where the name came from (video / generated / user).
    titleSource: recipe.titleSource ?? 'generated',
    description: (recipe.body as { description?: string } | null)?.description ?? undefined,
    // Notes and free-form tags live in the recipe body/tags columns; the read
    // path used to drop them, so a saved note vanished from the detail screen
    // and from the editor that hydrates from it.
    notes: (recipe.body as { notes?: string } | null)?.notes ?? undefined,
    tags: recipe.tags ?? [],
    servings: recipe.servings ? Number(recipe.servings) : undefined,
    prepMinutes: recipe.prepMinutes ?? undefined,
    cookMinutes: recipe.cookMinutes ?? undefined,
    ingredients: ingredients.map((i) => ({
      // Keep the canonical id on the wire so the client can re-localize
      // offline (synced ingredient_names) or resolve aliases in editors.
      ingredientId: i.ingredientId ?? undefined,
      name: (i.ingredientId ? nameOverrides.get(i.ingredientId) : undefined) ?? i.name!,
      quantity: i.quantity ? Number(i.quantity) : undefined,
      unit: i.unit ?? undefined,
      // FR-1.5 ingredient groups ("For the sauce") survive the round-trip.
      group: i.groupHeader ?? undefined,
    })),
    steps: steps.map((st) => ({ position: st.stepOrder, text: st.text, timerMinutes: st.timerSeconds ? Math.round(st.timerSeconds / 60) : undefined, mediaUrl: st.mediaUrl ?? undefined })),
    cuisine: recipe.cuisine ?? undefined,
    course: recipe.course ?? undefined,
    dietTags: recipe.dietTags ?? [],
    coverUrl: recipe.thumbnailUrl ?? undefined,
    source: {
      type: recipe.sourceType ?? 'manual',
      ...(typeof recipe.sourceAttribution === 'object' && recipe.sourceAttribution ? (recipe.sourceAttribution as object) : {}),
    },
    version: versions[0]?.version ?? 1,
    vaultEncrypted: recipe.vaultEncrypted,
    // Vault read path (docs/10 §2.8/§2.9): the client fetches the opaque
    // ciphertext + the caller's wrapped-RCK envelope and decrypts ON-DEVICE
    // with its DEK. The server never holds the unwrapped key. Bytea columns
    // arrive as Uint8Array; toB64 restores the exact base64 text written.
    bodyCiphertextB64: recipe.vaultEncrypted ? toB64(recipe.bodyCiphertext) : null,
    titleCiphertextB64: recipe.vaultEncrypted ? toB64(recipe.titleCiphertext) : null,
    wrappedRckB64: recipe.vaultEncrypted
      ? toB64(
          (
            await db.query.recipeKeyEnvelopes.findFirst({
              where: (e, { and, eq }) => and(eq(e.recipeId, id), eq(e.principalType, 'user'), eq(e.principalId, userId)),
            })
          )?.wrappedRck,
        ) ?? undefined
      : undefined,
    voiceNotes,
    updatedAt: recipe.updatedAt,
  };
}

/** Normalize a stored vault bytea back to the client's base64 wire format.
 *  The write path (finalize-encryption / seal) stores the ASCII bytes of the
 *  base64 text inside the bytea column, so reading is a UTF-8 decode — NOT a
 *  re-encode (that would double-encode: base64 of the base64 text). */
function toB64(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return new TextDecoder().decode(value);
  return null;
}

const libraryQuerySchema = z.object({
  q: z.string().max(200).optional(),
  cuisine: z.string().min(1).max(100).optional(),
  source: z.enum(['manual', 'voice', 'import', 'ai_discovery', 'community', 'derived']).optional(),
  vault: z.enum(['true', 'false', '1', '0', 'only', 'exclude', 'encrypted']).optional(),
  // B1.3 — tag chip (matches diet_tags), collection chip (joins collectionRecipes),
  // and the four-way sort selector. Validated here so /recipes 400s cleanly on
  // bad input (FR-1.7 — "sort recent|az|cooked" plus the implicit last-cooked).
  tag: z.string().min(1).max(60).optional(),
  collectionId: z.string().uuid().optional(),
  sort: z.enum(['recent', 'az', 'cooked', 'last_cooked']).optional(),
  // FR-1.7 cuisine/diet filters: diet matches diet_tags (e.g. vegan, halal).
  diet: z.string().min(1).max(60).optional(),
});

function parseVaultFilter(raw?: string): boolean | undefined {
  if (raw === undefined) return undefined;
  if (raw === 'true' || raw === '1' || raw === 'only' || raw === 'encrypted') return true;
  if (raw === 'false' || raw === '0' || raw === 'exclude') return false;
  return undefined;
}

recipeRoutes.get('/', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // ?cuisine= ?source= ?vault= ?tag= ?collectionId= ?diet= ?sort= library filters (FR-1.7).
  // Query validated with zod like bodies (400 VALIDATION_FAILED on bad enums);
  // equality predicates ride the DB where clause (index-amenable), with an
  // in-memory pass for case-insensitive cuisine + tag matching.
  const parsed = libraryQuerySchema.safeParse({
    q: c.req.query('q') ?? undefined,
    cuisine: c.req.query('cuisine') ?? undefined,
    source: c.req.query('source') ?? undefined,
    vault: c.req.query('vault') ?? undefined,
    tag: c.req.query('tag') ?? undefined,
    collectionId: c.req.query('collectionId') ?? undefined,
    sort: c.req.query('sort') ?? undefined,
    diet: c.req.query('diet') ?? undefined,
  });
  if (!parsed.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || '_root';
      (fields[key] ??= []).push(issue.message);
    }
    throw err.validation('Invalid library filters', fields);
  }
  const { q, cuisine, source, tag, collectionId, sort, diet } = parsed.data;
  const vaultOnly = parseVaultFilter(parsed.data.vault);

  // Collection filter narrows the recipe set by joining collectionRecipes — we
  // fetch the collection's recipe ids first (cheap), then pass them as an IN
  // predicate so Drizzle's typed query builder keeps working.
  let collectionRecipeIds: string[] | null = null;
  if (collectionId) {
    const colRows = await db.query.collectionRecipes.findMany({
      where: (cr, { eq }) => eq(cr.collectionId, collectionId),
      columns: { recipeId: true },
      limit: 1000,
    });
    collectionRecipeIds = colRows.map((r) => r.recipeId);
    if (collectionRecipeIds.length === 0) {
      // Collection is empty / has no recipes — return an empty page rather than
      // running the full query. Avoids a misleading "all recipes" page when the
      // user picks an empty folder.
      return c.json(pageEnvelope([], null));
    }
  }

  // B1.3 — sort mapping. The default (recent = updatedAt desc) is already
  // applied via orderBy below; the other three need explicit branch handling.
  const orderByClause = (() => {
    switch (sort) {
      case 'az':
        return [asc(s.recipes.title)];
      case 'cooked':
        return [desc(s.recipes.cookedCount), desc(s.recipes.updatedAt)];
      case 'last_cooked':
        // Recipes the user has cooked float up; never-cooked ones fall back to
        // updatedAt so the list is still meaningful on a fresh library.
        return [desc(sql`coalesce(${s.recipes.lastCookedAt}, ${s.recipes.updatedAt})`)];
      case 'recent':
      default:
        return [desc(s.recipes.updatedAt)];
    }
  })();

  // FR-1.7 full-text + ingredient search: title/cuisine ilike PLUS recipes
  // whose ingredient lines match q (cap 100 ids, merged below).
  let ingredientRecipeIds: string[] | null = null;
  if (q) {
    const hits = await db.query.recipeIngredients.findMany({
      where: (i, { ilike }) => ilike(i.name ?? '', `%${q}%`),
      columns: { recipeId: true },
      limit: 100,
    });
    ingredientRecipeIds = [...new Set(hits.map((h) => h.recipeId))];
  }

  const rows = await db.query.recipes.findMany({
    where: (r, { and, eq, ilike, or, inArray, isNull }) => {
      // A deleted recipe is only tombstoned (DELETE /:id), so hide it here too.
      const conds: ReturnType<typeof eq>[] = [eq(r.ownerId, user.id), isNull(r.deletedAt) as never];
      if (q) {
        const ors: ReturnType<typeof eq>[] = [
          ilike(r.title ?? '', `%${q}%`),
          ilike(r.cuisine ?? '', `%${q}%`),
          // FR-1.7 true FTS (migration 0035) alongside substring matching so
          // "paneer butter" finds "Butter Paneer" and typos still fall back.
          sql`"recipes"."search_tsv" @@ websearch_to_tsquery('simple', ${q})` as never,
        ] as never[];
        if (ingredientRecipeIds && ingredientRecipeIds.length > 0) {
          ors.push(inArray(r.id, ingredientRecipeIds) as never);
        }
        conds.push(or(...ors) as never);
      }
      // Indexed path: equality on cuisine / sourceType / vaultEncrypted.
      if (cuisine) conds.push(eq(r.cuisine, cuisine) as never);
      if (source) conds.push(eq(r.sourceType, source) as never);
      if (vaultOnly !== undefined) conds.push(eq(r.vaultEncrypted, vaultOnly) as never);
      if (collectionRecipeIds) conds.push(inArray(r.id, collectionRecipeIds) as never);
      return and(...conds) as never;
    },
    orderBy: orderByClause,
    columns: {
      id: true, title: true, thumbnailUrl: true, cuisine: true, dietTags: true,
      servings: true, prepMinutes: true, cookMinutes: true, sourceType: true,
      sourceAttribution: true, vaultEncrypted: true, updatedAt: true, cookedCount: true, lastCookedAt: true,
    },
    limit: 100,
  });

  // In-memory pass: case-insensitive cuisine + tag/diet match + defensive re-filter
  // (covers DBs without a case-insensitive index and stubbed query layers in tests).
  const filtered = rows.filter((r) => {
    if (cuisine && (r.cuisine ?? '').toLowerCase() !== cuisine.toLowerCase()) return false;
    if (source && (r as { sourceType?: string }).sourceType !== source) return false;
    if (vaultOnly !== undefined && Boolean((r as { vaultEncrypted?: boolean }).vaultEncrypted) !== vaultOnly) return false;
    if (tag) {
      // FR-1.7 tag filter reads the free-form tags column (0022). It used to
      // read diet_tags, so the two filters were the same query.
      const tags = ((r as { tags?: string[] | null; dietTags?: string[] | null }).tags ?? []) as string[];
      if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return false;
    }
    if (diet) {
      const tags = ((r as { dietTags?: string[] | null }).dietTags ?? []) as string[];
      if (!tags.some((t) => t.toLowerCase() === diet.toLowerCase())) return false;
    }
    return true;
  });

  // §1.6 cursor pagination: opaque offset cursor (signed payloads aren't
  // needed here because the offset never grants access beyond RLS scope).
  const pageSize = Math.min(Math.max(Number(c.req.query('limit') ?? 25), 1), 100);
  const offset = Number(c.req.query('cursor') ?? 0) || 0;
  const window = filtered.slice(offset, offset + pageSize);
  const nextOffset = offset + pageSize;
  const nextCursor = nextOffset < filtered.length ? String(nextOffset) : null;
  return c.json(pageEnvelope(window.map(toSummary), nextCursor));
});

recipeRoutes.post('/', validate(createRecipeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // Manual creation is allowed on all tiers per PRD §9.1 — no monthly cap.
  // Social imports and voice notes are metered in their own routes (FR-1.1/FR-1.6);
  // library size itself is bounded by search performance, not a hard entitlement here.

  const body = c.get('validated') as {
    title: string;
    description?: string;
    servings: number;
    prepMinutes?: number;
    cookMinutes?: number;
    ingredients: { name: string; quantity?: number; unit?: string; group?: string; ingredientId?: string }[];
    steps: { position: number; text: string; timerMinutes?: number; mediaUrl?: string }[];
    cuisine?: string;
    course?: string;
    dietTags?: string[];
    notes?: string;
    tags?: string[];
    coverUrl?: string;
    vaultEncrypted?: boolean;
  };

  const profile = await requireProfile(db, user.id);
  void profile;
  const workspaceId = c.get('workspaceId');
  const [recipe] = await db
    .insert(s.recipes)
    .values({
      ownerId: user.id,
      workspaceId: workspaceId ?? null,
      createdBy: user.id,
      sourceType: 'manual',
      title: body.vaultEncrypted ? null : body.title,
      body: body.vaultEncrypted ? null : (body as unknown as Record<string, unknown>),
      vaultEncrypted: body.vaultEncrypted ?? false,
      servings: String(body.servings),
      cuisine: body.cuisine ?? null,
      course: body.course ?? null,
      dietTags: body.dietTags ?? [],
      tags: body.tags ?? [],
      prepMinutes: body.prepMinutes ?? null,
      cookMinutes: body.cookMinutes ?? null,
      thumbnailUrl: body.coverUrl ?? null,
    } as never)
    .returning({ id: s.recipes.id });

  if (!body.vaultEncrypted) {
    for (const [i, ing] of body.ingredients.entries()) {
      await db.insert(s.recipeIngredients).values({
        recipeId: recipe!.id,
        lineOrder: i + 1,
        ingredientId: ing.ingredientId ?? null,
        name: ing.name,
        quantity: ing.quantity !== undefined ? String(ing.quantity) : null,
        unit: ing.unit ?? null,
        groupHeader: ing.group ?? null,
      });
    }
    for (const step of body.steps) {
      await db.insert(s.recipeSteps).values({
        recipeId: recipe!.id,
        stepOrder: step.position,
        text: step.text,
        timerSeconds: step.timerMinutes ? step.timerMinutes * 60 : null,
        // FR-1.5 per-step media (photos/video URLs, R2-signed).
        mediaUrl: step.mediaUrl ?? null,
      });
    }
  }
  await db.insert(s.recipeVersions).values({
    recipeId: recipe!.id,
    version: 1,
    body: body.vaultEncrypted ? null : (body as unknown as Record<string, unknown>),
    createdBy: user.id,
  });

  // Capture-habit metric (PRD §11): recipe_created {mode:manual}.
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.recipeCreated, { mode: 'manual' });
  return c.json(await materializeRecipe(db, recipe!.id, user.id), 201);
});

// NOTE: GET /:id is registered further down, AFTER the /collections/* routes.
// Hono matches by registration order (first-registration-wins): a /:id handler
// registered first shadows the literal GET /collections, so GET /collections
// was permanently 404'ing (handled by /:id with id="collections"). See the
// re-registration just above POST /from-voice.

recipeRoutes.patch('/:id', validate(createRecipeSchema.partial()), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const existing = await recipeRow(db, id, user.id);
  const workspaceId = c.get('workspaceId');
  if (existing.workspaceId && existing.workspaceId !== workspaceId) {
    throw err.forbidden('Recipe belongs to a different workspace');
  }
  // Vault integrity (docs/10 §2.9): a sealed recipe has its plaintext columns
  // wiped. Accepting a PATCH would silently re-introduce plaintext (title,
  // ingredient names, step text) — exactly what the vault exists to prevent.
  // Edits to a sealed recipe go through the on-device decrypt → edit →
  // re-seal flow committed via POST /recipes/:id/reseal below.
  if (existing.vaultEncrypted) {
    throw err.vaultRecipeLocked('Sealed recipes are edited on-device — decrypt, edit, then re-seal via POST /recipes/:id/reseal');
  }
  const body = c.get('validated') as Partial<{
    title: string; description?: string; servings: number; prepMinutes?: number; cookMinutes?: number;
    ingredients: { name: string; quantity?: number; unit?: string; group?: string; ingredientId?: string }[];
    steps: { position: number; text: string; timerMinutes?: number; mediaUrl?: string }[];
    cuisine?: string; course?: string; dietTags?: string[]; tags?: string[]; notes?: string; coverUrl?: string;
  }>;
  // Workspace RBAC: editor+ required for workspace-owned recipes
  if (existing.workspaceId) {
    // Cheap check — full RBAC is enforced by middleware/workspaceRole + RLS.
    // Here we just ensure the caller sent a workspace context matching the recipe.
    if (!workspaceId) throw err.forbidden('Workspace context required to edit a workspace recipe');
  }
  const patch: Record<string, unknown> = {};
  if (body.title !== undefined) {
    patch.title = body.title;
    // changes.md §8 — a user edit is final: the title's origin flips to 'user'
    // and a later re-import can never overwrite what the cook typed.
    patch.titleSource = 'user';
  }
  if (body.servings !== undefined) patch.servings = String(body.servings);
  if (body.cuisine !== undefined) patch.cuisine = body.cuisine;
  if (body.course !== undefined) patch.course = body.course;
  if (body.dietTags !== undefined) patch.dietTags = body.dietTags;
  if (body.tags !== undefined) patch.tags = body.tags;
  if (body.prepMinutes !== undefined) patch.prepMinutes = body.prepMinutes;
  if (body.cookMinutes !== undefined) patch.cookMinutes = body.cookMinutes;
  if (body.coverUrl !== undefined) patch.thumbnailUrl = body.coverUrl;
  if (body.description !== undefined || body.notes !== undefined) {
    const currentBody = (existing.body as Record<string, unknown> | null) ?? {};
    // Both live in the recipe body JSON. Merging them in one write keeps a
    // second field from overwriting the first: PATCH used to drop `notes`
    // entirely, so editing a recipe silently lost its notes.
    patch.body = {
      ...currentBody,
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    } as unknown as Record<string, unknown>;
  }
  if (Object.keys(patch).length) {
    patch.updatedAt = new Date();
    await db.update(s.recipes).set(patch as never).where(eq(s.recipes.id, id));
  }
  if (body.ingredients) {
    await db.delete(s.recipeIngredients).where(eq(s.recipeIngredients.recipeId, id));
    for (const [i, ing] of body.ingredients.entries()) {
      await db.insert(s.recipeIngredients).values({
        recipeId: id,
        lineOrder: i + 1,
        ingredientId: ing.ingredientId ?? null,
        name: ing.name,
        quantity: ing.quantity !== undefined ? String(ing.quantity) : null,
        unit: ing.unit ?? null,
        groupHeader: ing.group ?? null,
      });
    }
  }
  if (body.steps) {
    await db.delete(s.recipeSteps).where(eq(s.recipeSteps.recipeId, id));
    for (const step of body.steps) {
      await db.insert(s.recipeSteps).values({
        recipeId: id,
        stepOrder: step.position,
        text: step.text,
        timerSeconds: step.timerMinutes ? step.timerMinutes * 60 : null,
        // Per-step media is part of the step; dropping it on PATCH lost the
        // photo every time the cook edited the recipe.
        mediaUrl: step.mediaUrl ?? null,
      });
    }
  }
  // Bump version
  const latest = await db.query.recipeVersions.findFirst({
    where: (v, { eq }) => eq(v.recipeId, id),
    orderBy: (v, { desc }) => [desc(v.version)],
  });
  const nextVersion = (latest?.version ?? 1) + 1;
  await db.insert(s.recipeVersions).values({
    recipeId: id,
    version: nextVersion,
    body: (body as unknown as Record<string, unknown>) ?? existing.body,
    createdBy: user.id,
    diffSummary: `Edited via PATCH — fields: ${Object.keys(body).join(', ')}`,
  });
  return c.json(await materializeRecipe(db, id, user.id));
});

/**
 * Vault re-seal (docs/10 §2.8 + re-edit flow): the client decrypted the recipe
 * on-device, the user edited it, and the device re-sealed the FULL snapshot
 * (body + ingredients + steps + preserved history) under a fresh RCK. The
 * server never receives key material — only ciphertext and the concurrency
 * token computed over the PRE-EDIT ciphertext, which it can verify without
 * deriving any plaintext:
 *
 *   token = sha256(currentArchiveCiphertextB64 + '\n' + currentWrappedRckB64)
 *
 * so a concurrent edit (or a stale editor) fails closed with 409 instead of
 * silently dropping either side's changes.
 */
const resealSchema = z.strictObject({
  archiveCiphertextB64: z.string().min(1),
  wrappedArchiveKeyB64: z.string().min(1),
  titleCiphertextB64: z.string().min(1).optional(),
  token: z.string().length(64).regex(/^[0-9a-f]+$/),
});

recipeRoutes.post('/:id/reseal', validate(resealSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, c.req.param('id')), eq(r.ownerId, user.id)),
  });
  if (!recipe) throw err.notFound('Recipe not found');
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].vaultEncryption) throw err.entitlementPlan('Recipe encryption (Vault) requires Pro or higher');
  if (!recipe.vaultEncrypted) throw err.conflict('Recipe is not vault-sealed — edit it directly via PATCH');
  if (recipe.workspaceId || recipe.deletedAt) throw err.forbidden('Workspace/deleted recipes use a different flow');

  const payload = c.get('validated') as {
    archiveCiphertextB64: string; wrappedArchiveKeyB64: string; titleCiphertextB64?: string; token: string;
  };

  // ── Concurrency token over the CURRENT sealed state (no plaintext needed).
  const [archive, envelope] = await Promise.all([
    db.query.recipeVaultArchives.findFirst({ where: (a, { eq }) => eq(a.recipeId, recipe.id) }),
    db.query.recipeKeyEnvelopes.findFirst({
      where: (e, { and, eq }) => and(eq(e.recipeId, recipe.id), eq(e.principalType, 'user'), eq(e.principalId, user.id)),
    }),
  ]);
  const currentCiphertext = toB64(recipe.bodyCiphertext) ?? archive?.archiveCiphertext ?? null;
  const currentWrapped = toB64(envelope?.wrappedRck) ?? null;
  if (!currentCiphertext || !currentWrapped) throw err.notFound('Recipe archive missing — restore it from the migration flow');
  const expectedToken = createHash('sha256').update(`${currentCiphertext}\n${currentWrapped}`).digest('hex');
  if (expectedToken !== payload.token) {
    throw err.conflict('Recipe changed on another device since it was decrypted — reload and try again');
  }

  // Idempotent replay: the same ciphertext already committed → read-only 200.
  if (payload.archiveCiphertextB64 === currentCiphertext
    && payload.wrappedArchiveKeyB64 === currentWrapped) {
    return c.json({ recipeId: recipe.id, resealed: true, unchanged: true }, 200);
  }

  const outcome = await db.transaction(async (tx) => {
    const updated = await tx
      .update(s.recipes)
      .set({
        bodyCiphertext: payload.archiveCiphertextB64 as never,
        titleCiphertext: (payload.titleCiphertextB64 ?? null) as never,
        title: null, // the plaintext title is now sealed in the archive
        updatedAt: new Date(),
      })
      .where(and(eq(s.recipes.id, recipe.id), eq(s.recipes.vaultEncrypted, true)))
      .returning({ id: s.recipes.id });
    if (updated.length === 0) return 'elsewhere' as const;
    // Replace the archive + envelope pair: the new archive carries the full
    // history (the client re-sealed from the decrypted snapshot), so the old
    // sealed blob and its retired key are removed atomically.
    await tx.delete(s.recipeVaultArchives).where(eq(s.recipeVaultArchives.recipeId, recipe.id));
    await tx.delete(s.recipeKeyEnvelopes).where(
      and(eq(s.recipeKeyEnvelopes.recipeId, recipe.id), eq(s.recipeKeyEnvelopes.principalType, 'user')),
    );
    await tx.insert(s.recipeVaultArchives).values({
      recipeId: recipe.id, archiveCiphertext: payload.archiveCiphertextB64, createdBy: user.id,
    });
    await tx.insert(s.recipeKeyEnvelopes).values({
      recipeId: recipe.id, principalType: 'user', principalId: user.id,
      wrappedRck: payload.wrappedArchiveKeyB64 as never, algorithm: 'aes-256-gcm', createdBy: user.id,
    } as never);
    return 'committed' as const;
  }) as 'committed' | 'elsewhere';

  if (outcome === 'elsewhere') {
    // Another device won the write between the token check and this commit —
    // its edit is safe, this one is stale. Reported exactly like finalize.
    return c.json({ recipeId: recipe.id, resealed: true, unresolved: true }, 200);
  }
  await logAudit(db, {
    workspaceId: null,
    actorId: user.id,
    action: 'recipe.updated',
    target: { targetId: recipe.id, detail: 'vault reseal' },
    ip: c.req.header('CF-Connecting-IP') ?? null,
  });
  return c.json(await materializeRecipe(db, recipe.id, user.id), 200);
});

recipeRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const row = await recipeRow(db, c.req.param('id'), user.id);
  // Soft delete. A hard DELETE violates the many foreign keys that point at a
  // recipe (calendar entries, partner sessions, share links, community posts…)
  // and 400s with "Referenced resource does not exist" for any recipe that has
  // ever been booked or shared. `deleted_at` is the tombstone every read path
  // already filters on, and it preserves cook history + memory recall.
  await db
    .update(s.recipes)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(s.recipes.id, c.req.param('id')), eq(s.recipes.ownerId, user.id)));
  // FR-7.7: workspace-scoped deletions land in the audit log (Team retention
  // rules apply); personal deletions carry no workspace and are skipped.
  const wsId = (row as { workspaceId?: string | null } | undefined)?.workspaceId ?? null;
  if (wsId) {
    await logAudit(db, {
      workspaceId: wsId,
      actorId: user.id,
      action: 'recipe.deleted',
      target: { recipeId: c.req.param('id') },
      ip: c.req.header('CF-Connecting-IP'),
    });
  }
  return c.body(null, 204);
});

/** POST /recipes/bulk — FR-1.7 bulk actions: delete, add/remove/move collection.
 *  `addToCollection` is "copy to folder": the recipe keeps its other folders.
 *  `moveToCollection` also takes it out of `fromCollectionId`, or out of every
 *  other folder of the caller when no source folder is named.
 *  All ids must belong to the caller; unknown ids are skipped (never 404 the
 *  whole batch). Returns per-id results so the UI can reconcile. */
const bulkSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(100),
  op: z.enum(['delete', 'addToCollection', 'removeFromCollection', 'moveToCollection', 'addTag', 'removeTag', 'export']),
  collectionId: z.string().uuid().optional(),
  fromCollectionId: z.string().uuid().optional(),
  // FR-1.7 bulk tagging (max 10 labels per call; each label ≤40 chars).
  tags: z.array(z.string().trim().min(1).max(40)).min(1).max(10).optional(),
});
recipeRoutes.post('/bulk', validate(bulkSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { ids: string[]; op: 'delete' | 'addToCollection' | 'removeFromCollection' | 'moveToCollection' | 'addTag' | 'removeTag' | 'export'; collectionId?: string; fromCollectionId?: string; tags?: string[] };

  if ((body.op === 'addToCollection' || body.op === 'removeFromCollection' || body.op === 'moveToCollection') && !body.collectionId) {
    throw err.validation('collectionId is required for collection ops', { collectionId: ['required'] });
  }
  if ((body.op === 'addTag' || body.op === 'removeTag') && !body.tags?.length) {
    throw err.validation('tags are required for tag ops', { tags: ['required'] });
  }
  if (body.collectionId) {
    const col = await db.query.collections.findFirst({
      where: (cl, { and, eq }) => and(eq(cl.id, body.collectionId!), eq(cl.ownerId, user.id)),
      columns: { id: true },
    });
    if (!col) throw err.notFound('Collection not found');
  }

  const owned = await db.query.recipes.findMany({
    where: (r, { and, eq, inArray }) => and(eq(r.ownerId, user.id), inArray(r.id, body.ids)),
    columns: { id: true },
  });
  const ownedIds = new Set(owned.map((r) => r.id));
  const skipped = body.ids.filter((id) => !ownedIds.has(id));

  if (body.op === 'export') {
    // FR-1.7 bulk export: a portable JSON archive (ingredients + steps),
    // suitable for sharing to another device or re-importing later.
    const full = await db.query.recipes.findMany({
      where: (r, { and, eq, inArray, isNull: isNullCol }) =>
        and(eq(r.ownerId, user.id), inArray(r.id, [...ownedIds]), isNullCol(r.deletedAt)),
    });
    const ingredients = await db.query.recipeIngredients.findMany({
      where: (i, { inArray }) => inArray(i.recipeId, [...ownedIds]),
      orderBy: (i, { asc }) => [asc(i.lineOrder)],
    });
    const steps = await db.query.recipeSteps.findMany({
      where: (st, { inArray }) => inArray(st.recipeId, [...ownedIds]),
      orderBy: (st, { asc }) => [asc(st.stepOrder)],
    });
    return c.json({
      op: 'export',
      applied: ownedIds.size,
      skipped,
      export: {
        format: 'uneats-recipe-export-v1',
        exportedAt: new Date().toISOString(),
        recipes: full.map((r) => ({
          ...r,
          ingredients: ingredients.filter((i) => i.recipeId === r.id),
          steps: steps.filter((st) => st.recipeId === r.id),
        })),
      },
    });
  }

  if (body.op === 'delete') {
    // Soft delete (same reason as DELETE /:id): a hard delete trips the FKs
    // that calendar entries / sessions / share links hold on the recipe.
    await db
      .update(s.recipes)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(s.recipes.ownerId, user.id), isNull(s.recipes.deletedAt), inArray(s.recipes.id, [...ownedIds])));
  } else if (body.op === 'addToCollection' || body.op === 'moveToCollection') {
    // The request is one transaction (middleware/auth), so a move cannot leave
    // a recipe taken out of one folder and missing from the other.
    if (body.op === 'moveToCollection' && ownedIds.size > 0) {
      const mine = await db.query.collections.findMany({
        where: (cl, { eq }) => eq(cl.ownerId, user.id),
        columns: { id: true },
      });
      const leaving = mine
        .map((cl) => cl.id)
        .filter((id) => id !== body.collectionId && (!body.fromCollectionId || id === body.fromCollectionId));
      if (leaving.length > 0) {
        await db
          .delete(s.collectionRecipes)
          .where(and(inArray(s.collectionRecipes.collectionId, leaving), inArray(s.collectionRecipes.recipeId, [...ownedIds])));
      }
    }
    const existing = await db.query.collectionRecipes.findMany({
      where: (cr, { and, eq, inArray }) => and(eq(cr.collectionId, body.collectionId!), inArray(cr.recipeId, [...ownedIds])),
      columns: { recipeId: true },
    });
    const have = new Set(existing.map((e) => e.recipeId));
    const fresh = [...ownedIds].filter((id) => !have.has(id));
    if (fresh.length > 0) {
      await db.insert(s.collectionRecipes).values(fresh.map((recipeId) => ({ collectionId: body.collectionId!, recipeId })));
    }
  } else if (body.op === 'addTag' || body.op === 'removeTag') {
    const rows = await db.query.recipes.findMany({
      where: (r, { and, eq, inArray }) => and(eq(r.ownerId, user.id), inArray(r.id, [...ownedIds])),
      columns: { id: true, tags: true },
    });
    for (const row of rows) {
      const current = row.tags ?? [];
      const next = body.op === 'addTag'
        ? [...new Set([...current, ...body.tags!])]
        : current.filter((tag) => !body.tags!.includes(tag));
      await db.update(s.recipes).set({ tags: next, updatedAt: new Date() }).where(eq(s.recipes.id, row.id));
    }
  } else {
    await db
      .delete(s.collectionRecipes)
      .where(and(eq(s.collectionRecipes.collectionId, body.collectionId!), inArray(s.collectionRecipes.recipeId, [...ownedIds])));
  }
  return c.json({ op: body.op, applied: ownedIds.size, skipped });
});

/** POST /recipes/media — FR-1.5 per-step media upload (multipart image ≤10MB).
 *  Stored in R2 under steps/{userId}/{uuid}.{ext}; returns the public URL the
 *  client passes as steps[].mediaUrl on create/update. */
recipeRoutes.post('/media', async (c) => {
  const user = c.get('user');
  if (!c.env.MEDIA_BUCKET || !c.env.R2_PUBLIC_BASE) throw err.provider('Media storage is not configured on this deployment');
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('media');
  // NOTE: `File` is not in the worker tsconfig lib — duck-type it instead.
  const isUpload = (v: unknown): v is { arrayBuffer: () => Promise<ArrayBuffer>; type: string; size: number } =>
    typeof v === 'object' && v !== null && typeof (v as { arrayBuffer?: unknown }).arrayBuffer === 'function';
  if (!isUpload(file)) throw err.validation('media file is required', { media: ['required'] });
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new ApiError('UNSUPPORTED_MEDIA', `Unsupported media type ${file.type} — jpeg/png/webp only`);
  }
  if (file.size > 10 * 1024 * 1024) throw new ApiError('PAYLOAD_TOO_LARGE', 'Step photos are capped at 10 MB');
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const key = `steps/${user.id}/${crypto.randomUUID()}.${ext}`;
  await c.env.MEDIA_BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
  const base = c.env.R2_PUBLIC_BASE.replace(/\/$/, '');
  return c.json({ url: `${base}/${key}`, key }, 201);
});

/** Read-only migration archive source. A single SQL statement sees a consistent
 * MVCC snapshot across body, children and history (unlike the UI detail view).
 * Returns a deterministic `token` = SHA-256 over the canonical content so the
 * client can prove its archive was sealed against THIS state; finalize-archive
 * recomputes the same token and rejects 409 on any mismatch (atomic conflict
 * protection — a concurrent edit invalidates the token).
 */
recipeRoutes.get('/:id/migration-snapshot', async (c) => {
  const db = c.get('db');
  const user = c.get('user');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  if (!z.string().uuid().safeParse(id).success) throw err.notFound('Recipe not found');
  c.header('Cache-Control', 'no-store');
  const rows = await db.execute(sql`
    SELECT jsonb_build_object(
      'format', 'choply-vault-snapshot-v1',
      'recipe', to_jsonb(r),
      'ingredients', COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.line_order)
        FROM recipe_ingredients i WHERE i.recipe_id = r.id), '[]'::jsonb),
      'steps', COALESCE((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.step_order)
        FROM recipe_steps st WHERE st.recipe_id = r.id), '[]'::jsonb),
      'versions', COALESCE((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.version)
        FROM recipe_versions v WHERE v.recipe_id = r.id), '[]'::jsonb)
    ) AS snapshot
    FROM recipes r
    WHERE r.id = ${id}::uuid AND r.owner_id = ${user.id}::uuid
      AND r.workspace_id IS NULL AND r.deleted_at IS NULL
      AND r.vault_encrypted = false
  `);
  const row = rows[0];
  if (!row) throw err.notFound('Personal plaintext recipe not found');
  const tier = await resolveTier(db, user.id);
  if (!PLANS[tier].vaultEncryption) throw err.entitlementPlan('Recipe encryption (Vault) requires Pro or higher');
  const snapshot = row.snapshot as Record<string, unknown>;
  // Deterministic content fingerprint: excludes bearers (ids, timestamps) so a
  // faithful re-read of unchanged content yields the SAME token, but any edit
  // to body/ingredients/steps/versions changes it.
  const content = { recipe: snapshot.recipe, ingredients: snapshot.ingredients, steps: snapshot.steps, versions: snapshot.versions };
  const token = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  return c.json({ token, ...snapshot });
});

recipeRoutes.get('/:id/versions', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await recipeRow(db, c.req.param('id'), user.id);
  const versions = await db.query.recipeVersions.findMany({
    where: (v, { eq }) => eq(v.recipeId, c.req.param('id')),
    orderBy: (v, { desc }) => [desc(v.version)],
  });
  return c.json({
    data: versions.map((v) => ({
      version: v.version,
      changedAt: v.createdAt,
      changedBy: v.createdBy,
      diffSummary: v.diffSummary ?? null,
    })),
  });
});

recipeRoutes.post('/:id/scale', validate(scaleRecipeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const id = c.req.param('id');
  const tier = await resolveTier(db, user.id);
  const body = c.get('validated') as { servings: number };
  const current = await recipeRow(db, id, user.id);

  // Bulk scaling ×>10 requires ai_pro_plus+ (FR-10.3).
  const factor = body.servings / Number(current.servings ?? 1);
  if (factor > 10 && (tier === 'free' || tier === 'pro')) {
    throw err.entitlementPlan('Scaling above 10× requires ai_pro_plus or Team (FR-10.3)');
  }

  const ingredients = await db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, id) });
  const scaled: { name: string; quantity: number; unit: string | null; ingredientId: string | null }[] = ingredients
    .filter((i) => i.name)
    .map((i) => ({
      // Canonical id rides along (FR-9.3) so the client can re-localize the
      // scaled lines; the authored name is the fallback.
      name: i.name!,
      quantity: scaleQuantity(Number(i.quantity ?? 1), i.unit ?? '', factor, i.name ?? ''),
      unit: i.unit ?? null,
      ingredientId: i.ingredientId ?? null,
    }));

  // FR-10.3 bulk-scale batching advice for ×10+ (commercial mode).
  const advice = batchingAdvice(factor);

  return c.json({
    servings: body.servings,
    ingredients: scaled,
    notes: [
      'Unit-aware rounding applied (FR-10.2). Extract of spices may need adjustment.',
      ...(advice ? [advice.note] : []),
    ],
    ...(advice ? { batches: advice.batches } : {}),
  });
});

/** POST /recipes/:id/predict-servings — FR-10.1 serving prediction. */
recipeRoutes.post('/:id/predict-servings', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipe = await recipeRow(db, c.req.param('id'), user.id);

  const ingredients = await db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, recipe.id) });
  const prediction = predictServings(ingredients.map((i) => ({ name: i.name ?? '', qty: i.quantity != null ? Number(i.quantity) : null, unit: i.unit })));

  // Persist so recipe cards and calendar entries can surface it.
  await db
    .update(s.recipes)
    .set({
      servingPrediction: { serves: prediction.serves, basis: prediction.basis } as never,
      updatedAt: new Date(),
    })
    .where(eq(s.recipes.id, recipe.id));

  return c.json(prediction);
});

recipeRoutes.post('/:id/export.pdf', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const tier = await resolveTier(db, user.id);
  // §9.1 declares `pdfExport` as a boolean per plan. The route compared the
  // tier string instead, which only worked because the flag happened to be
  // false on exactly one plan — a plan-matrix edit would have silently drifted.
  if (!PLANS[tier].pdfExport) throw err.entitlementPlan('PDF export requires Pro or higher (FR-1.8)');

  const recipe = await recipeRow(db, c.req.param('id'), user.id);
  // Inline generation — recipe-sized documents are well under Workers CPU
  // limits and the user gets the file immediately (§9.1 Export recipe PDF).
  const { exportRecipePdf } = await import('../services/pdf');
  const bytes = await exportRecipePdf(db, recipe.id, user.id);
  if (!bytes) throw err.notFound('Recipe not found');

  const filename = `${(recipe.title ?? 'recipe').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'recipe'}.pdf`;
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
});

// ── Collections / folders (FR-1.7) ──────────────────────────────────────────

/** GET /collections — the caller's folders with recipe counts. With
 *  `?recipeId=`, each folder also says whether it holds that recipe. */
recipeRoutes.get('/collections', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const recipeId = c.req.query('recipeId');

  const rows = await db.query.collections.findMany({
    where: (col, { and, eq, isNull }) => and(eq(col.ownerId, user.id), isNull(col.deletedAt)),
    orderBy: (col, { desc }) => [desc(col.createdAt)],
    limit: 100,
  });
  const data = await Promise.all(rows.map(async (col) => {
    const members = await db.query.collectionRecipes.findMany({
      where: (cr, { eq }) => eq(cr.collectionId, col.id),
      columns: { recipeId: true },
    });
    // A deleted recipe leaves its membership row behind; it must not be counted.
    const live = members.length
      ? await db.query.recipes.findMany({
        where: (r, { and, inArray, isNull }) => and(inArray(r.id, members.map((m) => m.recipeId)), isNull(r.deletedAt)),
        columns: { id: true },
      })
      : [];
    return {
      id: col.id, name: col.name, coverUrl: col.coverUrl, recipeCount: live.length, createdAt: col.createdAt,
      ...(recipeId ? { contains: members.some((m) => m.recipeId === recipeId) } : {}),
    };
  }));
  return c.json({ data });
});

recipeRoutes.post('/collections', validate(z.object({ name: z.string().min(1).max(80), coverUrl: z.string().url().optional() })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { name: string; coverUrl?: string };
  const [row] = await db
    .insert(s.collections)
    .values({ ownerId: user.id, workspaceId: c.get('workspaceId') ?? null, name: body.name, coverUrl: body.coverUrl ?? null })
    .returning();
  return c.json({ id: row!.id, name: row!.name }, 201);
});

/** GET /collections/:id — collection detail with its recipes. NF6: when an
 *  ACTIVE paid creator product exists for this collection, only the creator
 *  and paying buyers get the recipe list — everyone else gets 402 with the
 *  product pointer so the client can show the storefront. */
recipeRoutes.get('/collections/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const col = await db.query.collections.findFirst({
    where: (c2, { and, eq, isNull }) => and(eq(c2.id, c.req.param('id')), isNull(c2.deletedAt)),
  });
  if (!col) throw err.notFound('Collection not found');

  const { hasCollectionAccess } = await import('./creator');
  const access = await hasCollectionAccess(db, col.id, user.id);
  if (!access) {
    const [product] = await db
      .select({ id: s.creatorProducts.id, title: s.creatorProducts.title, priceMinor: s.creatorProducts.priceMinor })
      .from(s.creatorProducts)
      .where(and(
        eq(s.creatorProducts.collectionId, col.id),
        eq(s.creatorProducts.type, 'collection'),
        eq(s.creatorProducts.active, true),
      ));
    throw new ApiError('ENTITLEMENT_PLAN_REQUIRED', 'This is a paid creator collection', {
      productId: product?.id ?? null,
      productTitle: product?.title ?? null,
      priceMinor: product?.priceMinor ?? null,
    });
  }

  const members = await db.query.collectionRecipes.findMany({
    where: (cr, { eq }) => eq(cr.collectionId, col.id),
    columns: { recipeId: true },
  });
  const recipesOut = [];
  for (const m of members) {
    const r = await db.query.recipes.findFirst({
      where: (rc, { and, eq, isNull }) => and(eq(rc.id, m.recipeId), isNull(rc.deletedAt)),
      columns: { id: true, title: true, thumbnailUrl: true, cuisine: true, servings: true },
    });
    if (r) recipesOut.push(r);
  }
  return c.json({
    id: col.id,
    name: col.name,
    coverUrl: col.coverUrl,
    recipes: recipesOut,
  });
});

recipeRoutes.post('/collections/:id/recipes', validate(z.object({ recipeIds: z.array(z.string().uuid()).min(1).max(100) })), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const col = await db.query.collections.findFirst({
    where: (cl, { and, eq, isNull }) => and(eq(cl.id, c.req.param('id')), eq(cl.ownerId, user.id), isNull(cl.deletedAt)),
  });
  if (!col) throw err.notFound('Collection not found');
  const { recipeIds } = c.get('validated') as { recipeIds: string[] };

  // Only the caller's own recipes may be filed; existing memberships are no-ops.
  let added = 0;
  for (const [i, rid] of recipeIds.entries()) {
    const owned = await db.query.recipes.findFirst({ where: (r, { and, eq }) => and(eq(r.id, rid), eq(r.ownerId, user.id)), columns: { id: true } });
    if (!owned) continue;
    await db.insert(s.collectionRecipes).values({ collectionId: col.id, recipeId: rid, position: i }).onConflictDoNothing();
    added++;
  }
  return c.json({ ok: true, added }, 201);
});

recipeRoutes.delete('/collections/:id/recipes/:recipeId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const col = await db.query.collections.findFirst({
    where: (cl, { and, eq }) => and(eq(cl.id, c.req.param('id')), eq(cl.ownerId, user.id)),
    columns: { id: true },
  });
  if (!col) throw err.notFound('Collection not found');
  await db.delete(s.collectionRecipes).where(and(eq(s.collectionRecipes.collectionId, col.id), eq(s.collectionRecipes.recipeId, c.req.param('recipeId'))));
  return c.body(null, 204);
});

recipeRoutes.delete('/collections/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // Soft-delete the folder; membership rows go with it. Recipes are untouched.
  const col = await db.query.collections.findFirst({
    where: (cl, { and, eq, isNull }) => and(eq(cl.id, c.req.param('id')), eq(cl.ownerId, user.id), isNull(cl.deletedAt)),
  });
  if (!col) throw err.notFound('Collection not found');
  await db.update(s.collections).set({ deletedAt: new Date() }).where(eq(s.collections.id, col.id));
  return c.body(null, 204);
});

// GET /:id — registered here so the literal /collections/* folder routes above
// match first. Hono is first-registration-wins per method+pattern, so this must
// not precede GET /collections or the latter 404s.
recipeRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  return c.json(await materializeRecipe(db, c.req.param('id'), user.id));
});

recipeRoutes.post('/from-voice', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  // STT provider availability checked BEFORE metering — a config gap should
  // not burn the caller's monthly voice-note quota (§1.7 fail-closed).
  if (!c.env.SARVAM_API_KEY) throw err.provider('Speech-to-text is not configured');

  const tier = await resolveTier(db, user.id);
  // Atomic gate+consume — the STT enqueue is metered (FR-1.6, PRD §9.2).
  await consumeQuota(db, user.id, 'voiceNotesCount', PLANS[tier].voiceNotesPerMonth, 'monthly');

  // Raw audio body: ≤10 min clip, hard 25MB cap (Workers memory ceiling; §6.4.4
  // spirit). Content type must look like audio.
  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  if (!contentType.startsWith('audio/')) {
    throw err.validation('Expected an audio/* body', { body: ['Content-Type must be audio/*'] });
  }
  const durationS = Number(c.req.query('durationS') ?? '0');
  if (!Number.isFinite(durationS) || durationS <= 0 || durationS > 600) {
    throw err.validation('durationS query required (seconds, ≤600 = 10 min)', {
      query: ['durationS'],
    });
  }
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength === 0) throw err.validation('Empty audio body', { body: ['audio'] });
  if (raw.byteLength > 25 * 1024 * 1024) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Voice clips are capped at 25MB / 10 minutes');
  }

  // Persist the audio first (FR-1.6 attaches it to the recipe; §7.1 data
  // minimization: deletable with the recipe or via "delete audio only").
  const ext = contentType.includes('m4a') ? 'm4a' : contentType.includes('mpeg') ? 'mp3' : contentType.includes('wav') ? 'wav' : 'webm';
  const voiceNoteId = crypto.randomUUID();
  const r2Key = `voice/${user.id}/${voiceNoteId}.${ext}`;
  await c.env.MEDIA_BUCKET.put(r2Key, raw);

  const localeHint = c.req.query('locale') || undefined;
  let transcript: string;
  let language = localeHint ?? 'unknown';
  try {
    const { transcribeAudio } = await import('../services/stt');
    const result = await transcribeAudio(new Uint8Array(raw), c.env.SARVAM_API_KEY, { deepgramKey: c.env.DEEPGRAM_API_KEY, mimeType: contentType });
    transcript = result.transcript;
    language = result.language || language;
  } catch (e) {
    // Audio is retained so support can replay; the quota was consumed by a
    // real attempt — surface PROVIDER_ERROR per §1.9.
    console.error('STT failed', e);
    throw err.provider('Speech-to-text failed — please retry');
  }

  await db.insert(s.voiceNotes).values({
    id: voiceNoteId,
    ownerId: user.id,
    purpose: 'recipe_import',
    r2Key,
    transcript,
    locale: language,
    sttProvider: 'sarvam',
    durationS: durationS.toString(),
  } as never);

  const importId = crypto.randomUUID();
  await db.insert(s.imports).values({
    id: importId,
    ownerId: user.id,
    payloadKind: 'voice',
    // Envelope: extraction consumes the transcript; the job links recipe → note.
    rawPayload: JSON.stringify({ transcript, voiceNoteId }),
    status: 'queued',
    platform: 'voice',
    idempotencyKey: crypto.randomUUID(),
  });

  // Kick extraction immediately — without this the queued row waits for cron.
  const { triggerTask } = await import('../services/jobQueue');
  void triggerTask(c.env, 'extract-recipe', { importId });

  // FR-1.6: return the transcript so the cook can see exactly what was heard.
  // It was computed above but discarded, so the UI could only say "queued".
  // `structure: true` additionally runs the LLM structuring pass inline and
  // returns an editable draft — the PRD's "review and save" step, which had no
  // endpoint at all until now.
  // Structuring needs a model key; without one we still return the transcript.
  const geminiKey = c.env.GEMINI_API_KEY;
  const wantsStructure = c.req.query('structure') === 'true' && Boolean(geminiKey);
  if (wantsStructure && geminiKey) {
    try {
      const draft = await structureTranscript(geminiKey, transcript, { language });
      return c.json({ importId, voiceNoteId, status: 'draft', language, transcript, draft }, 200);
    } catch (e) {
      // Structuring failed — still return the transcript so the cook is not
      // left staring at a spinner; they can retry or fall back to the queued
      // import path.
      console.error('[from-voice] structuring failed:', e);
      return c.json({ importId, voiceNoteId, status: 'queued', language, transcript, draft: null }, 200);
    }
  }
  return c.json({ importId, voiceNoteId, status: 'queued', language, transcript }, 202);
});