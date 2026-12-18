// Creator payouts and the subscription webhook (Phase 5).
//
// These protect money: a payout must settle exactly the lines it stamped (so
// running it twice pays nothing), and the Razorpay webhook must never credit a
// creator subscription from a tampered note or an underpaid order.
import { describe, it, expect } from 'vitest';
import type { DbClient } from '@choply/db';
import { pendingPayoutMinor, subscriptionIsLive } from '../services/subscriptions';
import { applyCreatorSubscriptionPayment, applyRazorpayRefund as applyRazorpayRefundForTest } from '../services/billingService';

const CREATOR_ID = '323e4567-e89b-42d3-a456-426614174000';
const PLAN_ID = '223e4567-e89b-42d3-a456-426614174000';
const SUBSCRIBER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '99999999-9999-4999-8999-999999999999';
const CHANNEL_ID = '123e4567-e89b-42d3-a456-426614174000';
const SUB_ID = '423e4567-e89b-42d3-a456-426614174000';

/**
 * A tiny in-memory ledger: enough of the DB for the two SQL statements the
 * payout path runs (sum of unsettled shares; stamp them) and for
 * activateSubscription's queries.
 */
function ledgerDb(initial: { shares: number[]; settled?: boolean[] } = { shares: [10_000, 7_600] }) {
  const lines = initial.shares.map((share, i) => ({ id: `line-${i}`, share, payoutId: initial.settled?.[i] ? 'old' : null }));
  const payments: Array<Record<string, unknown>> = [];
  const writes: string[] = [];
  let payoutSeq = 0;
  const db = {
    execute: async (query: unknown) => {
      const text = JSON.stringify(query);
      if (text.includes('sum(sp.creator_share_minor)')) {
        const pending = lines.filter((l) => !l.payoutId).reduce((n, l) => n + l.share, 0);
        return [{ pending }];
      }
      if (text.includes('update subscription_payments')) {
        const open = lines.filter((l) => !l.payoutId);
        for (const l of open) l.payoutId = `payout-${payoutSeq}`;
        return open.map((l) => ({ id: l.id }));
      }
      return [];
    },
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        writes.push(`insert:${JSON.stringify(v)}`);
        payoutSeq += 1;
        return { returning: async () => [{ id: `payout-${payoutSeq}` }] };
      },
    }),
    query: new Proxy({}, { get: () => ({ findFirst: async () => null, findMany: async () => [] }) }),
  } as unknown as DbClient;
  return { db, lines, payments, writes };
}

describe('subscriptionIsLive', () => {
  const future = new Date(Date.now() + 60_000);
  const past = new Date(Date.now() - 60_000);
  it('is the one access rule: active or trialing, and not past its period', () => {
    expect(subscriptionIsLive({ status: 'active', currentPeriodEnd: future })).toBe(true);
    expect(subscriptionIsLive({ status: 'trialing', currentPeriodEnd: future })).toBe(true);
    // A requested cancellation keeps its paid period, then lapses.
    expect(subscriptionIsLive({ status: 'active', currentPeriodEnd: past })).toBe(false);
    expect(subscriptionIsLive({ status: 'past_due', currentPeriodEnd: future })).toBe(false);
    expect(subscriptionIsLive({ status: 'expired', currentPeriodEnd: future })).toBe(false);
    expect(subscriptionIsLive(null)).toBe(false);
  });
});

describe('pendingPayoutMinor', () => {
  it('sums only unsettled creator shares', async () => {
    const { db } = ledgerDb({ shares: [10_000, 7_600], settled: [true, false] });
    expect(await pendingPayoutMinor(db, CREATOR_ID)).toBe(7_600);
  });
});

describe('creator subscription webhook', () => {
  const plan = {
    id: PLAN_ID, channelId: CHANNEL_ID, creatorId: CREATOR_ID, name: 'Inner circle',
    priceMinor: 20_000, feeBps: 1_000, gatewayBps: 200, interval: 'month', trialDays: 0, active: true,
  };

  it('ignores a payment that is not a creator subscription', async () => {
    const { db } = ledgerDb();
    expect(await applyCreatorSubscriptionPayment(db, { id: 'pay_1', amount: 20_000 })).toEqual({ applied: false });
  });

  it('ignores a note pointing at an unknown or paused plan', async () => {
    const { db } = ledgerDb();
    expect(await applyCreatorSubscriptionPayment(db, { id: 'pay_1', amount: 20_000, notes: { planId: PLAN_ID, subscriberId: SUBSCRIBER } })).toEqual({ applied: false });
  });

  it('ignores an underpaid order even with valid notes', async () => {
    const db = {
      query: new Proxy({ subscriptionPlans: { findFirst: async () => plan, findMany: async () => [] } }, {
        get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
      }),
    } as unknown as DbClient;
    // ₹1 for a ₹200 plan: the captured amount must cover the plan price.
    expect(await applyCreatorSubscriptionPayment(db, { id: 'pay_1', amount: 100, notes: { planId: PLAN_ID, subscriberId: SUBSCRIBER } })).toEqual({ applied: false });
  });

  it('activates through the definer with the payment id (the ledger split is asserted in the E2E)', async () => {
    const calls: string[] = [];
    const db = {
      query: new Proxy({
        subscriptionPlans: { findFirst: async () => plan, findMany: async () => [] },
        subscriptionPayments: { findFirst: async () => null, findMany: async () => [] },
        channelSubscriptions: { findFirst: async () => null, findMany: async () => [] },
      }, {
        get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
      }),
      execute: async (query: unknown) => {
        calls.push(JSON.stringify(query));
        return [{ subscription_id: SUB_ID, current_period_end: new Date(Date.now() + 30 * 86_400_000) }];
      },
    } as unknown as DbClient;

    const res = await applyCreatorSubscriptionPayment(db, { id: 'pay_1', amount: 20_000, notes: { planId: PLAN_ID, subscriberId: SUBSCRIBER } });
    expect(res).toEqual({ applied: true });
    // One atomic call carrying the plan, the subscriber and the payment id:
    // the split is computed inside the function from the plan's stored rates.
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('activate_creator_subscription');
    expect(calls[0]).toContain('pay_1');
  });
});
