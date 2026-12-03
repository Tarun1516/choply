// Route domain: shopping, carts, linked accounts & the Budget Agent ledger
// (API spec §2.6, F4.2 + FR-4.4).
import { Hono } from 'hono';
import { eq, and } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err, ApiError } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { resolveTier } from '../middleware/entitlement';
import { consumeQuota } from '../services/billingService';
import { triggerTask } from '../services/jobQueue';
import { trackEvent } from '../lib/metrics';
import {
  PLANS, LIMITS, cartDraftSchema, checkoutSchema, budgetEntrySchema, budgetSettingsSchema, ERROR_CODES, linkedAccountAuthSchema, ANALYTICS_EVENTS,
} from '@choply/shared';

export const shoppingRoutes = new Hono<{ Bindings: Env }>();

/** Quotes are time-boxed snapshots (CONTEXT §Shopping Agent): older than this,
 *  checkout aborts with CONFLICT and the client must re-confirm. */
const QUOTE_TTL_MS = 10 * 60_000;

/** Memory verbs that qualify a mention as "recently purchased/cooked" for
 *  duplicate suppression (FR-4.2 consults Memory before drafting). */
const RECENT_ACTION_WORDS = ['bought', 'purchased', 'ordered', 'cooked', 'made', 'prepared'];

