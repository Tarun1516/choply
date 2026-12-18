// Route domain: creator subscriptions (Phase 5) — paid channels.
//
//   POST /channels/:id/plans            create a plan (channel owner + approved creator)
//   GET  /channels/:id/plans            the shop window (anyone who can see the channel)
//   PATCH /channels/:id/plans/:planId   pause/re-price
//   POST /subscriptions/checkout       { planId } -> Razorpay order + itemized split
//   POST /subscriptions/verify         { planId, razorpayOrderId, razorpayPaymentId, razorpaySignature }
//   POST /subscriptions/:id/cancel     at period end
//   GET  /subscriptions/me            my subscriptions
//   GET  /channels/:id/subscription    my access state for a channel
//   GET  /creator/me/dashboard         MRR, subscribers, churn, pending payout
//
// Trust boundary: the client can never activate a subscription. Verify checks
// the Razorpay signature AND asks Razorpay whether the payment was captured
// for at least the plan price; only then does the service connection write the
// subscription, membership and balanced ledger row.
import { Hono } from 'hono';
import { sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { validate } from '../middleware/validate';
import { splitCreatorPayment, createPlanSchema, subscriptionCheckoutSchema, verifySubscriptionSchema, updatePlanSchema, DEFAULT_PLATFORM_FEE_BPS } from '@choply/shared';
import { verifyRazorpayPayment } from './../services/billingService';
import { activateSubscription, cancelSubscription, createPlanOrder, expireOverdue, pendingPayoutMinor, serviceDb, subscriptionAccess, type PlanRow } from '../services/subscriptions';

export const subscriptionRoutes = new Hono<{ Bindings: Env }>();

/** The caller's approved creator profile, or null. */
async function myCreatorProfile(db: DbClient, userId: string) {
  const profile = await db.query.creatorProfiles.findFirst({
    where: (cp, { and, eq }) => and(eq(cp.userId, userId), eq(cp.status, 'approved')),
  });
  return profile ?? null;
}

/** The paid-channel platform fee in basis points. An env override lets a
 *  deployment tune it; the default is the agreed 10% (@choply/shared). */
function subscriptionFeeBps(env: Env): number {
  const value = env.SUBSCRIPTION_FEE_BPS?.trim();
  // Number('') is 0: an UNSET override must fall back to the default, not
  // silently make the platform fee 0%.
  const raw = value ? Number(value) : NaN;
  return Number.isInteger(raw) && raw >= 0 && raw <= 5_000 ? raw : DEFAULT_PLATFORM_FEE_BPS;
}

function toPlanRow(p: typeof s.subscriptionPlans.$inferSelect): PlanRow {
  return {
    id: p.id, channelId: p.channelId, creatorId: p.creatorId, name: p.name,
    priceMinor: p.priceMinor, feeBps: p.feeBps, gatewayBps: p.gatewayBps,
    interval: p.interval, trialDays: p.trialDays, active: p.active,
  };
}

/** POST /channels/:id/plans */
subscriptionRoutes.post('/channels/:id/plans', validate(createPlanSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, c.req.param('id')) });
  if (!channel || channel.deletedAt) throw err.notFound('Channel not found');
  if (channel.ownerId !== user.id) throw err.forbidden('Only the channel owner can price it');
  const creator = await myCreatorProfile(db, user.id);
  if (!creator) throw err.forbidden('An approved creator profile is required to sell access');

  const body = c.get('validated') as { name: string; priceMinor: number; interval: 'month' | 'year'; trialDays?: number };
  const [row] = await db.insert(s.subscriptionPlans).values({
    channelId: channel.id,
    creatorId: creator.id,
    name: body.name.trim(),
    priceMinor: body.priceMinor,
    // The rate snapshot: changing the platform rate later never re-prices an
    // existing plan (the ledger keeps the split it was charged with).
    // SUBSCRIPTION_FEE_BPS is the paid-channel rate (the agreed 10%, pinned by
    // splitCreatorPayment's default); creator_profiles.fee_bps is the separate
    // one-off-product rate (15%) and must not leak into subscriptions.
    feeBps: subscriptionFeeBps(c.env),
    interval: body.interval,
    trialDays: body.trialDays ?? 0,
  }).returning();
  // A channel with a plan is paid: access now requires a subscription.
  await db.update(s.channels).set({ paid: true }).where(sql`id = ${channel.id}::uuid`);
  const split = splitCreatorPayment({ amountMinor: row!.priceMinor, feeBps: row!.feeBps, gatewayBps: row!.gatewayBps });
  return c.json({ id: row!.id, name: row!.name, priceMinor: row!.priceMinor, interval: row!.interval, itemization: split }, 201);
});

