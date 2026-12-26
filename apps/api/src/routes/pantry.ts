// Route domain: pantry — items CRUD, status views, consume, voice add (API spec §2.7, F8).
import { Hono } from 'hono';
import { eq, or, sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { attachIngredientId } from '../lib/ingredientMatch';
import { trackEvent } from '../lib/metrics';
import { consumeQuota } from '../services/billingService';
import { generateJsonAcrossChain } from '../lib/gemini';
import { isoDate, qualityFor, readProduct, type ScannedProduct } from '../services/productScan';
import {
  PLANS, pantryItemInputSchema, consumeSchema, pageEnvelope, convertToUnit, pantryPatchSchema, pantryFromRecipeSchema, scaleQuantity, ANALYTICS_EVENTS,
} from '@choply/shared';

export const pantryRoutes = new Hono<{ Bindings: Env }>();

function toView(item: typeof s.pantryItems.$inferSelect, updatedBy?: string | null) {
  const quantity = Number(item.quantity);
  const low = item.lowThreshold ? Number(item.lowThreshold) : null;
  // FR-8.2: low-stock (at/below threshold) reads as run_out — identical to
  // deriveStatus() so list rows and /views/:view never disagree (M-F8.2).
  const status =
    (item.status as string) === 'run_out' ? 'run_out'
      : low !== null && quantity <= low ? 'run_out'
        : (item.status as string);
  return {
    id: item.id,
    name: item.customName ?? 'item',
    ingredientId: item.ingredientId ?? null,
    quantity: { value: quantity, unit: item.unit },
    quality: item.quality,
    mfgDate: item.mfgDate,
    expiryDate: item.expiryDate,
    location: item.location,
    brand: item.brand ?? null,
    barcode: item.barcode ?? null,
    purchasePriceInr: item.purchasePriceMinor ? item.purchasePriceMinor / 100 : null,
    lowStockThreshold: low,
    status,
    updatedBy: updatedBy ?? null,
    updatedAt: item.updatedAt,
  };
}

/** FR-8.6 change attribution: latest pantry_transactions actor per item. */
async function updatedByMap(db: DbClient, itemIds: string[]): Promise<Record<string, string>> {
  if (itemIds.length === 0) return {};
  const rows = await db.query.pantryTransactions.findMany({
    where: (t, { inArray }) => inArray(t.pantryItemId, itemIds),
    orderBy: (t, { desc }) => [desc(t.createdAt)],
    limit: Math.min(itemIds.length * 5, 500),
    columns: { pantryItemId: true, actorId: true },
  });
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (r.pantryItemId && r.actorId && !out[r.pantryItemId]) out[r.pantryItemId] = r.actorId;
  }
  return out;
}

/** FR-8.6: resolve a pantry item in personal or workspace scope. Workspace
 *  edits require an editor+ role (owner/admin/editor); members read-only. */
async function scopedItem(db: DbClient, id: string, userId: string, wsId: string | null, role: string | null, mutate: boolean) {
  const existing = await db.query.pantryItems.findFirst({
    where: (p, { and, eq, isNull }) => and(eq(p.id, id), isNull(p.deletedAt)),
  });
  if (!existing) throw err.notFound('Pantry item not found');
  if (wsId) {
    if (existing.workspaceId !== wsId) throw err.notFound('Pantry item not found');
    if (mutate && role !== 'owner' && role !== 'admin' && role !== 'editor') {
      throw err.wsRoleRequired('pantry.write');
    }
    return existing;
  }
  if (existing.ownerId !== userId) throw err.notFound('Pantry item not found');
  return existing;
}

/** Workspace writes require pantry.write; members are read-only. The POST
 *  routes only checked membership, so a read-only member could add items. */
function assertPantryWrite(c: import('hono').Context): void {
  if (c.get('workspaceId') && !(c.get('workspacePermissions') ?? []).includes('pantry.write')) {
    throw err.wsRoleRequired('pantry.write');
  }
}