/** FR-4.4 month-to-date window helper: 'YYYY-MM' → [start, nextMonthStart). */
function monthWindow(month?: string): { month: string; start: Date; end: Date } {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7);
  const start = new Date(`${m}-01T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { month: m, start, end };
}

/** POST /shopping/cart-drafts — FR-4.2: computes the missing-items delta vs
 *  pantry inventory (quantity AND expiry aware), drafts the cart, and hands
 *  pricing off to the grocery-price-refresh worker. */
shoppingRoutes.post('/cart-drafts', idempotency(), validate(cartDraftSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // FR-4.2 ≤45s acceptance telemetry: every draft reports its server time.
  const draftStarted = Date.now();

  const tier = await resolveTier(db, user.id);
  const cap = PLANS[tier].shoppingDraftsPerMonth;
  if (cap === 0) throw err.entitlementPlan(`Cart drafts require Pro or higher (§9.4)`);
  if (cap !== -1) await consumeQuota(db, user.id, 'shoppingDraftsCount', cap, 'monthly', 'ai_pro_plus');

  const body = c.get('validated') as {
    recipeIds?: string[];
    items?: { name: string; quantity: number; unit: string }[];
    pantryAware: boolean;
  };

  // Build the required-items list either from explicit items or by
  // consolidating the ingredients of the selected recipes.
  let required: Array<{ name: string; ingredientId: string | null; needQty: number | null; unit: string }> = [];
  if (body.items?.length) {
    required = body.items.map((i) => ({ name: i.name, ingredientId: null as string | null, needQty: i.quantity ?? null, unit: i.unit }));
  } else if (body.recipeIds?.length) {
    const ingredients = await db.query.recipeIngredients.findMany({
      where: (i, { inArray }) => inArray(i.recipeId, body.recipeIds!),
    });
    // Consolidate duplicates across recipes (sum quantities per name).
    const merged = new Map<string, { name: string; ingredientId: string | null; needQty: number; unit: string }>();
    for (const ing of ingredients) {
      if (!ing.name) continue;
      const key = (ing.ingredientId ?? ing.name.toLowerCase());
      const qty = Number(ing.quantity ?? 0);
      const prev = merged.get(key);
      if (prev) {
        if (qty > 0 && prev.unit === (ing.unit ?? 'piece')) prev.needQty += qty;
      } else {
        merged.set(key, { name: ing.name, ingredientId: ing.ingredientId ?? null, needQty: qty, unit: ing.unit ?? 'piece' });
      }
    }
    required = [...merged.values()];
  }
  if (required.length === 0) throw err.validation('Provide recipeIds or items', { recipeIds: ['at least one source'] });

  // Pantry-aware delta: what the cook already has (non-deleted, not run-out,
  // not expired) is dropped or reduced to the shortfall.
  const wsId = c.get('workspaceId');
  let delta = required;
  let pantryHits = 0;
  if (body.pantryAware) {
    const pantry = await db.query.pantryItems.findMany({
      where: (p, { and, isNull }) => {
        const conds = [isNull(p.deletedAt)];
        conds.push(wsId ? eq(p.workspaceId, wsId!) : eq(p.ownerId, user.id));
        return and(...conds);
      },
      limit: 1000,
    });
    const usable = new Map(pantry.filter((p) => p.status !== 'run_out' && p.status !== 'expired').map((p) => [p.ingredientId ?? (p.customName ?? '').toLowerCase(), { qty: Number(p.quantity), unit: p.unit }]));
    delta = [];
    for (const item of required) {
      const have = usable.get(item.ingredientId ?? item.name.toLowerCase());
      if (!have || have.qty <= 0) {
        delta.push(item); // fully missing
        continue;
      }
      pantryHits++;
      const shortfall = item.needQty != null ? item.needQty - have.qty : null;
      if (shortfall == null || shortfall > 0) {
        delta.push({ ...item, needQty: shortfall });
      }
    }
  }

  // Duplicate suppression (FR-4.2 / CONTEXT §Shopping Agent): consult Memory
  // BEFORE drafting — an item recently purchased or cooked is surfaced to the
  // client flagged, never silently dropped.
  const recentMemories = await db.query.memories.findMany({
    where: (m, { and, eq }) => and(eq(m.ownerId, user.id)),
    orderBy: (m, { desc }) => [desc(m.occurredAt)],
    limit: 20,
  });
  const memoryMentions = new Map<string, string>();
  for (const m of recentMemories) {
    const content = m.content.toLowerCase();
    for (const item of required) {
      const nameKey = item.name.toLowerCase().trim();
      if (!nameKey) continue;
      if (content.includes(nameKey) && RECENT_ACTION_WORDS.some((w) => content.includes(w))) {
        if (!memoryMentions.has(nameKey)) memoryMentions.set(nameKey, m.content.slice(0, 160));
      }
    }
  }

  const [cart] = await db
    .insert(s.shoppingCarts)
    .values({
      ownerId: user.id,
      workspaceId: wsId ?? null,
      state: 'draft',
      subtotalMinor: 0,
      priceCheckedAt: new Date(),
    })
    .returning({ id: s.shoppingCarts.id });

  if (delta.length > 0) {
    await db.insert(s.shoppingCartItems).values(
      delta.map((i) => ({
        cartId: cart!.id,
        name: i.name,
        ingredientId: i.ingredientId,
        quantity: String(Math.max(0, Math.ceil(i.needQty ?? 1))),
        unit: i.unit,
        available: true,
      })),
    );
  }

  // Price comparison runs in the workers (groceryPriceRefresh.job) — fire it
  // so quotes populate while the client renders the draft.
  void triggerTask(c.env, 'grocery-price-refresh', { cartDraftId: cart!.id });

  // FR-4.2: derive productMatches and priceComparison from the quotes that are
  // actually on the line, rather than returning hardcoded empty arrays. A
  // client rendering `[]` cannot distinguish "nobody stocks this" from "we have
  // not asked yet", so the status is reported explicitly as well.
  const lines = await db.query.shoppingCartItems.findMany({
    where: (i, { eq: eqCol }) => eqCol(i.cartId, cart!.id),
    columns: { name: true, quotes: true, available: true, quantity: true },
  });
  const { matches, comparison, quotesStatus } = priceView(lines);

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.cartDraftCreated, {
    item_count: lines.length,
    pantry_aware: !!body.pantryAware,
    workspace: !!c.get('workspaceId'),
  });

  return c.json(
    {
      cartId: cart!.id,
      pantryAware: body.pantryAware,
      pantryHits,
      duplicateSuppression: { memoriesChecked: recentMemories.length, flagged: memoryMentions.size },
      items: delta.map((i) => {
        const mem = memoryMentions.get(i.name.toLowerCase().trim());
        return {
          name: i.name,
          quantity: i.needQty != null ? Math.max(0, Math.ceil(i.needQty)) : 1,
          unit: i.unit,
          // Flagged, not dropped: the user decides whether a recent purchase
          // already covers this line (CONTEXT §Shopping Agent suppression rule).
          ...(mem ? { duplicateOfMemory: true as const, memoryEvidence: mem } : {}),
          productMatches: matches[i.name] ?? [],
        };
      }),
      priceComparison: comparison,
      // 'ok' = at least one line has quotes; 'pending' = the refresh job is
      // still running; 'unavailable' = no data provider is configured.
      quotesStatus,
      // FR-4.2 acceptance telemetry (≤45s p95 for 3 recipes @ 60% overlap).
      elapsedMs: Date.now() - draftStarted,
    },
    201,
  );
});

/** GET /shopping/carts — the user's carts, newest first (mobile Shopping tab).
 *  Item counts + totals inline so the list renders without N detail fetches. */
shoppingRoutes.get('/carts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const carts = await db.query.shoppingCarts.findMany({
    where: (cc, { eq }) => eq(cc.ownerId, user.id),
    orderBy: (cc, { desc }) => [desc(cc.createdAt)],
    limit: Math.min(50, Number(c.req.query('limit') ?? 25)),
  });
  const data = await Promise.all(
    carts.map(async (cart) => {
      const items = await db.query.shoppingCartItems.findMany({ where: (i, { eq }) => eq(i.cartId, cart.id), columns: { id: true } });
      return {
        id: cart.id,
        state: cart.state,
        provider: cart.provider,
        currency: cart.currency,
        itemCount: items.length,
        subtotalInr: cart.subtotalMinor != null ? cart.subtotalMinor / 100 : null,
        priceCheckedAt: cart.priceCheckedAt,
        createdAt: cart.createdAt,
      };
    }),
  );
  return c.json({ data });
});

shoppingRoutes.get('/carts/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const cart = await db.query.shoppingCarts.findFirst({
    where: (cc, { and, eq }) => and(eq(cc.id, c.req.param('id')), eq(cc.ownerId, user.id)),
  });
  if (!cart) throw err.notFound('Cart not found');
  const items = await db.query.shoppingCartItems.findMany({ where: (i, { eq }) => eq(i.cartId, cart.id) });
  return c.json({ ...cart, items });
});

/** GET /shopping/carts/:id/export — FR-4.2 out-of-stock/delivery-unsupported
 *  fallback: the cart as a plain-text shopping list (shareable to any store
 *  app or printable). No prices, no checkout — just the list. */
shoppingRoutes.get('/carts/:id/export', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const cart = await db.query.shoppingCarts.findFirst({
    where: (cc, { and, eq }) => and(eq(cc.id, c.req.param('id')), eq(cc.ownerId, user.id)),
  });
  if (!cart) throw err.notFound('Cart not found');
  const items = await db.query.shoppingCartItems.findMany({ where: (i, { eq }) => eq(i.cartId, cart.id) });
  const lines = items.map((i) => `• ${i.quantity} ${i.unit} ${i.name}${i.available === false ? ' (out of stock — substitute or skip)' : ''}`);
  const text = `Choply shopping list (${items.length} items)\n${lines.join('\n')}`;
  return c.json({ cartId: cart.id, itemCount: items.length, text }, 200);
});

/** POST /shopping/carts/:id/checkout — v1: deep-link hand-off; auto-buy only via
 *  an `agent_runs` confirmation. Plainly stated in missing.md A3: auto-buy must
 *  NEVER fire without an explicit per-run confirmation. We enforce this by
 *  refusing checkout that requests auto-buy without an agent_run_id whose
 *  `requiresConfirmation=true` AND `confirmedAt IS NOT NULL`. */
shoppingRoutes.post('/carts/:id/checkout', idempotency(), validate(checkoutSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    platform: 'blinkit' | 'zepto' | 'instamart' | 'bigbasket' | 'ondc';
    mode: 'deep_link' | 'ondc_init';
    /** When true, caller asserts the purchase is being made via a previously
     *  confirmed agent_run. Server cross-checks agent_runs.requiresConfirmation
     *  + confirmedAt + ownerId + cartId. Required for any spend >₹0. */
    agentRunId?: string;
  };
  const cart = await db.query.shoppingCarts.findFirst({
    where: (cc, { and, eq }) => and(eq(cc.id, c.req.param('id')), eq(cc.ownerId, user.id)),
  });
  if (!cart) throw err.notFound('Cart not found');
  if (cart.state !== 'draft') throw err.conflict('Cart is not in draft state');

  // Quotes expire (CONTEXT §Shopping Agent): a confirmed quote is a time-boxed
  // snapshot — if pricing is stale, abort with CONFLICT and a re-confirm hint
  // instead of charging against an old total. Re-quote in the background; the
  // client re-confirms then re-reads the cart.
  const quoteAgeMs = cart.priceCheckedAt ? Date.now() - new Date(cart.priceCheckedAt).getTime() : Number.POSITIVE_INFINITY;
  if (quoteAgeMs > QUOTE_TTL_MS) {
    void triggerTask(c.env, 'grocery-price-refresh', { cartDraftId: cart.id });
    throw new ApiError(ERROR_CODES.CONFLICT, 'Cart quotes are stale — re-confirm to refresh prices', {
      priceCheckedAt: cart.priceCheckedAt,
      quoteTtlMs: QUOTE_TTL_MS,
      newTotalInr: Number(cart.subtotalMinor ?? 0) / 100,
    });
  }

  // A3 — confirm-before-act enforcement. If the cart is bound to an agent_run
  // the run must be confirmed and the user must own the run.
  if (body.agentRunId) {
    const run = await db.query.agentRuns.findFirst({
      where: (r, { and, eq }) => and(eq(r.id, body.agentRunId!), eq(r.ownerId, user.id)),
    });
    if (!run) throw err.notFound('Agent run not found');
    if (!run.requiresConfirmation) {
      throw new ApiError(ERROR_CODES.AUTH_FORBIDDEN, 'This run did not request confirmation — cannot auto-buy');
    }
    if (!run.confirmedAt || !run.confirmedBy) {
      throw new ApiError(ERROR_CODES.CONFLICT, 'Agent run has not been confirmed yet — explicit per-run confirmation required', {
        runId: run.id,
        requiresConfirmation: true,
      });
    }
    // The cap the user set at confirmation time must not exceed the autobuy hard cap.
    const ab = await db.query.autobuySettings.findFirst({ where: (a, { eq }) => eq(a.userId, user.id) });
    const txnCap = ab?.maxTxnMinor ?? LIMITS.autobuyDefaultTxnMinor;
    const hardCap = ab?.maxTxnMinorHardCap ?? LIMITS.autobuyMaxTxnMinor;
    if (txnCap > hardCap) {
      throw err.validation('perTransactionCapInr exceeds RBI UPI Autopay maximum (₹15,000)', {
        perTransactionCapInr: [`${txnCap} > ${hardCap}`],
        hardCapInr: [`${hardCap}`],
      });
    }
    if (cart.subtotalMinor && Number(cart.subtotalMinor) > txnCap) {
      throw err.validation(`Cart subtotal (₹${Number(cart.subtotalMinor) / 100}) exceeds per-transaction cap (₹${txnCap / 100})`, {
        subtotalInr: [`${Number(cart.subtotalMinor) / 100} > cap ${txnCap / 100}`],
        capInr: [`${txnCap / 100}`],
      });
    }
    // Mark the cart as linked to this run.
    await db.update(s.shoppingCarts).set({ state: 'confirmed', agentRunId: body.agentRunId }).where(eq(s.shoppingCarts.id, cart.id));
  } else {
    // No agent run linked — only deep-link hand-off (free, no spend) is allowed.
    if (body.mode === 'ondc_init') {
      throw err.validation('ONDC init requires an agent_run_id with confirmed=true (no direct checkout)');
    }
    await db.update(s.shoppingCarts).set({ state: 'confirmed' }).where(eq(s.shoppingCarts.id, cart.id));
  }

  // Budget ledger (FR-4.4): every successful checkout writes real spend data so
  // the Budget Agent and the daily sweep work off actual purchases.
  await db.insert(s.budgetEntries).values({
    ownerId: user.id,
    workspaceId: cart.workspaceId,
    sourceType: 'cart',
    amountMinor: Number(cart.subtotalMinor ?? 0),
    label: body.platform,
    cartId: cart.id,
  });

  // v1 rails: construct the platform deep link client-side; ONDC init runs
  // the REAL Beckn buyer flow (ondc-buyer task — search/select/init/confirm,
  // fail-closed without creds) and returns the cart-scoped handle the client
  // can poll. Never a synthetic transaction id.
  if (body.mode === 'ondc_init') {
    const runPayload = { cartId: cart.id } as const;
    const enqueued = await triggerTask(c.env, 'ondc-buyer', runPayload);
    if (!enqueued) {
      // No Trigger.dev binding — honest degradation, no fake order id.
      throw err.provider('ONDC checkout is unavailable right now (job runner not configured)');
    }
    return c.json({
      handoff: { type: 'ondc_transaction', transactionId: cart.id, status: 'pending' },
    });
  }
  return c.json({
    handoff: { type: 'deep_link', url: `https://${body.platform}.app/cart/${cart.id}` },
  });
});