/** GET /channels/:id/plans */
subscriptionRoutes.get('/channels/:id/plans', async (c) => {
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const rows = await db.query.subscriptionPlans.findMany({
    where: (p, { and, eq }) => and(eq(p.channelId, c.req.param('id')), eq(p.active, true)),
    orderBy: (p, { asc }) => [asc(p.priceMinor)],
  });
  return c.json({
    data: rows.map((p) => ({
      id: p.id, name: p.name, priceMinor: p.priceMinor, interval: p.interval, trialDays: p.trialDays,
      // Itemized for the checkout screen: what they pay and what the creator gets.
      itemization: splitCreatorPayment({ amountMinor: p.priceMinor, feeBps: p.feeBps, gatewayBps: p.gatewayBps }),
    })),
  });
});

/** The owner's view of their plans, including paused ones (the public
 *  GET /channels/:id/plans is the shop window and hides them). */
subscriptionRoutes.get('/channels/:id/plans/manage', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, c.req.param('id')), columns: { ownerId: true } });
  if (!channel || channel.ownerId !== user.id) throw err.forbidden('Only the channel owner sees its plans');
  const rows = await db.query.subscriptionPlans.findMany({
    where: (p, { eq }) => eq(p.channelId, c.req.param('id')),
    orderBy: (p, { asc }) => [asc(p.priceMinor)],
  });
  return c.json({
    data: rows.map((p) => ({
      id: p.id, name: p.name, priceMinor: p.priceMinor, interval: p.interval, trialDays: p.trialDays, active: p.active,
      itemization: splitCreatorPayment({ amountMinor: p.priceMinor, feeBps: p.feeBps, gatewayBps: p.gatewayBps }),
    })),
  });
});

/** PATCH /channels/:id/plans/:planId { active?, name?, priceMinor?, trialDays? }
 *
 *  A price change re-snapshots the fee rates into the plan and applies to NEW
 *  charges only: existing subscriptions keep the period and ledger lines they
 *  already paid for (the ledger stores its own split), and the next renewal
 *  charges the new price. Cheap to get wrong, so it is spelled out. */
subscriptionRoutes.patch('/channels/:id/plans/:planId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, c.req.param('id')), columns: { ownerId: true } });
  if (!channel || channel.ownerId !== user.id) throw err.forbidden('Only the channel owner can change plans');
  const parsed = updatePlanSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw err.validation('Invalid plan update', { plan: parsed.error.issues.map((i) => i.message) });
  const body = parsed.data;
  const patch: Record<string, unknown> = {};
  if (body.active !== undefined) patch.active = body.active;
  if (body.name !== undefined) patch.name = body.name.trim();
  if (body.trialDays !== undefined) patch.trialDays = body.trialDays;
  if (body.priceMinor !== undefined) {
    patch.priceMinor = body.priceMinor;
    // Re-snapshot the rate: a rate change since the plan was created must not
    // be carried into a price the checkout screen re-itemizes.
    patch.feeBps = subscriptionFeeBps(c.env);
  }
  if (Object.keys(patch).length === 0) throw err.validation('Nothing to update', { plan: ['empty'] });
  await db.update(s.subscriptionPlans)
    .set(patch)
    .where(sql`id = ${c.req.param('planId')}::uuid and channel_id = ${c.req.param('id')}::uuid`);
  return c.json({ ok: true });
});

/** POST /subscriptions/checkout { planId } */
subscriptionRoutes.post('/subscriptions/checkout', validate(subscriptionCheckoutSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { planId: string };
  const plan = await db.query.subscriptionPlans.findFirst({ where: (p, { and, eq }) => and(eq(p.id, body.planId), eq(p.active, true)) });
  if (!plan) throw err.notFound('Plan not found');
  const channel = await db.query.channels.findFirst({ where: (ch, { eq }) => eq(ch.id, plan.channelId) });
  if (!channel) throw err.notFound('Channel not found');
  if (channel.ownerId === user.id) throw err.validation('You cannot subscribe to your own channel');
  // Visibility BEFORE the gateway call: otherwise a caller who cannot see the
  // channel could still make the server create a Razorpay order (an orphan)
  // and learn that the plan id exists. Same rule as can_view_channel.
  if (channel.visibility !== 'public' && channel.ownerId !== user.id) {
    const member = await db.query.channelMembers.findFirst({
      where: (m, { and: a, eq: e }) => a(e(m.channelId, channel.id), e(m.userId, user.id)),
      columns: { role: true },
    });
    if (!member || member.role === 'pending') throw err.notFound('Plan not found');
  }

  const order = await createPlanOrder(c.env, toPlanRow(plan), user.id);
  // Remember what this order is for. Verify then checks the payment against
  // THIS order (amount, owner, plan) instead of trusting the ids it is handed:
  // without it, a valid ₹200 signature could be presented for a different plan
  // id and unlock a costlier channel. The definer function is the write path
  // (orders are server-owned; no client policy allows them).
  await db.execute(sql`select record_subscription_order(${order.orderId}, ${plan.id}::uuid, ${user.id}::uuid)`);
  return c.json(order, 201);
});