/**
 * FR-9.3 — canonical ingredient autocomplete.
 *
 * The canonical ontology (`ingredients` + `ingredient_names`, ~500 entries ×
 * 36 locales) was seeded and used for READ-side localization, but nothing
 * exposed it to the client, so a cook typing "onion" could never link a line
 * to the canonical row. That link is what makes allergen data, nutrition,
 * unit conversion and localized names work — a wrongly-linked ingredient
 * silently corrupts all four.
 *
 * GET /pantry/ingredients/search?q=…&locale=…&limit=…
 *   → { data: [{ id, name, locale, canonicalKey, category }] }
 *
 * Matching is prefix-first on the localized name, then canonical key, and it
 * is scoped to the caller's locale with the English name as a fallback (the
 * same rule the pantry read path uses) so the picker never returns a row the
 * user cannot read.
 */
pantryRoutes.get('/ingredients/search', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const q = (c.req.query('q') ?? '').trim();
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') ?? 20) || 20));
  if (q.length < 1) return c.json({ data: [] });

  const locale = (c.req.query('locale') ?? 'en').slice(0, 5);
  const prefix = `${q}%`;
  const contains = `%${q}%`;
  const rows = await db.execute(sql`
    SELECT i.id::text            AS id,
           n.name                AS name,
           n.locale              AS locale,
           i.canonical_key       AS "canonicalKey",
           i.category            AS category,
           CASE WHEN n.name ILIKE ${prefix} THEN 0 ELSE 1 END AS rank
    FROM ingredient_names n
    JOIN ingredients i ON i.id = n.ingredient_id
    WHERE n.name ILIKE ${contains}
      AND (n.locale = ${locale} OR n.locale = 'en')
      AND (n.is_user_defined = false OR n.owner_id = ${c.get('user').id}::uuid)
    ORDER BY rank, length(n.name), n.name
    LIMIT ${limit}
  `);
  const data = (rows as Array<Record<string, unknown>>).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    locale: r.locale as string,
    canonicalKey: r.canonicalKey as string,
    category: (r.category as string) ?? null,
  }));
  return c.json({ data });
});

pantryRoutes.get('/items', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const wsId = c.get('workspaceId');
  const rows = await db.query.pantryItems.findMany({
    where: (p, { and, eq, isNull }) => {
      const conds = [isNull(p.deletedAt)];
      conds.push(wsId ? eq(p.workspaceId, wsId) : eq(p.ownerId, user.id));
      const status = c.req.query('status');
      if (status) conds.push(eq(p.status, status));
      return and(...conds);
    },
    orderBy: (p, { desc }) => [desc(p.updatedAt)],
    limit: 25,
  });

  // FR-9.3 ingredient localization: prefer the caller's locale display name
  // (user-defined alias first), falling back to the stored name.
  const locale = (await db.query.userSettings.findFirst({ where: (us, { eq }) => eq(us.userId, user.id), columns: { uiLocale: true } }))?.uiLocale ?? 'en';
  const names = await localizedNames(db, rows.map((r) => r.ingredientId).filter((x): x is string => x != null), locale);
  const actors = await updatedByMap(db, rows.map((r) => r.id));

  return c.json(pageEnvelope(rows.map((r) => ({ ...toView(r, actors[r.id]), name: names[r.ingredientId ?? ''] ?? toView(r, actors[r.id]).name })), null));
});

/** Map canonical ingredient ids → localized display names for the locale. */
async function localizedNames(db: DbClient, ingredientIds: string[], locale: string): Promise<Record<string, string>> {
  if (ingredientIds.length === 0) return {};
  const rows = await db.query.ingredientNames.findMany({
    where: (n, { and, inArray, eq }) =>
      and(inArray(n.ingredientId, ingredientIds), or(eq(n.locale, locale), eq(n.locale, 'en'))),
  });
  const out: Record<string, string> = {};
  // Locale match wins over English fallback.
  for (const row of rows.sort((a, _b) => (a.locale === locale ? -1 : 1))) {
    if (!out[row.ingredientId]) out[row.ingredientId] = row.name;
  }
  return out;
}