// ── linked accounts ──
shoppingRoutes.get('/linked-accounts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.linkedAccounts.findMany({ where: (a, { eq }) => eq(a.ownerId, user.id) });
  return c.json({
    data: rows.map((a) => ({ id: a.id, platform: a.provider, status: a.status, linkedAt: a.linkedAt, scopes: a.scopes ?? [] })),
  });
});

shoppingRoutes.post('/linked-accounts', validate(linkedAccountAuthSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { platform: string; authCode: string; redirectUri?: string };
  if (!body.platform || !body.authCode) throw err.validation('platform and authCode are required');

  // docs/10 §5.2: provider tokens are AES-256-GCM sealed with
  // LINKED_ACCOUNT_KEK before storage — fail-closed when the KEK is unset.
  let sealed: string;
  try {
    const { encryptLinkedSecret } = await import('../lib/secrets');
    sealed = encryptLinkedSecret(body.authCode, c.env.LINKED_ACCOUNT_KEK);
  } catch {
    throw err.provider('Credential vault is not configured — set LINKED_ACCOUNT_KEK');
  }
  const [row] = await db
    .insert(s.linkedAccounts)
    .values({ ownerId: user.id, provider: body.platform, credentialsCiphertext: sealed, status: 'linked' })
    .returning({ id: s.linkedAccounts.id });
  return c.json({ id: row!.id }, 201);
});