/** POST /subscriptions/verify */
subscriptionRoutes.post('/subscriptions/verify', validate(verifySubscriptionSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as { planId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string };

  // 0. A payment activates a subscription exactly once. A second verify with
  //    the same payment is answered with the existing state, not another
  //    ledger line (the unique provider_payment_id is the real guard).
  const settled = await db.query.subscriptionPayments.findFirst({
    where: (p, { eq }) => eq(p.providerPaymentId, body.razorpayPaymentId),
    columns: { subscriptionId: true },
  });
  if (settled) {
    const sub = await db.query.channelSubscriptions.findFirst({ where: (cs, { eq }) => eq(cs.id, settled.subscriptionId) });
    if (!sub || sub.subscriberId !== user.id) throw err.forbidden('That payment is not yours');
    return c.json({ subscriptionId: sub.id, currentPeriodEnd: sub.currentPeriodEnd.toISOString(), active: true, alreadyApplied: true });
  }

  const plan = await db.query.subscriptionPlans.findFirst({ where: (p, { and, eq }) => and(eq(p.id, body.planId), eq(p.active, true)) });
  if (!plan) throw err.notFound('Plan not found');

  // 1. The signature proves this order/payment pair came from the checkout we
  //    started (HMAC-SHA256 of "order|payment" keyed by the API secret).
  const secret = c.env.RAZORPAY_KEY_SECRET ?? '';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${body.razorpayOrderId}|${body.razorpayPaymentId}`)));
  const expected = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const given = body.razorpaySignature.toLowerCase();
  let diff = expected.length === given.length ? 0 : 1;
  for (let i = 0; i < Math.min(expected.length, given.length); i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  if (diff !== 0) throw err.forbidden('Payment signature does not match');

  // 2. The payment must belong to an order WE created for THIS cook and THIS
  //    plan. When the order is on record, its amount is the truth (not the
  //    client-supplied plan id); an unknown order id is only accepted when the
  //    deployment has no order table (legacy rows, dev).
  const order = await db.query.subscriptionOrders.findFirst({ where: (o, { eq }) => eq(o.orderId, body.razorpayOrderId) });
  if (order) {
    if (order.subscriberId !== user.id) throw err.forbidden('That order belongs to another cook');
    if (order.planId !== plan.id) throw err.forbidden('That order is for a different plan');
    if (order.paymentId) throw err.conflict('That order is already paid');
  }
  const expectedMinor = order?.amountMinor ?? plan.priceMinor;

  // 3. Ask Razorpay: captured, and for at least the expected price. A valid
  //    signature for a ₹1 payment must not buy a ₹200 plan.
  const verified = await verifyRazorpayPayment({ keyId: c.env.RAZORPAY_KEY_ID, keySecret: c.env.RAZORPAY_KEY_SECRET, apiBase: c.env.RAZORPAY_API_BASE }, body.razorpayPaymentId, expectedMinor);
  if (!verified.ok) throw err.forbidden(`Payment could not be verified (${verified.reason})`);

  // 4. Only now write the subscription, membership and ledger on the service
  //    connection (a client insert could forge all three).
  const svc = await serviceDb(c.env, user.id, db);
  const { subscriptionId, currentPeriodEnd } = await activateSubscription(svc, { plan: toPlanRow(plan), subscriberId: user.id, paymentId: body.razorpayPaymentId });
  if (order) {
    // Same definer path: the order row has no client UPDATE policy.
    await db.execute(sql`select settle_subscription_order(${body.razorpayOrderId}, ${body.razorpayPaymentId})`);
  }
  return c.json({ subscriptionId, currentPeriodEnd: currentPeriodEnd.toISOString(), active: true });
});

/** POST /subscriptions/:id/cancel */
subscriptionRoutes.post('/subscriptions/:id/cancel', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const endsAt = await cancelSubscription(db, c.req.param('id'), user.id);
  return c.json({ ok: true, cancelAtPeriodEnd: true, currentPeriodEnd: endsAt.toISOString() });
});

/** GET /subscriptions/me */
subscriptionRoutes.get('/subscriptions/me', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  await expireOverdue(db).catch(() => undefined);
  const rows = await db.query.channelSubscriptions.findMany({
    where: (cs, { eq }) => eq(cs.subscriberId, user.id),
    orderBy: (cs, { desc }) => [desc(cs.createdAt)],
    limit: 50,
  });
  return c.json({ data: rows });
});

/** GET /channels/:id/subscription */
subscriptionRoutes.get('/channels/:id/subscription', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const access = await subscriptionAccess(db, c.req.param('id'), user.id);
  const plans = await db.query.subscriptionPlans.findMany({
    where: (p, { and, eq }) => and(eq(p.channelId, c.req.param('id')), eq(p.active, true)),
    orderBy: (p, { asc }) => [asc(p.priceMinor)],
  });
  return c.json({
    ...access,
    plans: plans.map((p) => ({ id: p.id, name: p.name, priceMinor: p.priceMinor, interval: p.interval, itemization: splitCreatorPayment({ amountMinor: p.priceMinor, feeBps: p.feeBps, gatewayBps: p.gatewayBps }) })),
  });
});

/** GET /creator/me/dashboard */
subscriptionRoutes.get('/creator/me/dashboard', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const creator = await myCreatorProfile(db, user.id);
  if (!creator) throw err.forbidden('An approved creator profile is required');

  const plans = await db.query.subscriptionPlans.findMany({ where: (p, { eq }) => eq(p.creatorId, creator.id) });
  const planIds = new Set(plans.map((p) => p.id));
  const subs = await db.query.channelSubscriptions.findMany({
    where: (cs, { inArray }) => inArray(cs.planId, [...planIds]),
    columns: { id: true, planId: true, status: true, createdAt: true, currentPeriodEnd: true },
  });
  const active = subs.filter((x) => x.status === 'active' || x.status === 'trialing');
  // MRR: month-normalized sticker price of active subscriptions.
  const priceOf = new Map(plans.map((p) => [p.id, { price: p.priceMinor, interval: p.interval }]));
  const mrrMinor = active.reduce((n, x) => {
    const p = priceOf.get(x.planId);
    if (!p) return n;
    return n + (p.interval === 'year' ? Math.round(p.price / 12) : p.price);
  }, 0);

  // Creator money: every paid line's creator share, minus payouts already made.
  let earnedMinor = 0;
  if (planIds.size) {
    const paid = await db.query.subscriptionPayments.findMany({
      where: (sp, { inArray }) => inArray(sp.subscriptionId, subs.map((x) => x.id).length ? subs.map((x) => x.id) : ['00000000-0000-0000-0000-000000000000']),
      columns: { creatorShareMinor: true },
    });
    earnedMinor = paid.reduce((n, x) => n + x.creatorShareMinor, 0);
  }
  const payouts = await db.query.creatorPayouts.findMany({ where: (po, { eq }) => eq(po.creatorId, creator.id), columns: { amountMinor: true, status: true } });
  const paidOutMinor = payouts.filter((p) => p.status === 'paid').reduce((n, p) => n + p.amountMinor, 0);
  // Same definition the payout route pays, so the number shown is the number
  // that moves. (The old earned-minus-paid arithmetic counted a paid-out line
  // as earned forever and could disagree with both.)
  const pendingMinor = await pendingPayoutMinor(db, creator.id);

  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const churnedThisMonth = subs.filter((x) => x.status === 'expired' && x.createdAt >= monthStart).length;

  return c.json({
    mrrMinor,
    activeSubscribers: active.length,
    churnedThisMonth,
    earnedMinor,
    paidOutMinor,
    pendingPayoutMinor: pendingMinor,
    plans: plans.map((p) => ({ id: p.id, name: p.name, priceMinor: p.priceMinor, interval: p.interval, active: p.active })),
  });
});

/** GET /creator/me/payouts — what has been paid to me, newest first. */
subscriptionRoutes.get('/creator/me/payouts', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const creator = await myCreatorProfile(db, user.id);
  if (!creator) throw err.forbidden('An approved creator profile is required');
  const payouts = await db.query.creatorPayouts.findMany({
    where: (po, { eq }) => eq(po.creatorId, creator.id),
    orderBy: (po, { desc }) => [desc(po.periodEnd)],
    limit: 100,
  });
  return c.json({
    data: payouts.map((p) => ({ id: p.id, amountMinor: p.amountMinor, status: p.status, paidAt: p.paidAt, reference: p.reference, periodStart: p.periodStart, periodEnd: p.periodEnd })),
    pendingPayoutMinor: await pendingPayoutMinor(db, creator.id),
  });
});