pantryRoutes.post('/items', validate(pantryItemInputSchema), async (c) => {
  const user = c.get('user');
  assertPantryWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].pantryItemsMax;
  if (cap !== -1) {
    const count = await db.query.pantryItems.findMany({
      where: (p, { and, eq, isNull }) => and(eq(p.ownerId, user.id), isNull(p.deletedAt)),
      columns: { id: true },
    });
    if (count.length >= cap) throw err.entitlementLimit(`Pantry item limit reached (${cap} on ${tier})`, { limit: cap, used: count.length });
  }

  const body = c.get('validated') as {
    name: string;
    ingredientId?: string;
    quantity: { value: number; unit: string };
    quality: string;
    mfgDate?: string;
    expiryDate?: string;
    location: string;
    brand?: string;
    barcode?: string;
    purchasePriceInr?: number;
    lowStockThreshold?: number;
  };

  const [row] = await db
    .insert(s.pantryItems)
    .values({
      ownerId: user.id,
      workspaceId: c.get('workspaceId') ?? null,
      // FR-9.3: link the row to the canonical ontology so the list can show a
      // localized name. Previously always null, so localization never applied
      // to user-added items.
      ingredientId: await attachIngredientId(db, body.ingredientId, body.name, user.id),
      customName: body.name,
      quantity: String(body.quantity.value),
      unit: body.quantity.unit,
      quality: body.quality,
      mfgDate: body.mfgDate ?? null,
      expiryDate: body.expiryDate ?? null,
      location: body.location,
      lowThreshold: body.lowStockThreshold !== undefined ? String(body.lowStockThreshold) : null,
      brand: body.brand ?? null,
      barcode: body.barcode ?? null,
      purchasePriceMinor: body.purchasePriceInr !== undefined ? Math.round(body.purchasePriceInr * 100) : null,
      addedVia: 'manual',
    })
    .returning();
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.inventoryAdded, { workspace: !!c.get('workspaceId') });
  return c.json({ data: [toView(row!)] }, 201);
});

/**
 * POST /pantry/items/from-recipe — "Add to pantry" straight from a recipe
 * (FR-8.6, the counterpart of POST /consume).
 *
 * This route did not exist: the pantry could only be filled one hand-typed
 * item at a time, and the mirror operation (`/consume`, which decrements stock
 * after cooking) was fully implemented. Quantities scale to `servings`,
 * optional ingredients are skipped by default, and the plan's
 * `pantryItemsMax` cap is enforced against the *resulting* count rather than
 * inserting past the limit.
 */
pantryRoutes.post('/items/from-recipe', validate(pantryFromRecipeSchema), async (c) => {
  const user = c.get('user');
  assertPantryWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as {
    recipeId: string;
    servings?: number;
    includeOptional: boolean;
    location: 'fridge' | 'pantry' | 'freezer';
    quality: 'fresh' | 'good' | 'use_soon' | 'poor';
    expiryDays?: number;
  };

  // Ownership: personal recipes only (a workspace recipe needs workspace RBAC,
  // which the pantry write path already applies via the workspaceId header).
  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, body.recipeId), eq(r.ownerId, user.id)),
  });
  if (!recipe) throw err.notFound('Recipe not found');

  const lines = await db.query.recipeIngredients.findMany({
    where: (i, { eq }) => eq(i.recipeId, body.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });
  if (lines.length === 0) throw err.validation('Recipe has no ingredients to add');

  const baseServings = recipe.servings ? Number(recipe.servings) : null;
  const factor =
    body.servings && baseServings && baseServings > 0 ? body.servings / baseServings : 1;

  // Optional ingredients are for seasoning choices, not stock.
  const wanted = body.includeOptional
    ? lines
    : lines.filter((l) => !(l as { optional?: boolean | null }).optional);

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].pantryItemsMax;
  let existing = 0;
  if (cap !== -1) {
    const rows = await db.query.pantryItems.findMany({
      where: (p, { and, eq, isNull }) => and(eq(p.ownerId, user.id), isNull(p.deletedAt)),
      columns: { id: true },
    });
    existing = rows.length;
  }

  const workspaceId = c.get('workspaceId') ?? null;
  const expiry = body.expiryDays
    ? new Date(Date.now() + body.expiryDays * 86_400_000).toISOString()
    : null;

  const created = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const line of wanted) {
    // A unit-less ingredient ("salt to taste") has no meaningful stock level,
    // so it cannot become a countable pantry row.
    if (!line.unit) {
      skipped.push({ name: line.name ?? 'Ingredient', reason: 'no_unit' });
      continue;
    }
    if (cap !== -1 && existing >= cap) {
      skipped.push({ name: line.name ?? 'Ingredient', reason: 'plan_limit' });
      continue;
    }
    const [row] = await db
      .insert(s.pantryItems)
      .values({
        ownerId: user.id,
        workspaceId,
        ingredientId: await attachIngredientId(db, line.ingredientId, line.name ?? '', user.id),
        customName: line.name ?? 'Ingredient',
        // Scale to the requested servings with the same unit-aware rounding
        // the /consume path uses, so spices and leaveners do not scale
        // linearly and a 2x recipe does not tell you to double the salt.
        quantity: String(scaleQuantity(Number(line.quantity ?? 1), line.unit ?? '', factor)),
        unit: line.unit,
        quality: body.quality as string,
        location: body.location,
        expiryDate: expiry,
        addedVia: 'recipe',
      })
      .returning();
    existing += 1;
    if (row) created.push(toView(row));
  }

  return c.json(
    {
      data: created,
      skipped,
      // Partial success is normal (plan cap, unit-less lines); the client
      // reports both halves rather than pretending it was all-or-nothing.
      addedCount: created.length,
      skippedCount: skipped.length,
      limitReached: skipped.some((x) => x.reason === 'plan_limit'),
    },
    201,
  );
});