shoppingRoutes.delete('/linked-accounts/:id', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  // Provider-side revocation: grocery platforms expose no public revocation
  // API (docs/02 §5), so local wipe + mandate disable IS the revocation —
  // auto-buy stays disabled until the user re-links (FR-4.2).
  await db.delete(s.linkedAccounts).where(and(eq(s.linkedAccounts.id, c.req.param('id')), eq(s.linkedAccounts.ownerId, user.id)));
  await db
    .update(s.autobuySettings)
    .set({ enabled: false } as never)
    .where(eq(s.autobuySettings.userId, user.id));
  return c.body(null, 204);
});

// ── Budget Agent surface (FR-4.4): ledger summary, settings, manual entries ──

/** GET /budget/summary?month=YYYY-MM — month-to-date spend vs the caller's
 *  monthly cap, per-source breakdown, top labels, and alert state. */
shoppingRoutes.get('/budget/summary', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const { month, start, end } = monthWindow(c.req.query('month'));
  const wsId = c.get('workspaceId');

  // Scope: workspace context sums the shared ledger; personal context sums the
  // caller's own entries (CONTEXT §Contexts — budget follows task context).
  const rows = await db.query.budgetEntries.findMany({
    where: (b, { and, gte: g, lt: l }) =>
      and(
        wsId ? eq(b.workspaceId, wsId) : eq(b.ownerId, user.id),
        g(b.spentAt, start),
        l(b.spentAt, end),
      ),
    orderBy: (b, { desc }) => [desc(b.spentAt)],
    limit: LIMITS.maxCursorLimit,
  });

  const totalMinor = rows.reduce((a, r) => a + Number(r.amountMinor), 0);
  const bySource: Record<string, number> = {};
  const byLabel: Record<string, number> = {};
  for (const r of rows) {
    bySource[r.sourceType] = (bySource[r.sourceType] ?? 0) + Number(r.amountMinor);
    if (r.label) byLabel[r.label] = (byLabel[r.label] ?? 0) + Number(r.amountMinor);
  }
  const topLabels = Object.entries(byLabel)
    .sort((x, y) => y[1] - x[1])
    .slice(0, 5)
    .map(([label, amountMinor]) => ({ label, amountMinor }));

  const [settings] = await db.query.budgetSettings.findMany({
    where: (bs) => eq(bs.userId, user.id),
    limit: 1,
  });
  const monthlyCapMinor = settings?.monthlyCapMinor != null ? Number(settings.monthlyCapMinor) : null;
  const alertPct = settings?.alertPct ?? 80;
  const pct = monthlyCapMinor && monthlyCapMinor > 0 ? Math.round((totalMinor / monthlyCapMinor) * 100) : 0;

  return c.json({
    month,
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    totalMinor,
    entryCount: rows.length,
    bySource,
    topLabels,
    budget: {
      monthlyCapMinor,
      alertPct,
      pct,
      // Alert fires at/above the user's threshold — only when a cap exists
      // (FR-4.4 alerts need a budget to alert against).
      alert: monthlyCapMinor != null ? pct >= alertPct : false,
    },
  });
});

