// Route domain: creator monetization — NF6 (new_features.md §9.8).
// Phase A: apply → (admin) approve → products (paid collections / cook-along
// tickets) → Razorpay one-time purchase → HMAC-verified confirm → earnings
// ledger. Payouts stay MANUAL monthly in v1 (ledger only — never decides
// tax/GST/TDS). Collection reads are purchase-gated at the collection detail
// route (recipes.ts) via hasCollectionAccess().
import { Hono } from 'hono';
import { and, desc, eq } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { idempotency } from '../middleware/idempotency';
import { trackEvent } from '../lib/metrics';
import {
  creatorApplySchema, creatorProductSchema, creatorPurchaseConfirmSchema, creatorStatusSchema, ANALYTICS_EVENTS,
} from '@choply/shared';

export const creatorRoutes = new Hono<{ Bindings: Env }>();

const RAZORPAY_API = 'https://api.razorpay.com/v1';

function razorpayAuth(env: Env): string | null {
  const keyId = env.RAZORPAY_KEY_ID;
  const keySecret = env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return null;
  return 'Basic ' + btoa(`${keyId}:${keySecret}`);
}

function toProductView(p: typeof s.creatorProducts.$inferSelect, owned = false) {
  return {
    id: p.id,
    type: p.type,
    title: p.title,
    description: p.description,
    priceMinor: p.priceMinor,
    collectionId: p.collectionId,
    cookalongId: p.cookalongId,
    active: p.active,
    owned,
  };
}

/**
 * Purchase gate for paid collections (called from the recipes.ts collection
 * detail route): true when NO active paid product exists for the collection
 * (free collection), or the caller owns it, or has a PAID purchase.
 */
export async function hasCollectionAccess(
  db: DbClient,
  collectionId: string,
  userId: string,
): Promise<boolean> {
  const [product] = await db
    .select({ id: s.creatorProducts.id, creatorUserId: s.creatorProfiles.userId })
    .from(s.creatorProducts)
    .innerJoin(s.creatorProfiles, eq(s.creatorProfiles.id, s.creatorProducts.creatorId))
    .where(and(
      eq(s.creatorProducts.collectionId, collectionId),
      eq(s.creatorProducts.type, 'collection'),
      eq(s.creatorProducts.active, true),
    ));
  if (!product) return true; // not monetized → free
  if (product.creatorUserId === userId) return true;
  const purchase = await db.query.creatorPurchases.findFirst({
    where: (p, { and, eq }) => and(
      eq(p.productId, product.id),
      eq(p.buyerId, userId),
      eq(p.status, 'paid'),
    ),
  });
  return Boolean(purchase);
}

/** POST /creators/apply — creator application (idempotent per user). */
creatorRoutes.post('/apply', idempotency(), validate(creatorApplySchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { payoutHandleType: string; payoutHandle: string; bio?: string };

  const existing = await db.query.creatorProfiles.findFirst({
    where: (cp, { eq }) => eq(cp.userId, user.id),
  });
  if (existing) return c.json({ id: existing.id, status: existing.status }, 200);

  const [row] = await db.insert(s.creatorProfiles).values({
    userId: user.id,
    status: 'applied',
    payoutHandleType: body.payoutHandleType,
    payoutHandle: body.payoutHandle,
    bio: body.bio ?? null,
  }).returning({ id: s.creatorProfiles.id });
  return c.json({ id: row!.id, status: 'applied' }, 201);
});

/** GET /creators/me — the caller's creator console. */
creatorRoutes.get('/me', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const profile = await db.query.creatorProfiles.findFirst({
    where: (cp, { eq }) => eq(cp.userId, user.id),
  });
  if (!profile) return c.json({ profile: null, products: [], earningsDueMinor: 0 });

  const products = await db.query.creatorProducts.findMany({
    where: (p, { eq }) => eq(p.creatorId, profile.id),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 100,
  });
  const earnings = await db.query.creatorEarnings.findMany({
    where: (e, { eq }) => eq(e.creatorId, profile.id),
  });
  const earningsDueMinor = earnings.filter((e) => e.payoutStatus === 'due').reduce((a, e) => a + e.netMinor, 0);
  return c.json({
    profile: { id: profile.id, status: profile.status, feeBps: profile.feeBps, bio: profile.bio },
    products: products.map((p) => toProductView(p)),
    earningsDueMinor,
  });
});