pantryRoutes.patch('/items/:id', validate(pantryPatchSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  // FR-8.6: personal items by owner; workspace items editable by editor+.
  await scopedItem(db, id, user.id, c.get('workspaceId') ?? null, c.get('workspaceRole') ?? null, true);

  const body = c.get('validated') as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (body.quantity && typeof body.quantity === 'object') {
    patch.quantity = String((body.quantity as { value: number }).value);
    patch.unit = (body.quantity as { unit: string }).unit;
  }
  for (const key of ['quality', 'location', 'brand', 'barcode', 'mfgDate', 'expiryDate'] as const) {
    if (body[key] !== undefined) patch[key] = body[key];
  }
  if (body.lowStockThreshold !== undefined) patch.lowThreshold = String(body.lowStockThreshold);
  if (body.purchasePriceInr !== undefined) patch.purchasePriceMinor = Math.round(Number(body.purchasePriceInr) * 100);
  patch.updatedAt = new Date();

  const [row] = await db.update(s.pantryItems).set(patch as never).where(eq(s.pantryItems.id, id)).returning();
  // FR-8.6 attribution: manual edits append a ledger row (doc enum value).
  await db.insert(s.pantryTransactions).values({
    pantryItemId: id,
    delta: '0',
    reason: 'manual_adjust',
    refId: null,
    actorId: user.id,
  });
  return c.json(toView(row!, user.id));
});

pantryRoutes.delete('/items/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  await scopedItem(db, id, user.id, c.get('workspaceId') ?? null, c.get('workspaceRole') ?? null, true);
  await db.update(s.pantryItems).set({ deletedAt: new Date() }).where(eq(s.pantryItems.id, id));
  return c.body(null, 204);
});

pantryRoutes.post('/consume', idempotency(), validate(consumeSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    items: { pantryItemId: string; quantity: { value: number; unit: string } }[];
    sourceSessionId?: string;
    sourceEntryId?: string;
  };

  // §9.6 declares `consumeStockAfterCook: false` on Free: pantry stock should
  // not decrement automatically on Free. Enforced on the endpoint the partner
  // session and recipe-booking flows both call.
  const consumeTier = await resolveTier(db, user.id);
  if (!PLANS[consumeTier].consumeStockAfterCook) {
    throw err.entitlementPlan('Automatic stock consumption after cooking requires Pro or higher (FR-8.6)');
  }

  const updated = [];
  for (const req of body.items) {
    // FR-8.6: consume works in personal scope or workspace scope (editor+).
    const wsId = c.get('workspaceId') ?? null;
    const item = await db.query.pantryItems.findFirst({
      where: (p, { and, eq, isNull }) => {
        const conds = [eq(p.id, req.pantryItemId), isNull(p.deletedAt)];
        conds.push(wsId ? eq(p.workspaceId, wsId) : eq(p.ownerId, user.id));
        return and(...conds);
      },
    });
    if (!item) continue;
    if (wsId) {
      const role = c.get('workspaceRole') ?? null;
      if (role !== 'owner' && role !== 'admin' && role !== 'editor') continue;
    }
    // FR-8.4: convert the requested quantity into the item's stored unit
    // (1 katori → 150 ml); incompatible units keep the legacy assumption.
    const inItemUnit = convertToUnit(req.quantity.value, req.quantity.unit, item.unit) ?? req.quantity.value;
    const delta = -inItemUnit;
    const next = Number(item.quantity) + delta;
    await db
      .update(s.pantryItems)
      .set({ quantity: String(Math.max(0, next)), status: next <= 0 ? 'run_out' : (item.status as string), updatedAt: new Date() })
      .where(eq(s.pantryItems.id, item.id));
    await db.insert(s.pantryTransactions).values({
      pantryItemId: item.id,
      delta: String(delta),
      reason: 'cooked', // docs/05 §9 enum: cooked|restock|manual_adjust|expired_discard
      refId: body.sourceSessionId ?? body.sourceEntryId ?? null,
      actorId: user.id,
    });
    updated.push((await db.query.pantryItems.findFirst({ where: (p, { eq }) => eq(p.id, item.id) }))!);
  }

  return c.json({ updated: updated.map((u) => toView(u)) });
});