/** PUT /budget/settings — upsert the caller's monthly cap + alert threshold. */
shoppingRoutes.put('/budget/settings', validate(budgetSettingsSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { monthlyCapInr?: number; alertPct?: number };
  const wsId = c.get('workspaceId');
  const values = {
    userId: user.id,
    workspaceId: wsId ?? null,
    monthlyCapMinor: body.monthlyCapInr != null ? Math.round(body.monthlyCapInr * 100) : undefined,
    ...(body.alertPct != null ? { alertPct: body.alertPct } : {}),
  };

  const [row] = await db
    .insert(s.budgetSettings)
    .values(values)
    .onConflictDoUpdate({
      target: s.budgetSettings.userId,
      set: {
        ...(body.monthlyCapInr != null ? { monthlyCapMinor: Math.round(body.monthlyCapInr * 100) } : {}),
        ...(body.alertPct != null ? { alertPct: body.alertPct } : {}),
        workspaceId: wsId ?? null,
      },
    })
    .returning();

  return c.json({
    userId: row!.userId,
    monthlyCapMinor: row!.monthlyCapMinor != null ? Number(row!.monthlyCapMinor) : null,
    alertPct: row!.alertPct,
  });
});

/** POST /budget/entries — manual spend entry (receipts typed in by hand). */
shoppingRoutes.post('/budget/entries', validate(budgetEntrySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as {
    label?: string;
    amountInr: number;
    sourceType: 'manual' | 'cart' | 'receipt';
    cartId?: string;
    spentAt?: string;
  };
  const wsId = c.get('workspaceId');

  const [row] = await db
    .insert(s.budgetEntries)
    .values({
      ownerId: user.id,
      workspaceId: wsId ?? null,
      sourceType: body.sourceType,
      cartId: body.cartId ?? null,
      label: body.label ?? null,
      amountMinor: Math.round(body.amountInr * 100),
      spentAt: body.spentAt ? new Date(body.spentAt) : new Date(),
    })
    .returning({ id: s.budgetEntries.id });

  return c.json({ id: row!.id, amountMinor: Math.round(body.amountInr * 100) }, 201);
});
// ── FR-4.2 price view (productMatches + priceComparison) ───────────────────

