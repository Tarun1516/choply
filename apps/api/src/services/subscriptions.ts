// Creator subscriptions (Phase 5): Razorpay checkout, activation, the money
// ledger, cancellation and expiry.
//
// The split is @choply/shared splitCreatorPayment (the checkout screen shows
// the SAME numbers): the user pays the sticker price, Choply keeps feeBps and
// the gateway's estimated bps, the creator gets the rest.
//
// All writes to the server-owned tables (subscriptions, payments) run on the
// privileged connection with the caller's identity bound, never on a
// self-scoped client insert: a subscriber must not be able to forge an active
// subscription and unlock a paid channel for free.
import { sql } from 'drizzle-orm';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { splitCreatorPayment, ERROR_CODES } from '@choply/shared';
import { ApiError, err } from '../middleware/errors';
import { bindRlsUser, getPrivilegedDb } from '../db';

/**
 * The ONE rule for "does this row grant paid access right now", shared by
 * everything (API checks, expiry sweep, dashboard, tests):
 *
 *   active | trialing   and the period has not ended
 *
 * A cancelled subscription keeps `status = active` with
 * `cancel_at_period_end = true`, so it reads until the period it paid for ends
 * and locks afterwards. Trials are `trialing` rows whose `trial_ends_at`
 * bounds the period, so they use the same clock.
 *
 * The DB-side mirror of this rule lives in can_view_channel() and
 * grant_conversation_key() (migration 0048); if one changes, both must.
 */
export function subscriptionIsLive(
  sub: { status: string; currentPeriodEnd: Date } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!sub) return false;
  if (sub.status !== 'active' && sub.status !== 'trialing') return false;
  return sub.currentPeriodEnd.getTime() > now.getTime();
}

export interface PlanRow {
  id: string;
  channelId: string;
  creatorId: string;
  name: string;
  priceMinor: number;
  feeBps: number;
  gatewayBps: number;
  interval: string;
  trialDays: number;
  active: boolean;
}

/** The server-owned connection: the request's db when no privileged URL is
 *  configured (dev), otherwise a privileged client with identity bound. */
export async function serviceDb(env: Env, userId: string, fallback: DbClient): Promise<DbClient> {
  const privileged = getPrivilegedDb(env);
  if (!privileged) return fallback;
  await bindRlsUser(privileged, userId);
  return privileged;
}

function razorpayAuth(env: Env): string {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) throw err.provider('Razorpay credentials missing');
  return Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
}

/**
 * The Razorpay REST base. `RAZORPAY_API_BASE` exists so tests and the local
 * stack can point the SAME code at a stand-in gateway: the checkout logic is
 * then exercised end to end instead of only its surrounding branches. It
 * defaults to the real API, so production behavior is unchanged.
 */
export function razorpayBase(env: Env): string {
  return (env.RAZORPAY_API_BASE?.trim() || 'https://api.razorpay.com').replace(/\/$/, '');
}

/** Create a Razorpay order for one plan charge. The amount is the sticker
 *  price: the subscriber pays exactly what the creator advertised. */
export async function createPlanOrder(env: Env, plan: PlanRow, subscriberId: string): Promise<{ orderId: string; amountMinor: number; keyId: string; itemization: ReturnType<typeof splitCreatorPayment> }> {
  const auth = razorpayAuth(env);
  const receipt = `sub_${plan.id.slice(0, 8)}_${Date.now()}`;
  const res = await fetch(`${razorpayBase(env)}/v1/orders`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: plan.priceMinor,
      currency: 'INR',
      receipt,
      notes: { kind: 'creator_subscription', planId: plan.id, channelId: plan.channelId, subscriberId },
    }),
  });
  if (!res.ok) throw err.provider(`Razorpay order failed (${res.status})`);
  const order = (await res.json()) as { id?: string };
  if (!order.id) throw err.provider('Razorpay order response missing id');
  return {
    orderId: order.id,
    amountMinor: plan.priceMinor,
    keyId: env.RAZORPAY_KEY_ID!,
    itemization: splitCreatorPayment({ amountMinor: plan.priceMinor, feeBps: plan.feeBps, gatewayBps: plan.gatewayBps }),
  };
}

/** Activate (or renew) a subscription after a captured payment: the
 *  subscription row, the channel membership and the balanced ledger line,
 *  all on the service connection. Idempotent by providerPaymentId. */
export async function activateSubscription(
  db: DbClient,
  args: { plan: PlanRow; subscriberId: string; paymentId: string },
): Promise<{ subscriptionId: string; currentPeriodEnd: Date }> {
  // One atomic definer function does the subscription row (insert or renew),
  // the balanced ledger line and the subscriber membership, computing the
  // split from the plan's stored rates. It is idempotent by payment id, so a
  // replayed webhook or a verify racing it writes nothing twice and never
  // extends the period twice.
  const rows = await db.execute<{ subscription_id: string; current_period_end: string | Date }>(sql`
    select * from activate_creator_subscription(${args.plan.id}::uuid, ${args.subscriberId}::uuid, ${args.paymentId})
  `);
  const first = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as
    { subscription_id?: string; current_period_end?: string | Date } | undefined;
  if (!first?.subscription_id) throw err.provider('Subscription activation failed');
  return { subscriptionId: first.subscription_id, currentPeriodEnd: new Date(first.current_period_end ?? Date.now()) };
}