/** Derive pantry status from qty/expiry — mirrors expirySweep logic (FR-8.2). */
function deriveStatus(item: { quantity: string; expiryDate: string | null; lowThreshold: string | null; status: string }, warningDays: number): string {
  const qty = Number(item.quantity);
  if (qty <= 0) return 'run_out';
  if (item.lowThreshold && qty <= Number(item.lowThreshold)) return 'run_out';
  if (item.expiryDate) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const exp = new Date(item.expiryDate); exp.setHours(0, 0, 0, 0);
    if (exp < today) return 'expired';
    const diffDays = Math.round((exp.getTime() - today.getTime()) / 86400000);
    if (diffDays <= warningDays) return 'expiring_soon';
  }
  return 'in_stock';
}

pantryRoutes.get('/views/:view', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const view = c.req.param('view');
  if (!['in_stock', 'missing', 'run_out', 'expired', 'expiring_soon'].includes(view)) {
    throw err.validation(`Unknown view: ${view}`, { view: ['in_stock|missing|run_out|expired|expiring_soon'] });
  }

  const wsId = c.get('workspaceId');
  // Pull all non-deleted items for the scope, derive status in-memory (handles
  // items whose stored status is stale between sweeps — FR-8.2 acceptance: past-expiry
  // appears in Expired immediately, not after cron).
  const all = await db.query.pantryItems.findMany({
    where: (p, { and, isNull, eq }) => and(isNull(p.deletedAt), wsId ? eq(p.workspaceId, wsId) : eq(p.ownerId, user.id)),
    orderBy: (p, { desc }) => [desc(p.updatedAt)],
  });
  // Fetch warning window from user settings (default 3)
  const settings = await db.query.userSettings.findFirst({ where: (s, { eq }) => eq(s.userId, user.id) });
  const warningDays = settings?.expiryWarningDays ?? 3;
  if (view === 'missing') {
    // Missing = needed by planned calendar/recipe but absent (FR-8.2 + 05 §9.5).
    // Compute from calendar entries in the next 7 days + saved recipes' ingredients
    // that have no matching pantry item by ingredientId or customName.
    const today = new Date().toISOString().slice(0, 10);
    const entries = await db.query.calendarEntries.findMany({
      where: (e, { and, eq, gte, isNull }) => and(
        isNull(e.deletedAt),
        wsId ? eq(e.workspaceId, wsId) : eq(e.ownerId, user.id),
        gte(e.date, today),
      ),
    });
    const needed = new Map<string, { name: string; ingredientId: string | null; neededBy: { source: string; refId: string; date?: string }[] }>();
    for (const e of entries) {
      const ingredients = await db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, e.recipeId) });
      for (const ing of ingredients) {
        const key = ing.ingredientId ?? (ing.name ?? '').toLowerCase();
        if (!needed.has(key)) needed.set(key, { name: ing.name ?? 'ingredient', ingredientId: ing.ingredientId ?? null, neededBy: [] });
        needed.get(key)!.neededBy.push({ source: 'calendar', refId: e.id, date: e.date });
      }
    }
    const pantryKeys = new Set(all.filter((p) => deriveStatus(p as never, warningDays) !== 'run_out' && deriveStatus(p as never, warningDays) !== 'expired').map((p) => p.ingredientId ?? (p.customName ?? '').toLowerCase()));
    const missing = [...needed.entries()].filter(([k]) => !pantryKeys.has(k)).map(([, v]) => v);
    return c.json({ data: missing });
  }

  const filtered = all.filter((r) => deriveStatus(r as never, warningDays) === view);
  const actors = await updatedByMap(db, filtered.map((r) => r.id));
  return c.json({ data: filtered.map((r) => toView(r, actors[r.id])) });
});