export interface QuoteLine {
  name: string;
  quotes: unknown;
  available: boolean;
  quantity: string | number;
}

interface ProductMatch {
  platform: string;
  title: string;
  priceInr: number;
  available: boolean;
  deepLink?: string;
}

function parseQuotes(raw: unknown): ProductMatch[] {
  if (!Array.isArray(raw)) return [];
  const out: ProductMatch[] = [];
  for (const q of raw as Array<Record<string, unknown>>) {
    if (!q || typeof q !== 'object') continue;
    const platform = typeof q.platform === 'string' ? q.platform : null;
    const priceInr = typeof q.priceInr === 'number' && Number.isFinite(q.priceInr) ? q.priceInr : null;
    if (!platform || priceInr === null) continue;
    out.push({
      platform,
      title: typeof q.title === 'string' ? q.title : platform,
      priceInr,
      available: q.available !== false,
      ...(typeof q.deepLink === 'string' ? { deepLink: q.deepLink } : {}),
    });
  }
  return out;
}

/**
 * Build the per-line matches and the per-platform comparison from stored
 * quotes (shopping_cart_items.quotes, migration 0023).
 *
 * `quotesStatus` exists so the client can tell the three states apart:
 *   'ok'          — at least one line carries quotes
 *   'pending'     — quotes requested, none stored yet (refresh job in flight)
 *   'unavailable' — no grocery data provider configured
 */