/** Cancel at period end (access continues until then). */
export async function cancelSubscription(db: DbClient, subscriptionId: string, userId: string): Promise<Date> {
  const sub = await db.query.channelSubscriptions.findFirst({ where: (cs, { eq }) => eq(cs.id, subscriptionId) });
  if (!sub) throw err.notFound('Subscription not found');
  if (sub.subscriberId !== userId) throw err.forbidden('Not your subscription');
  await db.update(s.channelSubscriptions)
    .set({ cancelAtPeriodEnd: true, updatedAt: new Date() })
    .where(sql`id = ${subscriptionId}::uuid`);
  return sub.currentPeriodEnd;
}

/** Expire subscriptions whose period ended (called lazily on access checks
 *  and by a nightly sweep). Removes membership so the channel locks again;
 *  the sealed message keys are revoked with it. */
export async function expireOverdue(db: DbClient, now = new Date()): Promise<string[]> {
  // EVERY row whose period ended, not only requested cancellations: without
  // a renewal the paid period is over either way, and a row left behind keeps
  // membership and the sealed key forever (a lapsed non-canceller could read
  // on). The DB-side can_view_channel already refuses it; this removes it.
  const due = await db.query.channelSubscriptions.findMany({
    where: (cs, { and, lt, inArray }) => and(
      inArray(cs.status, ['active', 'trialing', 'past_due']),
      lt(cs.currentPeriodEnd, now),
    ),
    columns: { id: true, channelId: true, subscriberId: true },
    limit: 500,
  });
  for (const sub of due) {
    await db.update(s.channelSubscriptions).set({ status: 'expired', updatedAt: now }).where(sql`id = ${sub.id}::uuid`);
    await db.delete(s.channelMembers).where(sql`channel_id = ${sub.channelId}::uuid and user_id = ${sub.subscriberId}::uuid and role = 'subscriber'`);
    await db.delete(s.e2eConversationKeys).where(sql`channel_id = ${sub.channelId}::uuid and user_id = ${sub.subscriberId}::uuid`);
  }
  return due.map((d) => d.id);
}

/** Does this cook currently have access to a paid channel? */
export async function subscriptionAccess(db: DbClient, channelId: string, userId: string): Promise<{ active: boolean; currentPeriodEnd?: Date; cancelAtPeriodEnd?: boolean; trialing?: boolean }> {
  const sub = await db.query.channelSubscriptions.findFirst({
    where: (cs, { and, eq, inArray }) => and(eq(cs.channelId, channelId), eq(cs.subscriberId, userId), inArray(cs.status, ['active', 'trialing'])),
    columns: { status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true },
  });
  return {
    active: subscriptionIsLive(sub),
    currentPeriodEnd: sub?.currentPeriodEnd,
    cancelAtPeriodEnd: sub?.cancelAtPeriodEnd,
    trialing: sub?.status === 'trialing',
  };
}

/**
 * What a creator is owed right now: every paid ledger line's creator share
 * that no payout has settled yet.
 *
 * This is the single definition of "pending". The dashboard shows it, the
 * payout route pays exactly it, and because a payout stamps its lines with
 * its own id, paying twice cannot double-credit (the second run finds nothing
 * pending). Payout rows themselves are NOT subtracted: a payout's amount is
 * the sum of the lines it stamped, so subtracting both would count it twice.
 */
export async function pendingPayoutMinor(db: DbClient, creatorId: string): Promise<number> {
  const rows = await db.execute<{ pending: string | number | null }>(sql`
    select coalesce(sum(sp.creator_share_minor), 0) as pending
    from subscription_payments sp
    join channel_subscriptions cs on cs.id = sp.subscription_id
    join subscription_plans pl on pl.id = cs.plan_id
    where pl.creator_id = ${creatorId}::uuid
      and sp.status = 'paid'
      and sp.payout_id is null
  `);
  const first = (Array.isArray(rows) ? rows[0] : (rows as { rows?: unknown[] }).rows?.[0]) as { pending?: string | number | null } | undefined;
  return Number(first?.pending ?? 0);
}

/**
 * Record a manual payout (v1 payouts are manual, per the schema decision).
 *
 * Runs on the service connection: it stamps every unsettled ledger line of
 * this creator with the new payout's id in the same transaction that writes the
 * payout row, so the amount and the lines it covers can never disagree. Refuses
 * an empty payout rather than writing a ₹0 row.
 */
/** Throw unless the cook may read/write a channel's messages: the owner and
 *  channel moderators always may; anyone else needs an active subscription
 *  once the channel is paid. */
export async function assertPaidAccess(db: DbClient, channelId: string, userId: string): Promise<void> {
  const channel = await db.query.channels.findFirst({
    where: (ch, { eq }) => eq(ch.id, channelId),
    columns: { paid: true, ownerId: true },
  });
  if (!channel?.paid || channel.ownerId === userId) return;
  const member = await db.query.channelMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.channelId, channelId), eq(m.userId, userId)),
    columns: { role: true },
  });
  if (member && ['owner', 'moderator'].includes(member.role)) return;
  const access = await subscriptionAccess(db, channelId, userId);
  // 402 ENTITLEMENT_PLAN_REQUIRED, not 403: the mobile client turns exactly
  // this code into the paywall instead of a dead error state.
  if (!access.active) {
    throw new ApiError(ERROR_CODES.ENTITLEMENT_PLAN_REQUIRED, 'This channel is for subscribers', { channelId });
  }
}