// ── FR-8.3 voice entry: STT → structured line items → review payload ──

pantryRoutes.post('/from-voice', idempotency(), async (c) => {
  const user = c.get('user');
  assertPantryWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.SARVAM_API_KEY) throw err.provider('Speech-to-text is not configured');

  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  if (!contentType.startsWith('audio/')) {
    throw err.validation('Expected an audio/* body', { body: ['Content-Type must be audio/*'] });
  }
  const raw = await c.req.arrayBuffer();
  if (raw.byteLength === 0) throw err.validation('Empty audio body', { body: ['audio'] });
  if (raw.byteLength > 25 * 1024 * 1024) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Voice clips are capped at 25MB');
  }

  // Voice-note quota shared with recipe dictation (docs/06 §2.7).
  const tier = await resolveTier(db, user.id);
  await consumeQuota(db, user.id, 'voiceNotesCount', PLANS[tier].voiceNotesPerMonth, 'monthly');

  const { transcribeAudio } = await import('../services/stt');
  let transcript: string;
  try {
    const result = await transcribeAudio(new Uint8Array(raw), c.env.SARVAM_API_KEY, { deepgramKey: c.env.DEEPGRAM_API_KEY, mimeType: c.req.header('Content-Type') ?? undefined });
    transcript = result.transcript;
  } catch (e) {
    console.error('[pantry] STT failed', e);
    throw err.provider('Speech-to-text failed — please retry');
  }

  const voiceNoteId = crypto.randomUUID();
  await db.insert(s.voiceNotes).values({
    id: voiceNoteId,
    ownerId: user.id,
    purpose: 'pantry_add',
    r2Key: `voice/${user.id}/${voiceNoteId}.webm`,
    transcript,
    locale: c.req.query('locale') ?? 'unknown',
    sttProvider: 'sarvam',
    durationS: c.req.query('durationS') ?? null,
  } as never);

  // Structure the transcript into line items — Gemini when available,
  // deterministic "qty unit name" parsing as the offline fallback.
  let items: Array<{ name: string; quantity?: number | null; unit?: string | null }> = [];
  const GEMINI_RE = /\d+(?:\.\d+)?\s*(?:kg|kgs|g|gm|grams?|l|ml|pcs?|pieces?|packets?|packs?|dozen|cups?|tbsp|tsp)?\s+[a-z\u0900-\u097F]+/gi;
  if (c.env.GEMINI_API_KEY) {
    try {
      const out = (await generateJsonAcrossChain(c.env.GEMINI_API_KEY, {
        systemInstruction: { parts: [{ text: 'Extract grocery items from a spoken list. Respond ONLY with JSON {"items":[{"name":string,"quantity":number|null,"unit":string|null}]}. Preserve the language for names.' }] },
        contents: [{ role: 'user', parts: [{ text: transcript.slice(0, 4000) }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
      }, 'extraction_text')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
      const parsed = JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}') as { items?: typeof items };
      items = Array.isArray(parsed.items) ? parsed.items.slice(0, 40) : [];
    } catch (e) {
      console.warn('[pantry] gemini structuring failed:', e instanceof Error ? e.message : e);
    }
  }
  if (items.length === 0) {
    items = (transcript.match(GEMINI_RE) ?? []).slice(0, 40).map((m) => {
      const parts = m.trim().split(/\s+/);
      const qtyIdx = parts.findIndex((p) => /^\d/.test(p));
      const name = parts.filter((_, i) => i !== qtyIdx && !/^(kg|kgs|g|gm|grams?|l|ml|pcs?|pieces?|packets?|packs?|dozen|cups?|tbsp|tsp)$/i.test(parts[i]!)).join(' ');
      return { name: name || m.trim(), quantity: qtyIdx >= 0 ? Number(parts[qtyIdx]) : null, unit: /kg|g|ml|l|dozen|cup|tbsp|tsp/i.test(m) ? (m.match(/kg|kgs|g|gm|ml|l\b|dozen|cup|tbsp|tsp/i)?.[0] ?? null) : null };
    }).filter((i) => i.name.length > 1);
  }

  return c.json({
    transcript,
    voiceNoteId,
    items,
    note: 'Review and confirm — POST accepted items to /pantry/items.',
  }, 201);
});

/** Base64 without Node's Buffer (Workers-safe): chunked binary → btoa. */
function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/**
 * FR-8.3 receipt-photo entry: multipart image → Gemini vision OCR →
 * structured line items for review. Mirrors /from-voice exactly — nothing is
 * written to the pantry until the client POSTs accepted items, and the
 * inventory_added{mode:'receipt'} analytics ride the client confirm path.
 */
pantryRoutes.post('/from-receipt', idempotency(), async (c) => {
  const user = c.get('user');
  assertPantryWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.GEMINI_API_KEY) throw err.provider('Receipt scanning is not configured on this deployment');

  const contentType = (c.req.header('Content-Type') ?? '').toLowerCase();
  if (!contentType.includes('multipart/form-data')) {
    throw err.validation('Expected a multipart/form-data body with an image part', { body: ['Content-Type must be multipart/form-data'] });
  }
  const form = await c.req.formData();
  const file = form.get('image') ?? form.get('receipt') ?? form.get('file');
  if (!file || typeof file === 'string') {
    throw err.validation('image file part required', { image: ['required'] });
  }
  const bytes = new Uint8Array(await (file as File).arrayBuffer());
  if (bytes.byteLength === 0) throw err.validation('Empty image', { image: ['empty'] });
  if (bytes.byteLength > 10 * 1024 * 1024) {
    throw new ApiError('PAYLOAD_TOO_LARGE', 'Receipt images are capped at 10MB');
  }
  const mime = (file as File).type || 'image/jpeg';
  if (!/^image\/(jpeg|png|webp|heic)$/i.test(mime)) {
    throw err.validation(`Unsupported image type ${mime}`, { image: ['jpeg|png|webp|heic'] });
  }

  // Pantry-write entitlement consistent with POST /items (PRD §9.5): the
  // receipt flow is review-then-confirm, but a caller already at their plan
  // cap cannot add more items — fail closed here, not at confirm time.
  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].pantryItemsMax;
  if (cap !== -1) {
    const count = await db.query.pantryItems.findMany({
      where: (p, { and, eq, isNull }) => and(eq(p.ownerId, user.id), isNull(p.deletedAt)),
      columns: { id: true },
    });
    if (count.length >= cap) throw err.entitlementLimit(`Pantry item limit reached (${cap} on ${tier})`, { limit: cap, used: count.length });
  }

  // Vision pass: OCR + line-item structuring in one call. Prices are captured
  // when legible (they feed Budget Agent via purchasePriceInr on accept).
  // Base64 without Node Buffer (Workers-safe): chunked binary → btoa.
  let items: Array<{ name: string; quantity: number | null; unit: string | null; priceInr: number | null }> = [];
  try {
    const b64 = toBase64(bytes);
    const out = (await generateJsonAcrossChain(c.env.GEMINI_API_KEY, {
      systemInstruction: { parts: [{ text: 'You are a grocery-receipt parser. Respond ONLY with JSON {"items":[{"name":string,"quantity":number|null,"unit":string|null,"priceInr":number|null}]}. Read every purchased food item; skip taxes/totals/non-food lines. Preserve item language.' }] },
      contents: [{ role: 'user', parts: [{ text: 'Parse this grocery receipt.' }, { inlineData: { mimeType: mime, data: b64 } }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    }, 'extraction_image')) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const parsed = JSON.parse(out.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}') as { items?: Array<{ name?: unknown; quantity?: unknown; unit?: unknown; priceInr?: unknown }> };
    const rawItems = Array.isArray(parsed.items) ? parsed.items.slice(0, 60) : [];
    // Normalize to the {name,quantity,unit,priceInr} contract (nulls for gaps).
    items = rawItems
      .filter((i) => typeof i?.name === 'string' && (i.name as string).trim().length > 0)
      .map((i) => ({
        name: (i.name as string).trim().slice(0, 200),
        quantity: typeof i.quantity === 'number' && Number.isFinite(i.quantity) ? i.quantity : null,
        unit: typeof i.unit === 'string' && i.unit.trim() ? i.unit.trim().slice(0, 30) : null,
        priceInr: typeof i.priceInr === 'number' && Number.isFinite(i.priceInr) ? i.priceInr : null,
      }));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    console.error('[pantry] receipt parse failed:', e instanceof Error ? e.message : e);
    throw err.provider('Receipt parsing failed — please retry or enter items manually');
  }

  return c.json({
    itemCount: items.length,
    items,
    note: 'Review and confirm — POST accepted items to /pantry/items.',
  }, 201);
});

/** Photo limits for one scan. Inline image data is capped by the provider, so
 *  the total matters as much as each file. */
const SCAN_MAX_PHOTOS = 6;
const SCAN_MAX_BYTES = 8 * 1024 * 1024;
const SCAN_MAX_TOTAL_BYTES = 14 * 1024 * 1024;

/**
 * POST /pantry/scan — photos of ONE product (several sides are fine) become one
 * pantry item, written straight away. The response carries the row so the app
 * can show what was read and offer to change or remove it.
 */
pantryRoutes.post('/scan', idempotency(), async (c) => {
  const user = c.get('user');
  assertPantryWrite(c);
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  if (!c.env.GEMINI_API_KEY) throw err.provider('Product scanning is not configured on this deployment');
  if (!(c.req.header('Content-Type') ?? '').toLowerCase().includes('multipart/form-data')) {
    throw err.validation('Expected a multipart/form-data body with image parts', { body: ['Content-Type must be multipart/form-data'] });
  }

  const form = await c.req.formData();
  const files = (form.getAll('image') as unknown as Array<File | string>).filter((f): f is File => typeof f !== 'string');
  if (files.length === 0) throw err.validation('At least one image is required', { image: ['required'] });
  if (files.length > SCAN_MAX_PHOTOS) throw err.validation(`Send at most ${SCAN_MAX_PHOTOS} photos of one product`, { image: ['too many'] });

  let total = 0;
  const images: Array<{ mimeType: string; data: string }> = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) throw err.validation('Empty image', { image: ['empty'] });
    total += bytes.byteLength;
    if (bytes.byteLength > SCAN_MAX_BYTES || total > SCAN_MAX_TOTAL_BYTES) {
      throw new ApiError('PAYLOAD_TOO_LARGE', 'Photos are too large — use fewer or smaller ones');
    }
    const mimeType = file.type || 'image/jpeg';
    if (!/^image\/(jpeg|png|webp|heic)$/i.test(mimeType)) {
      throw err.validation(`Unsupported image type ${mimeType}`, { image: ['jpeg|png|webp|heic'] });
    }
    images.push({ mimeType, data: toBase64(bytes) });
  }

  // The plan cap is checked before the photos are read: a full pantry cannot
  // take the item, so there is nothing worth scanning for.
  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].pantryItemsMax;
  if (cap !== -1) {
    const count = await db.query.pantryItems.findMany({
      where: (p, { and, eq, isNull }) => and(eq(p.ownerId, user.id), isNull(p.deletedAt)),
      columns: { id: true },
    });
    if (count.length >= cap) throw err.entitlementLimit(`Pantry item limit reached (${cap} on ${tier})`, { limit: cap, used: count.length });
  }

  let product: ScannedProduct | null;
  try {
    product = await readProduct(c.env.GEMINI_API_KEY, images);
  } catch (e) {
    console.error('[pantry] product scan failed:', e instanceof Error ? e.message : e);
    throw err.provider('The scan could not be read — please try again or add the item by hand');
  }
  if (!product) {
    throw err.validation('No product could be recognised. Photograph the front label clearly.', { image: ['unrecognised'] });
  }

  const today = isoDate(form.get('today')) ?? new Date().toISOString().slice(0, 10);
  const [row] = await db
    .insert(s.pantryItems)
    .values({
      ownerId: user.id,
      workspaceId: c.get('workspaceId') ?? null,
      ingredientId: await attachIngredientId(db, undefined, product.name, user.id),
      customName: product.name,
      quantity: String(product.quantity),
      unit: product.unit,
      quality: qualityFor(product.expiryDate, today),
      mfgDate: product.mfgDate,
      expiryDate: product.expiryDate,
      location: product.location,
      brand: product.brand,
      barcode: product.barcode,
      purchasePriceMinor: product.priceInr !== null ? Math.round(product.priceInr * 100) : null,
      addedVia: 'scan',
    })
    .returning();
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.inventoryAdded, { mode: 'scan', workspace: !!c.get('workspaceId') });
  return c.json({ item: toView(row!), expiryEstimated: product.expiryEstimated, photos: images.length }, 201);
});