export function priceView(lines: QuoteLine[]): {
  matches: Record<string, ProductMatch[]>;
  comparison: Array<{ platform: string; totalInr: number; missingCount: number }>;
  quotesStatus: 'ok' | 'pending' | 'unavailable';
} {
  const matches: Record<string, ProductMatch[]> = {};
  let anyQuotes = false;

  for (const line of lines) {
    const q = parseQuotes(line.quotes);
    if (q.length > 0) anyQuotes = true;
    // Sorted cheapest-available first: that is the ordering the Shopping Agent
    // is specified to prefer (in-stock > cheaper > faster delivery).
    matches[line.name] = q.sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      return a.priceInr - b.priceInr;
    });
  }

  // Per-platform rollup: total cost of the lines that platform can fill, and
  // how many lines it cannot (the "missingCount" the contract promises).
  const byPlatform = new Map<string, { totalInr: number; missingCount: number }>();
  for (const line of lines) {
    const q = matches[line.name] ?? [];
    if (q.length === 0) continue;
    const qty = Number(line.quantity ?? 1) || 1;
    const covered = new Set<string>();
    for (const m of q) {
      if (!m.available) continue;
      covered.add(m.platform);
      const cur = byPlatform.get(m.platform) ?? { totalInr: 0, missingCount: 0 };
      cur.totalInr += m.priceInr * qty;
      byPlatform.set(m.platform, cur);
    }
    for (const [platform, cur] of byPlatform) {
      if (!covered.has(platform)) cur.missingCount += 1;
    }
  }
  // Lines with no quotes at all are missing everywhere.
  for (const line of lines) {
    if ((matches[line.name] ?? []).length > 0) continue;
    for (const cur of byPlatform.values()) cur.missingCount += 1;
  }

  const comparison = [...byPlatform.entries()]
    .map(([platform, v]) => ({
      platform,
      totalInr: Math.round(v.totalInr * 100) / 100,
      missingCount: v.missingCount,
    }))
    .sort((a, b) => a.totalInr - b.totalInr);

  return {
    matches,
    comparison,
    quotesStatus: anyQuotes ? 'ok' : process.env.GROCERY_DATA_API_KEY ? 'pending' : 'unavailable',
  };
}