/** GET /creators/:userId/products — a creator's storefront (authenticated). */
creatorRoutes.get('/:userId/products', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const creatorId = c.req.param('userId');
  const profile = await db.query.creatorProfiles.findFirst({
    where: (cp, { and, eq }) => and(eq(cp.userId, creatorId), eq(cp.status, 'approved')),
  });
  if (!profile) return c.json({ data: [] });

  const products = await db.query.creatorProducts.findMany({
    where: (p, { and, eq }) => and(eq(p.creatorId, profile.id), eq(p.active, true)),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 100,
  });
  const purchases = await db.query.creatorPurchases.findMany({
    where: (p, { and, eq }) => and(eq(p.buyerId, user.id), eq(p.status, 'paid')),
  });
  const ownedIds = new Set(purchases.map((p) => p.productId));
  return c.json({ data: products.map((p) => toProductView(p, ownedIds.has(p.id))) });
});

/** POST /creators/products — approved creators only. */
creatorRoutes.post('/products', idempotency(), validate(creatorProductSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const profile = await db.query.creatorProfiles.findFirst({
    where: (cp, { and, eq }) => and(eq(cp.userId, user.id), eq(cp.status, 'approved')),
  });
  if (!profile) throw err.forbidden('Only approved creators can sell');

  const body = c.get('validated') as {
    type: string; title: string; description?: string; priceInr: number;
    collectionId?: string; cookalongId?: string;
  };
  if (body.type === 'collection' && body.collectionId) {
    const col = await db.query.collections.findFirst({
      where: (col, { and, eq }) => and(eq(col.id, body.collectionId!), eq(col.ownerId, user.id)),
    });
    if (!col) throw err.validation('You can only sell your own collections', { collectionId: ['not yours'] });
  }
  if (body.type === 'cookalong_ticket' && body.cookalongId) {
    const ev = await db.query.cookAlongEvents.findFirst({
      where: (e, { and, eq }) => and(eq(e.id, body.cookalongId!), eq(e.hostUserId, user.id)),
    });
    if (!ev) throw err.validation('You can only ticket your own cook-alongs', { cookalongId: ['not yours'] });
  }

  const [row] = await db.insert(s.creatorProducts).values({
    creatorId: profile.id,
    type: body.type,
    title: body.title,
    description: body.description ?? null,
    priceMinor: body.priceInr * 100,
    collectionId: body.collectionId ?? null,
    cookalongId: body.cookalongId ?? null,
  }).returning();
  return c.json(toProductView(row!), 201);
});

/** POST /creators/products/:id/purchase — create a Razorpay order + a
 *  'created' ledger row. Nothing is granted until /confirm verifies HMAC. */
creatorRoutes.post('/products/:id/purchase', idempotency(), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const product = await db.query.creatorProducts.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), eq(p.active, true)),
  });
  if (!product) throw err.notFound('Product not found');
  if (product.creatorId) {
    const own = await db.query.creatorProfiles.findFirst({
      where: (cp, { and, eq }) => and(eq(cp.id, product.creatorId), eq(cp.userId, user.id)),
    });
    if (own) throw err.validation('You cannot buy your own product');
  }
  const already = await db.query.creatorPurchases.findFirst({
    where: (p, { and, eq }) => and(eq(p.productId, product.id), eq(p.buyerId, user.id), eq(p.status, 'paid')),
  });
  if (already) throw err.conflict('You already own this product');

  const auth = razorpayAuth(c.env);
  if (!auth) throw err.provider('Razorpay credentials missing — set RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET');
  const res = await fetch(`${RAZORPAY_API}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: auth },
    body: JSON.stringify({
      amount: product.priceMinor,
      currency: 'INR',
      receipt: `creator_${Date.now()}`,
      notes: { productId: product.id, buyerId: user.id },
    }),
  });
  if (!res.ok) {
    console.error('[creator] razorpay order failed', res.status);
    throw err.provider('Payment provider rejected the order');
  }
  const order = await res.json() as { id: string };

  const [purchase] = await db.insert(s.creatorPurchases).values({
    productId: product.id,
    buyerId: user.id,
    rail: 'razorpay',
    providerOrderId: order.id,
    status: 'created',
    amountMinor: product.priceMinor,
  }).returning({ id: s.creatorPurchases.id });

  return c.json({
    purchaseId: purchase!.id,
    orderId: order.id,
    amountMinor: product.priceMinor,
    keyId: c.env.RAZORPAY_KEY_ID,
  }, 201);
});

/** POST /creators/purchases/:id/confirm — Razorpay checkout callback.
 *  Verifies HMAC-SHA256(order_id|payment_id, KEY_SECRET) exactly like the
 *  billing webhook; then marks paid and writes the earnings split once
 *  (unique purchaseId index makes this exactly-once under replay). */
creatorRoutes.post('/purchases/:id/confirm', idempotency(), validate(creatorPurchaseConfirmSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const keySecret = c.env.RAZORPAY_KEY_SECRET;
  if (!keySecret) throw err.provider('Razorpay credentials missing');

  const purchase = await db.query.creatorPurchases.findFirst({
    where: (p, { and, eq }) => and(eq(p.id, c.req.param('id')), eq(p.buyerId, user.id)),
  });
  if (!purchase) throw err.notFound('Purchase not found');

  const body = c.get('validated') as {
    razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string;
  };
  if (body.razorpayOrderId !== purchase.providerOrderId) {
    throw err.validation('Order id does not match this purchase');
  }
  const { verifyRazorpaySignature } = await import('../lib/razorpay');
  if (!(await verifyRazorpaySignature(body.razorpayOrderId, body.razorpayPaymentId, body.razorpaySignature, keySecret))) {
    throw err.forbidden('Payment signature verification failed');
  }

  await db.update(s.creatorPurchases).set({
    status: 'paid',
    providerPaymentId: body.razorpayPaymentId,
  }).where(eq(s.creatorPurchases.id, purchase.id));

  // Earnings split — exactly-once via the unique purchaseId index.
  const product = await db.query.creatorProducts.findFirst({
    where: (p, { eq }) => eq(p.id, purchase.productId),
  });
  if (product) {
    const creator = await db.query.creatorProfiles.findFirst({
      where: (cp, { eq }) => eq(cp.id, product.creatorId),
    });
    if (creator) {
      const feeMinor = Math.round((purchase.amountMinor * creator.feeBps) / 10_000);
      await db.insert(s.creatorEarnings).values({
        purchaseId: purchase.id,
        creatorId: creator.id,
        grossMinor: purchase.amountMinor,
        feeMinor,
        netMinor: purchase.amountMinor - feeMinor,
      }).onConflictDoNothing();
    }
  }

  trackEvent(c.env, user.id, ANALYTICS_EVENTS.creatorProductPurchased, { type: product?.type ?? 'collection' });
    // PRD §11: a cook-along ticket (or paid collection) actually sold.
  trackEvent(c.env, user.id, ANALYTICS_EVENTS.cookalongTicketed, { purchaseId: purchase.id, productId: purchase.productId });
  return c.json({ purchaseId: purchase.id, status: 'paid' }, 200);
});

/** GET /creators/purchases — the buyer's purchases with product titles. */
creatorRoutes.get('/purchases', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.creatorPurchases.findMany({
    where: (p, { eq }) => eq(p.buyerId, user.id),
    orderBy: (p, { desc }) => [desc(p.createdAt)],
    limit: 100,
  });
  const out = [];
  for (const p of rows) {
    const product = await db.query.creatorProducts.findFirst({
      where: (pr, { eq }) => eq(pr.id, p.productId),
    });
    out.push({
      id: p.id,
      status: p.status,
      amountMinor: p.amountMinor,
      productId: p.productId,
      productTitle: product?.title ?? null,
      productType: product?.type ?? null,
      collectionId: product?.collectionId ?? null,
      createdAt: p.createdAt,
    });
  }
  return c.json({ data: out });
});

/** GET /creators/earnings — the creator's ledger (manual payout reference). */
creatorRoutes.get('/earnings', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const profile = await db.query.creatorProfiles.findFirst({
    where: (cp, { eq }) => eq(cp.userId, user.id),
  });
  if (!profile) throw err.notFound('No creator profile');
  const rows = await db.query.creatorEarnings.findMany({
    where: (e, { eq }) => eq(e.creatorId, profile.id),
    orderBy: (e, { desc }) => [desc(e.createdAt)],
    limit: 200,
  });
  return c.json({
    data: rows.map((e) => ({
      id: e.id,
      grossMinor: e.grossMinor,
      feeMinor: e.feeMinor,
      netMinor: e.netMinor,
      payoutStatus: e.payoutStatus,
      paidAt: e.paidAt,
    })),
    dueMinor: rows.filter((e) => e.payoutStatus === 'due').reduce((a, e) => a + e.netMinor, 0),
  });
});

/** PATCH /creators/:userId/status — approval is an ADMIN action (trust
 *  console bearer, FR-12.4 pattern — no in-app approver account exists). */
creatorRoutes.patch('/:userId/status', validate(creatorStatusSchema), async (c) => {
  const expected = c.env.MODERATION_API_KEY;
  // The console secret rides in X-Moderation-Key (the FR-12.4 pattern used by
  // the community moderation routes), never Authorization: that header is the
  // caller's Clerk JWT, checked before this handler runs, so a Bearer secret
  // could never reach here and approval was impossible over HTTP.
  const provided = (c.req.header('X-Moderation-Key') ?? '').trim();
  if (!expected || provided !== expected) {
    throw err.forbidden('Creator approval requires the moderation console');
  }
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { status: 'approved' | 'suspended' | 'applied' };
  const [row] = await db.update(s.creatorProfiles).set({ status: body.status, updatedAt: new Date() })
    .where(eq(s.creatorProfiles.userId, c.req.param('userId'))).returning();
  if (!row) throw err.notFound('Creator profile not found');
  return c.json({ userId: row.userId, status: row.status });
});
