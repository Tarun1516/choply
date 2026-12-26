// billingService — entitlement computation, usage counters, add-on crediting.
// Mirrors docs/06-API-Specification.md §2.14. Reads the same typed constants
// as the middleware (@choply/shared/constants/plans.ts). Works against the
// real Drizzle tables (packages/db/src/schema/billing.ts).
import { sql, and, eq, inArray } from 'drizzle-orm';
import {
  PLANS, ADDONS, priceInrFor, nextBillingDate, type PlanTier, type AddonType, type SubscriptionTerm,
} from '@choply/shared';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { err } from '../middleware/errors';
import { bindRlsUser } from '../db';
import { periodStart, periodResetAt } from '@choply/shared';
import { logAudit } from './auditLogger';
import { notifyInbox } from './workspaceEvents';
import { findEntitledSubscription, findLifetime, subscriptionGraceEnd } from './subscriptionAccess';

export type EntitlementSource = 'revenuecat' | 'razorpay' | 'lifetime' | 'manual';

export interface EntitlementsView {
  plan: PlanTier;
  source: EntitlementSource;
  expiresAt?: string;
  entitlements: {
    socialImportsPerMonth: number;
    voiceNotesPerMonth: number;
    discoveryMsgsPerDay: number;
    partnerMinutesPerMonth: number;
    agentCaps: Record<string, number>;
    pantryItems: number;
    shareLinks: number;
    reminders: number;
    calendarWindowDays: number;
    memoryRetentionDays: number;
    chatRetentionDays: number;
    workspaces: number;
    seatsPerWorkspace: number;
    auditRetentionDays: number;
    visionMode: 'none' | 'trial' | 'limited' | 'full';
    aiVoices: string[];
  };
}

/** The caller's entitled subscription (active|trialing|past_due), newest first. */
export async function getActiveSubscription(db: DbClient, userId: string) {
  return findEntitledSubscription(db, userId);
}

export function buildEntitlements(tier: PlanTier, source: EntitlementSource = 'manual', expiresAt?: string): EntitlementsView {
  const p = PLANS[tier];
  return {
    plan: tier,
    source,
    ...(expiresAt ? { expiresAt } : {}),
    entitlements: {
      socialImportsPerMonth: p.socialImportsPerMonth,
      voiceNotesPerMonth: p.voiceNotesPerMonth,
      discoveryMsgsPerDay: p.discoveryMsgsPerDay,
      partnerMinutesPerMonth: p.partnerMinutesPerMonth,
      agentCaps: p.agentCaps ?? {},
      pantryItems: p.pantryItemsMax,
      shareLinks: p.shareLinksActiveMax,
      reminders: p.remindersActiveMax,
      calendarWindowDays: p.calendarWindowDays,
      memoryRetentionDays: p.memoryRetentionDays,
      chatRetentionDays: p.chatRetentionDays,
      workspaces: p.canCreateWorkspace ? 1 : 0,
      seatsPerWorkspace: p.seatsPerWorkspace,
      auditRetentionDays: p.auditRetentionDays,
      visionMode: p.visionMode ?? 'none',
      aiVoices: p.aiVoiceLocales ?? ['en'],
    },
  };
}

export interface UsageCounterView {
  key: string;
  used: number;
  limit: number; // -1 = unlimited
  resetsAt: string;
}

/** One usageCounters row per (user, period) with columnar counters. */
export async function getCounterRow(db: DbClient, userId: string, periodKind: 'daily' | 'monthly') {
  const start = periodStart(periodKind);
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, userId), eq(u.periodKind, periodKind), eq(u.periodStart, start)),
  });
  return row;
}

export async function getUsageCounters(db: DbClient, userId: string, tier: PlanTier): Promise<UsageCounterView[]> {
  const p = PLANS[tier];
  const monthly = await getCounterRow(db, userId, 'monthly');
  const daily = await getCounterRow(db, userId, 'daily');
  const monthlyEnd = periodResetAt('monthly');
  const dailyEnd = periodResetAt('daily');

  const used = (key: string): number => {
    if (!monthly) return 0;
    const extra = monthly.extra as Record<string, number> | null;
    switch (key) {
      case 'imports': return monthly.importsCount;
      case 'voiceNotes': return monthly.voiceNotesCount;
      case 'partnerMinutes': return Number(monthly.partnerMinutesUsed ?? 0);
      case 'pantryItems': return extra ? Number(extra['pantryItems'] ?? 0) : 0;
      case 'shareLinks': return extra ? Number(extra['shareLinks'] ?? 0) : 0;
      case 'reminders': return extra ? Number(extra['reminders'] ?? 0) : 0;
      default: return 0;
    }
  };

  const counters: UsageCounterView[] = [
    { key: 'imports', used: used('imports'), limit: p.socialImportsPerMonth, resetsAt: monthlyEnd },
    { key: 'voiceNotes', used: used('voiceNotes'), limit: p.voiceNotesPerMonth, resetsAt: monthlyEnd },
    { key: 'discoveryMsgs', used: daily?.chatMsgsCount ?? 0, limit: p.discoveryMsgsPerDay, resetsAt: dailyEnd },
    { key: 'partnerMinutes', used: used('partnerMinutes'), limit: p.partnerMinutesPerMonth, resetsAt: monthlyEnd },
    { key: 'pantryItems', used: used('pantryItems'), limit: p.pantryItemsMax, resetsAt: monthlyEnd },
    { key: 'shareLinks', used: used('shareLinks'), limit: p.shareLinksActiveMax, resetsAt: monthlyEnd },
    { key: 'reminders', used: used('reminders'), limit: p.remindersActiveMax, resetsAt: monthlyEnd },
  ];

  for (const [agent, cap] of Object.entries(p.agentCaps ?? {})) {
    const agentRuns = (monthly?.agentRuns as Record<string, number> | null) ?? {};
    counters.push({ key: `agent.${agent}`, used: agentRuns[agent] ?? 0, limit: cap, resetsAt: monthlyEnd });
  }
  return counters;
}

/** Atomically bump a monthly columnar counter (upsert on the period row). */
export async function incrementCounter(
  db: DbClient,
  userId: string,
  column: 'importsCount' | 'voiceNotesCount' | 'chatMsgsCount' | 'shoppingDraftsCount',
  amount = 1,
  periodKind: 'daily' | 'monthly' = 'monthly',
): Promise<void> {
  const start = periodStart(periodKind);
  const key = s.usageCounters[column];
  await db
    .insert(s.usageCounters)
    .values({ userId, periodKind, periodStart: start, [column]: amount } as never)
    .onConflictDoUpdate({
      target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
      set: { [column]: sql`${key} + ${amount}` } as never,
    })
}

export type QuotaColumn = 'importsCount' | 'voiceNotesCount' | 'chatMsgsCount' | 'shoppingDraftsCount' | 'substitutionLookupsCount' | 'heirloomCount';

/**
 * Atomic partner-minutes consumption (PRD §9.3): same gate-and-consume shape
 * as consumeQuota but over the NUMERIC partnerMinutesUsed column with fractional
 * amounts (clients report ~1-minute heartbeats; addon balance extends the cap).
 */
export async function consumePartnerMinutes(
  db: DbClient,
  userId: string,
  capMinutes: number, // included plan minutes + addon balance
  amount: number,
  upgradePlan?: PlanTier,
): Promise<{ used: number; exhausted: boolean }> {
  const start = periodStart('monthly');
  const key = s.usageCounters.partnerMinutesUsed;
  const amt = amount.toFixed(2);

  // Two attempts: the conditional ON CONFLICT makes concurrent heartbeats safe
  // — losers re-evaluate against the winner's incremented value.
  for (let attempt = 0; attempt < 2; attempt++) {
    const rows = await db
      .insert(s.usageCounters)
      .values({ userId, periodKind: 'monthly', periodStart: start, partnerMinutesUsed: amt } as never)
      .onConflictDoUpdate({
        target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
        set: { partnerMinutesUsed: sql`${key} + ${amt}` } as never,
        where: sql`${key} + ${amt}::numeric <= ${capMinutes}`,
      })
      .returning({ used: key });
    if (rows.length > 0) {
      const used = Number(rows[0]?.used ?? amt);
      return { used, exhausted: used >= capMinutes };
    }
  }
  const row = await getCounterRow(db, userId, 'monthly');
  const used = Number(row?.partnerMinutesUsed ?? capMinutes);
  throw err.entitlementLimit(`Partner minutes exhausted (${capMinutes} this period).`, {
    limit: capMinutes,
    used,
    resetsAt: periodResetAt('monthly'),
    ...(upgradePlan ? { upgradePlan } : {}),
  });
}

/**
 * Atomic gate-and-consume (docs/05 §17 metering invariant): one statement both
 * enforces the plan cap and records usage, closing the check-then-act race
 * where N concurrent requests all pass a stale read and overshoot the cap.
 *
 * INSERT … ON CONFLICT DO UPDATE … WHERE used < cap RETURNING used.
 * Postgres skips rows whose WHERE fails (acts like DO NOTHING), so an empty
 * result IS the cap signal — no second query needed.
 *
 * Returns the new used count; throws §1.7 ENTITLEMENT_LIMIT when exhausted.
 */
export async function consumeQuota(
  db: DbClient,
  userId: string,
  column: QuotaColumn,
  cap: number, // -1 = unlimited*
  periodKind: 'daily' | 'monthly' = 'monthly',
  upgradePlan?: PlanTier,
  amount = 1,
): Promise<number> {
  if (cap === -1) return 0;
  const start = periodStart(periodKind);
  const key = s.usageCounters[column];
  const rows = await db
    .insert(s.usageCounters)
    .values({ userId, periodKind, periodStart: start, [column]: amount } as never)
    .onConflictDoUpdate({
      target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
      set: { [column]: sql`${key} + ${amount}` } as never,
      where: sql`${key} + ${amount} <= ${cap}`,
    })
    .returning({ used: key });
  if (rows.length > 0) return Number(rows[0]?.used ?? amount);
  // Cap hit — re-read for the accurate §1.7 details payload.
  const row = await getCounterRow(db, userId, periodKind);
  const used = row ? Number((row as Record<string, unknown>)[column] ?? 0) : cap;
  throw err.entitlementLimit(`Plan limit reached (${cap} on this plan).`, {
    limit: cap,
    used,
    resetsAt: periodResetAt(periodKind),
    ...(upgradePlan ? { upgradePlan } : {}),
  });
}

export async function creditAddon(
  db: DbClient,
  userId: string,
  addonId: AddonType,
  rail: EntitlementSource,
  providerReference: string,
) {
  const addon = ADDONS.find((a) => a.id === addonId);
  if (!addon) throw err.validation(`Unknown addon: ${addonId}`);

  const minutes = addonId === 'partner_min_60' ? 60 : addonId === 'partner_min_300' ? 300 : 0;

  // ── Idempotency ──────────────────────────────────────────────────────────
  // A replayed POST /billing/addons must not charge or credit twice. The
  // provider reference is the natural key; the partial unique index added in
  // 0021 is the backstop for concurrent replays.
  if (providerReference) {
    // GLOBAL (not per-user) dedupe: a captured Razorpay payment id was
    // reusable by every other account, and by the same account for a
    // different addon, because the lookup included userId+addon in the key.
    const seen = await db.query.addonPurchases.findFirst({
      where: (a, { eq }) => eq(a.providerReference, providerReference),
    });
    if (seen) {
      if (seen.userId !== userId) throw err.conflict('Payment reference is already in use');
      return creditResult(seen.id, seen.addon as AddonType, seen.createdAt, true);
    }
  }

  const inserted = await db
    .insert(s.addonPurchases)
    .values({
      userId,
      addon: addonId,
      quantity: 1,
      rail,
      priceMinor: addon.priceInr * 100,
      status: 'active',
      providerReference: providerReference || null,
    })
    .onConflictDoNothing({
      target: [s.addonPurchases.userId, s.addonPurchases.addon, s.addonPurchases.providerReference],
      where: sql`${s.addonPurchases.providerReference} is not null`,
    })
    .returning({ id: s.addonPurchases.id });

  // Lost the race against a concurrent identical request: the winner credited,
  // so report success rather than double-crediting.
  if (!inserted.length) {
    const existing = await db.query.addonPurchases.findFirst({
      where: (a, { and, eq }) =>
        and(eq(a.userId, userId), eq(a.addon, addonId), eq(a.providerReference, providerReference)),
    });
    if (existing) return creditResult(existing.id, existing.addon as AddonType, existing.createdAt, true);
  }

  const purchaseId = inserted[0]?.id;

  let seatAddedTo: string | undefined;
  if (addonId === 'extra_seat') {
    // §9.7 add-on: raise the caller's newest active workspace by one seat.
    const ws = await db.query.workspaces.findFirst({
      where: (w, { and, eq, isNull }) => and(eq(w.ownerId, userId), isNull(w.deletedAt)),
      orderBy: (w, { desc }) => [desc(w.createdAt)],
    });
    if (ws) {
      await db
        .update(s.workspaces)
        .set({ seatsIncluded: (ws.seatsIncluded ?? 0) + 1 })
        .where(eq(s.workspaces.id, ws.id));
      seatAddedTo = ws.id;
    }
  }

  // §9.7 extra_workspace: credit one paid workspace slot. Previously this
  // add-on fell through every branch, so the buyer was charged ₹2,499 and
  // `applied` came back empty. The balance lives on usage_counters.extra so it
  // shares the monthly reset boundary, and POST /workspaces spends one unit.
  let workspacesAdded = 0;
  if (addonId === 'extra_workspace') {
    workspacesAdded = 1;
    const start = periodStart('monthly');
    await bumpAddonBalance(db, userId, start, 'extraWorkspaces', 1);
  }

  if (addonId === 'priority_voice') {
    // Priority voice pack — recorded on the purchase ledger; the TTS router
    // reads active priority_voice purchases when picking a voice tier.
  }

  if (minutes > 0) {
    await bumpAddonBalance(db, userId, periodStart('monthly'), 'addonMinutesBalance', minutes, minutes);
  }

  return creditResult(purchaseId, addonId, null, false, {
    minutes: minutes || undefined,
    seatAddedTo,
    workspacesAdded: workspacesAdded || undefined,
  });
}

/** Add `amount` to a numeric-or-integer balance on usage_counters for the month. */
async function bumpAddonBalance(
  db: DbClient,
  userId: string,
  periodStartIso: Date,
  column: 'addonMinutesBalance' | 'extraWorkspaces',
  amount: number,
  minutesAmount?: number,
) {
  if (column === 'addonMinutesBalance') {
    await db
      .insert(s.usageCounters)
      .values({
        userId,
        periodKind: 'monthly',
        periodStart: periodStartIso,
        addonMinutesBalance: String(amount),
      } as never)
      .onConflictDoUpdate({
        target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
        set: { addonMinutesBalance: sql`${s.usageCounters.addonMinutesBalance} + ${minutesAmount ?? amount}` },
      });
    return;
  }
  // jsonb counter: extra->>'extraWorkspaces' defaults to 0 when absent.
  await db
    .insert(s.usageCounters)
    .values({
      userId,
      periodKind: 'monthly',
      periodStart: periodStartIso,
      extra: sql`jsonb_set(coalesce(${s.usageCounters.extra}, '{}'::jsonb), '{extraWorkspaces}', to_jsonb(${amount}), true)`,
    } as never)
    .onConflictDoUpdate({
      target: [s.usageCounters.userId, s.usageCounters.periodStart, s.usageCounters.periodKind],
      set: {
        extra: sql`jsonb_set(coalesce(${s.usageCounters.extra}, '{}'::jsonb), '{extraWorkspaces}',
          to_jsonb(coalesce(((${s.usageCounters.extra}->>'extraWorkspaces')::int), 0) + ${amount}), true)`,
      },
    });
}

function creditResult(
  id: string | undefined,
  addonId: AddonType,
  createdAt: Date | null,
  alreadyApplied: boolean,
  applied: { minutes?: number; seatAddedTo?: string; workspacesAdded?: number } = {},
) {
  return {
    // The row uuid, NOT the add-on id. GET /billing/invoice/:runId looks the
    // purchase up by `id`, so returning the string made every invoice lookup
    // miss (uuid column compared against 'extra_workspace').
    addonPurchaseId: id,
    addon: addonId,
    purchasedAt: (createdAt ?? new Date()).toISOString(),
    // True when this request replayed an already-credited purchase.
    alreadyApplied,
    applied,
  };
}

/** Remaining paid workspace slots for this user in the current month. */
export async function extraWorkspaceBalance(db: DbClient, userId: string): Promise<number> {
  const row = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) =>
      and(eq(u.userId, userId), eq(u.periodKind, 'monthly'), eq(u.periodStart, periodStart('monthly'))),
  });
  const raw = (row?.extra as Record<string, unknown> | null)?.extraWorkspaces;
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

/** Spend one paid workspace slot. Returns false when the balance is empty. */
export async function consumeExtraWorkspaceSlot(db: DbClient, userId: string): Promise<boolean> {
  const before = await extraWorkspaceBalance(db, userId);
  if (before <= 0) return false;
  await db
    .update(s.usageCounters)
    .set({
      extra: sql`jsonb_set(coalesce(${s.usageCounters.extra}, '{}'::jsonb), '{extraWorkspaces}',
        to_jsonb(coalesce(((${s.usageCounters.extra}->>'extraWorkspaces')::int), 0) - 1), true)`,
    })
    .where(
      and(
        eq(s.usageCounters.userId, userId),
        eq(s.usageCounters.periodKind, 'monthly'),
        eq(s.usageCounters.periodStart, periodStart('monthly')),
      ),
    );
  return true;
}

// ── Subscription state from provider webhooks (docs/06 §4) ────────────────
// Webhook handlers persist the raw event (billing_events ledger) and then
// apply it to `subscriptions` here. All processors are idempotent on event id
// and never throw to the webhook route (2xx after durable enqueue/apply).

type RcEvent = {
  type?: string;
  app_user_id?: string;
  product_id?: string;
  expiration_at_ms?: number;
  /** 'TRIAL' while a store free trial is running. */
  period_type?: string;
  cancel_reason?: string;
};

const RC_PLAN_MAP: Record<string, PlanTier> = {
  choply_pro_monthly: 'pro', choply_pro_yearly: 'pro',
  choply_ai_pro_plus_monthly: 'ai_pro_plus', choply_ai_pro_plus_yearly: 'ai_pro_plus',
  choply_team_monthly: 'team', choply_team_yearly: 'team',
  choply_pro_weekly: 'pro', choply_ai_pro_plus_weekly: 'ai_pro_plus',
  choply_pro_lifetime: 'pro', choply_pro_yearly_offer: 'pro',
};

function termFromProduct(productId?: string): SubscriptionTerm {
  if (/yearly|annual/i.test(productId ?? '')) return 'yearly';
  return /weekly/i.test(productId ?? '') ? 'weekly' : 'monthly';
}

function tierFromProduct(productId?: string): PlanTier | null {
  if (!productId) return null;
  if (RC_PLAN_MAP[productId]) return RC_PLAN_MAP[productId];
  if (/ai[_-]?pro/i.test(productId)) return 'ai_pro_plus';
  if (/team/i.test(productId)) return 'team';
  if (/pro/i.test(productId)) return 'pro';
  return null;
}

/**
 * Resolve a provider `app_user_id` to an internal profile id.
 *
 * Webhooks run before any user identity exists — the request is authenticated
 * by provider signature, not a user JWT — so `app_current_user_id()` is NULL
 * for the whole request. Querying `profiles` directly under that identity hits
 * the per-user RLS policies and returns nothing, which made every webhook a
 * silent no-op (`applied: false`): purchases were acknowledged with HTTP 200
 * but never recorded, and `resolveTier()` kept resolving everyone to Free.
 *
 * `resolve_billing_principal()` (migration 0016) is a SECURITY DEFINER
 * function that answers exactly this one question and returns only a uuid. It
 * mirrors `provision_verified_clerk_profile()` from migration 0009, which
 * already solves the same no-identity problem for JIT provisioning. Widening
 * the `profiles` SELECT policy would instead have exposed every user's email
 * to unauthenticated callers.
 */
async function resolveUser(db: DbClient, appUserId?: string) {
  if (!appUserId) return null;
  const rows = await db.execute(sql`select public.resolve_billing_principal(${appUserId}) as id`);
  const id = (rows[0] as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' && id.length > 0 ? { id } : null;
}

/**
 * Run a signature-verified webhook as the person who paid. A webhook carries no
 * user token, and without an identity row-level security hides their profile
 * and subscription from every read, so grants were dropped and a cancellation
 * could not see what it was cancelling. The setting lasts for one transaction.
 */
export async function asWebhookPayer<T>(db: DbClient, ref: string | undefined, run: (db: DbClient) => Promise<T>): Promise<T> {
  if (!ref || typeof db.transaction !== 'function') return run(db);
  return db.transaction(async (tx) => {
    const payer = await resolveUser(tx as unknown as DbClient, ref);
    if (payer) await bindRlsUser(tx as unknown as DbClient, payer.id);
    return run(tx as unknown as DbClient);
  });
}

/** Internal id for a provider's user id or email. The definer function answers
 *  without reading `profiles` directly, which the API role may not do by email. */
async function payerProfile(db: DbClient, by: { id?: string; email?: string }): Promise<{ id: string } | null> {
  const viaDefiner = await resolveUser(db, by.id ?? by.email);
  if (viaDefiner) return viaDefiner;
  const row = await db.query.profiles.findFirst({
    where: (p, { eq }) => (by.id ? eq(p.id, by.id) : eq(p.email, by.email!.toLowerCase())),
    columns: { id: true },
  });
  return row ?? null;
}

export async function applyRevenueCatEvent(db: DbClient, event: RcEvent): Promise<{ applied: boolean }> {
  const profile = await resolveUser(db, event.app_user_id);
  if (!profile) return { applied: false };
  const tier = tierFromProduct(event.product_id);
  const eventType = event.type ?? '';
  const activeTypes = ['INITIAL_PURCHASE', 'RENEWAL', 'PRODUCT_CHANGE', 'UNCANCELLATION'];
  const inactiveTypes = ['EXPIRATION', 'CANCELLATION'];

  // A lifetime product is a one-time purchase; a cancellation of one is a refund.
  if (/lifetime/i.test(event.product_id ?? '')) {
    if (tier && (eventType === 'NON_RENEWING_PURCHASE' || eventType === 'INITIAL_PURCHASE')) {
      await grantLifetime(db, profile.id, tier, null);
      return { applied: true };
    }
    if (inactiveTypes.includes(eventType)) {
      await db.execute(sql`
        select public.transition_subscription_webhook(${profile.id}::uuid, ${'lifetime'}, ${'cancelled'})`);
      return { applied: true };
    }
    return { applied: false };
  }

  if (tier && activeTypes.includes(eventType)) {
    const term = termFromProduct(event.product_id);
    const periodEnd = event.expiration_at_ms ? new Date(event.expiration_at_ms) : addPeriod(new Date(), term);
    const status = event.period_type === 'TRIAL' ? 'trialing' : 'active';
    await upsertSubscription(db, { userId: profile.id, planTier: tier, rail: 'revenuecat', status, term, currentPeriodEnd: periodEnd });
    return { applied: true };
  }
  if (inactiveTypes.includes(eventType)) {
    // Turning auto-renew off keeps what was paid for (or the rest of a trial);
    // a support refund or an expiry ends access now.
    if (eventType === 'CANCELLATION' && event.cancel_reason !== 'CUSTOMER_SUPPORT' && event.expiration_at_ms) {
      const existing = await db.query.subscriptions.findFirst({
        where: (row, { and, eq }) => and(eq(row.userId, profile.id), eq(row.rail, 'revenuecat')),
        orderBy: (row, { desc }) => [desc(row.createdAt)],
      });
      if (existing) {
        await db.execute(sql`
          select public.transition_subscription_webhook(
            ${profile.id}::uuid, ${'revenuecat'}, ${existing.status}, ${timestamp(new Date(event.expiration_at_ms))}::timestamptz, ${true})`);
        return { applied: true };
      }
    }
    const status = eventType === 'EXPIRATION' ? 'expired' : 'cancelled';
    await db.execute(sql`
      select public.transition_subscription_webhook(${profile.id}::uuid, ${'revenuecat'}, ${status})`);
    return { applied: true };
  }
  return { applied: false };
}

/**
 * Activate a creator subscription from a captured Razorpay payment.
 *
 * Trust: unlike the client verify path, no signature check is needed here
 * because the webhook's HMAC over the raw body already proved the event came
 * from Razorpay. Amount and identity still come from the database (the plan's
 * price, the order's subscriber) rather than from the payload's notes, and
 * activateSubscription is idempotent by payment id, so a webhook that races the
 * client's verify call cannot double-charge the ledger or extend the period
 * twice.
 */
export async function applyCreatorSubscriptionPayment(db: DbClient, payment: RzpPayment): Promise<{ applied: boolean }> {
  const planId = payment.notes?.planId;
  const subscriberId = payment.notes?.subscriberId;
  if (!planId || !subscriberId || !payment.id) return { applied: false };
  const plan = await db.query.subscriptionPlans.findFirst({ where: (p, { eq }) => eq(p.id, planId) });
  if (!plan || !plan.active) return { applied: false };
  // The captured amount must cover the plan; a tampered order note cannot
  // buy a plan with a cheaper payment.
  if ((payment.amount ?? 0) < plan.priceMinor) return { applied: false };
  const { activateSubscription } = await import('./subscriptions');
  await activateSubscription(db, {
    plan: {
      id: plan.id, channelId: plan.channelId, creatorId: plan.creatorId, name: plan.name,
      priceMinor: plan.priceMinor, feeBps: plan.feeBps, gatewayBps: plan.gatewayBps,
      interval: plan.interval, trialDays: plan.trialDays, active: plan.active,
    },
    subscriberId,
    paymentId: payment.id,
  });
  return { applied: true };
}

type RzpPayment = { id?: string; status?: string; amount?: number; notes?: Record<string, string>; email?: string };
type RzpSubscriptionEntity = { id?: string; status?: string; current_end?: number; start_at?: number; notes?: Record<string, string> };
type RzpPaymentLink = { id?: string; status?: string; notes?: Record<string, string> };
type RzpRefund = { id?: string; payment_id?: string; amount?: number; status?: string; notes?: Record<string, string> };

export async function applyRazorpayEvent(
  db: DbClient,
  body: { event?: string; payload?: { payment?: { entity?: RzpPayment }; subscription?: { entity?: RzpSubscriptionEntity }; refund?: { entity?: RzpRefund }; payment_link?: { entity?: RzpPaymentLink } } },
): Promise<{ applied: boolean }> {
  const payment = body.payload?.payment?.entity;
  const link = body.payload?.payment_link?.entity;
  const subEntity = body.payload?.subscription?.entity;
  const refund = body.payload?.refund?.entity;
  const event = body.event ?? '';

  // Refunds must be handled before the notes/user guard below: refund
  // payloads may omit the payment entity's notes, and a refunded payment must
  // revoke access even when the original attribution came from the profile.
  if (event === 'refund.processed' || event === 'payment.refunded') {
    return applyRazorpayRefund(db, { event, payment, refund });
  }

  // Creator-subscription orders (Phase 5) are a different product from the
  // Choply plan: their notes carry kind=creator_subscription and no planTier,
  // so they used to fall through to `applied: false` and only the client's
  // verify call ever activated them. The webhook is the durable path when the
  // app never returns from checkout.
  if (
    (event === 'payment.captured' || event === 'order.paid')
    && payment?.status === 'captured'
    && payment.notes?.kind === 'creator_subscription'
  ) {
    return applyCreatorSubscriptionPayment(db, payment);
  }

  // Subscription events carry the payment too, whose notes are empty; the
  // subscription's own notes must not be hidden behind them.
  const notes: Record<string, string> = { ...subEntity?.notes, ...link?.notes, ...payment?.notes };
  const userId = notes.userId;
  if (!userId) return { applied: false };
  let profile = /^[0-9a-f-]{36}$/i.test(userId) ? await payerProfile(db, { id: userId }) : null;

  // One-time payments carry planTier+term in notes (order and payment-link flows).
  if ((event === 'payment.captured' || event === 'order.paid' || event === 'payment_link.paid') && payment?.status === 'captured') {
    if (!profile) {
      if (!payment.email) return { applied: false };
      profile = await payerProfile(db, { email: payment.email });
      if (!profile) return { applied: false };
    }
    const tier = normalizeTier(notes.planTier);
    if (!tier || tier === 'free') return { applied: false };
    if (notes.term === 'lifetime') {
      // The captured amount must cover the price, whatever the notes claim.
      if ((payment.amount ?? 0) < (priceInrFor(tier, 'lifetime') ?? Infinity) * 100) return { applied: false };
      await grantLifetime(db, profile.id, tier, payment.id ?? null);
      return { applied: true };
    }
    const term = notes.term === 'yearly' ? 'yearly' : 'monthly';
    await upsertSubscription(db, {
      userId: profile.id,
      planTier: tier,
      rail: 'razorpay',
      status: 'active',
      term,
      currentPeriodEnd: addPeriod(new Date(), term),
      railSubscriptionId: payment.id ?? notes.orderId ?? null,
    });
    return { applied: true };
  }

  // UPI Autopay / subscription lifecycle events.
  const subEvents: Record<string, string> = {
    'subscription.authenticated': 'active',
    'subscription.activated': 'active',
    'subscription.charged': 'active',
    'subscription.resumed': 'active',
    // A renewal charge failed and is being retried: grace, not a free period.
    'subscription.pending': 'past_due',
    'subscription.halted': 'past_due',
    'subscription.cancelled': 'cancelled',
    'subscription.completed': 'expired',
  };
  if (subEntity && subEvents[event] && profile) {
    // Authentication only grants something when the first cycle starts later:
    // a free trial, or a first year already paid for up front.
    const startsLater = notes.kind === 'trial' || notes.kind === 'first_year';
    if (event === 'subscription.authenticated' && !startsLater) return { applied: false };
    const tier = normalizeTier(notes.planTier);
    // A stale/replayed event for an older, cheaper plan must not downgrade a
    // paying customer: keep the tier already on the row unless this event is
    // for a newer period. (Notes are echoed from the original create call, so
    // their tier can lag the subscription's actual plan.)
    const existing = await db.query.subscriptions.findFirst({
      where: (row, { and, eq }) => and(eq(row.userId, profile!.id), eq(row.rail, 'razorpay')),
      orderBy: (row, { desc }) => [desc(row.createdAt)],
    });
    // An abandoned or replaced checkout being cancelled says nothing about the
    // subscription the user holds now.
    const ended = event === 'subscription.cancelled' || event === 'subscription.completed';
    if (ended && existing?.railSubscriptionId && subEntity.id && existing.railSubscriptionId !== subEntity.id) {
      return { applied: false };
    }
    const staleEvent = existing?.currentPeriodEnd != null && subEntity.current_end != null
      && subEntity.current_end * 1000 < existing.currentPeriodEnd.getTime()
      && tier != null && tier !== existing.planTier;
    const effectiveTier = (staleEvent ? (existing!.planTier as PlanTier) : tier) ?? (existing?.planTier as PlanTier | undefined) ?? 'pro';
    const term: SubscriptionTerm = notes.term === 'yearly' || notes.term === 'weekly' ? notes.term : 'monthly';
    const startAt = Number(notes.startAt ?? 0) * 1000;
    let periodEnd: Date;
    if (event === 'subscription.authenticated' && startAt > 0) periodEnd = new Date(startAt);
    // While a charge is failing the unpaid cycle must not count as paid time.
    else if (event === 'subscription.pending') periodEnd = existing?.currentPeriodEnd ?? new Date();
    else if (subEntity.current_end) periodEnd = new Date(subEntity.current_end * 1000);
    else periodEnd = existing?.currentPeriodEnd ?? addPeriod(new Date(), term);
    // Mid-period cancellations keep access until current_period_end; only
    // mark the row cancelled once the paid window has actually elapsed.
    const pendingCancel = event === 'subscription.cancelled' && periodEnd.getTime() > Date.now();
    let status = subEvents[event]!;
    if (pendingCancel) status = existing?.status === 'trialing' ? 'trialing' : 'active';
    else if (event === 'subscription.authenticated' && notes.kind === 'trial') status = 'trialing';
    const result = await upsertSubscription(db, {
      userId: profile.id,
      planTier: effectiveTier,
      rail: 'razorpay',
      status,
      term,
      currentPeriodEnd: periodEnd,
      railSubscriptionId: subEntity.id ?? null,
      cancelAtPeriodEnd: pendingCancel,
    });
    if (event === 'subscription.halted' && result.newlyHalted) {
      await notifyInbox(db, [{
        userId: profile.id,
        type: 'payment_failed',
        payload: {
          planTier: tier ?? 'pro',
          currentPeriodEnd: periodEnd.toISOString(),
          gracePeriodEndsAt: result.gracePeriodEndsAt?.toISOString() ?? null,
          railSubscriptionId: subEntity.id ?? null,
        },
      }]);
    }
    return { applied: true };
  }
  return { applied: false };
}

/** Razorpay refund handling: full refunds revoke immediately; partials are
 *  audit-only. Attribution falls back from payment/subscription notes to the
 *  customer email and finally to the subscription carrying the payment id. */
export async function applyRazorpayRefund(
  db: DbClient,
  input: { event: string; payment?: RzpPayment; refund?: RzpRefund },
): Promise<{ applied: boolean }> {
  const { payment, refund } = input;
  const paymentId = refund?.payment_id ?? payment?.id ?? null;
  const notes = payment?.notes ?? refund?.notes ?? {};
  const refundAmount = Number(refund?.amount ?? 0);
  const paymentAmount = Number(payment?.amount ?? 0);
  const full = paymentAmount > 0 && refundAmount >= paymentAmount;

  // A refunded creator-subscription payment revokes that channel at once: the
  // money is gone, so the membership and sealed key must go with it. A partial
  // refund leaves access (the subscriber still paid for most of the period).
  if (full && paymentId) {
    // Best-effort like the audit below: these tables are not guaranteed in
    // unit fakes, and a failed revoke must never stop the buyer's notice.
    try {
      const line = await db.query.subscriptionPayments.findFirst({
        where: (p, { eq }) => eq(p.providerPaymentId, paymentId!),
        columns: { subscriptionId: true },
      });
      const sub = line
        ? await db.query.channelSubscriptions.findFirst({ where: (cs, { eq }) => eq(cs.id, line.subscriptionId) })
        : null;
      if (sub) {
        await db.update(s.channelSubscriptions)
          .set({ status: 'expired', cancelAtPeriodEnd: true, currentPeriodEnd: new Date(), updatedAt: new Date() })
          .where(sql`id = ${sub.id}::uuid`);
        await db.delete(s.channelMembers)
          .where(sql`channel_id = ${sub.channelId}::uuid and user_id = ${sub.subscriberId}::uuid and role = 'subscriber'`);
        await db.delete(s.e2eConversationKeys)
          .where(sql`channel_id = ${sub.channelId}::uuid and user_id = ${sub.subscriberId}::uuid`);
        return { applied: true };
      }
    } catch (e) {
      console.error('creator subscription refund revoke failed', e);
    }
  }

  let profile: { id: string } | null = null;
  const notesUserId = notes.userId;
  if (notesUserId && /^[0-9a-f-]{36}$/i.test(notesUserId)) {
    profile = await payerProfile(db, { id: notesUserId });
  }
  if (!profile && payment?.email) profile = await payerProfile(db, { email: payment.email });
  if (!profile && paymentId) {
    const byRail = await db.query.subscriptions.findFirst({
      where: (sub, { and, eq }) => and(eq(sub.rail, 'razorpay'), eq(sub.railSubscriptionId, paymentId)),
      orderBy: (sub, { desc }) => [desc(sub.createdAt)],
    });
    if (byRail?.userId) {
      profile = await payerProfile(db, { id: byRail.userId });
    }
  }
  if (!profile) return { applied: false };

  if (full) {
    // Refunding the lifetime payment revokes lifetime and leaves any recurring
    // plan alone; any other refund does the reverse.
    const lifetime = await findLifetime(db, profile.id);
    const rail = lifetime && paymentId && lifetime.railSubscriptionId === paymentId ? 'lifetime' : 'razorpay';
    await db.execute(sql`
      select public.transition_subscription_webhook(
        ${profile.id}::uuid, ${rail}, ${'cancelled'}, ${timestamp(new Date())}::timestamptz)`);
  }

  // Best-effort side effects: these tables are not guaranteed in unit fakes.
  try {
    await logAudit(db, {
      workspaceId: null,
      actorId: profile.id,
      action: 'billing.refund_issued',
      target: {
        refundId: refund?.id ?? null,
        paymentId,
        amountMinor: refundAmount,
        full,
      },
    });
  } catch (e) {
    console.error('refund audit failed', e);
  }
  await notifyInbox(db, [{
    userId: profile.id,
    type: 'refund_issued',
    payload: { refundId: refund?.id ?? null, paymentId, amountMinor: refundAmount, full },
  }]);

  return { applied: true };
}

function normalizeTier(raw?: string): PlanTier | null {
  switch (raw) {
    case 'pro': case 'ai_pro_plus': case 'team': case 'enterprise': return raw;
    default: return null;
  }
}

/** Raw queries take timestamps as text: the driver rejects a Date there, which
 *  made every grant with a period end fail against a real database. */
function timestamp(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function addPeriod(from: Date, term: SubscriptionTerm): Date {
  return nextBillingDate(from, term);
}

/** Lifetime has no period end. Re-delivery of the same purchase is harmless. */
async function grantLifetime(db: DbClient, userId: string, planTier: PlanTier, paymentId: string | null) {
  await db.execute(sql`
    select public.upsert_subscription_webhook(
      ${userId}::uuid, ${planTier}, ${'lifetime'}, ${'active'}, ${'lifetime'},
      ${null}, ${paymentId}, ${false}, ${null}, ${null}
    )`);
}

async function upsertSubscription(
  db: DbClient,
  v: { userId: string; planTier: PlanTier; rail: BillingRailForSub; status: string; term: string; currentPeriodEnd: Date; railSubscriptionId?: string | null; cancelAtPeriodEnd?: boolean },
): Promise<{ newlyHalted: boolean; gracePeriodEndsAt: Date | null }> {
  const existing = await db.query.subscriptions.findFirst({
    where: (sub, { and, eq }) => and(eq(sub.userId, v.userId), eq(sub.rail, v.rail)),
    orderBy: (sub, { desc }) => [desc(sub.createdAt)],
  });

  const now = new Date();
  const keepsGrace = v.status === 'past_due'
    && existing?.status === 'past_due'
    && existing.gracePeriodEndsAt != null
    && existing.gracePeriodEndsAt.getTime() > now.getTime();
  const gracePeriodEndsAt = keepsGrace
    ? existing.gracePeriodEndsAt
    : subscriptionGraceEnd(v.status, v.currentPeriodEnd, now);
  const graceReminderSentAt = keepsGrace ? existing.graceReminderSentAt ?? null : null;

  // The subscriptions table has no client write policy (only the owner SELECT):
  // provider-driven writes go through a definer that checks the target user
  // exists. Grace bookkeeping travels with the same call so nothing updates the
  // row under the caller's (absent) identity.
  await db.execute(sql`
    select public.upsert_subscription_webhook(
      ${v.userId}::uuid, ${v.planTier}, ${v.rail}, ${v.status}, ${v.term},
      ${timestamp(v.currentPeriodEnd)}::timestamptz, ${v.railSubscriptionId ?? null}, ${v.cancelAtPeriodEnd ?? false},
      ${timestamp(gracePeriodEndsAt)}::timestamptz, ${timestamp(graceReminderSentAt)}::timestamptz
    )`);

  return {
    newlyHalted: v.status === 'past_due' && !keepsGrace,
    gracePeriodEndsAt,
  };
}

type BillingRailForSub = 'revenuecat' | 'razorpay';

// ── Provider-side purchase verification (docs/10 §5.5 entitlement integrity) ──

/**
 * Verify a Razorpay payment server-side before crediting anything:
 * GET /v1/payments/:id with Basic key auth; require captured + amount ≥ price.
 * Returns null when Razorpay credentials are not configured.
 */
export async function verifyRazorpayPayment(
  opts: { keyId?: string; keySecret?: string; apiBase?: string },
  paymentId: string,
  expectedMinor: number,
): Promise<{ ok: boolean; reason?: string }> {
  if (!opts.keyId || !opts.keySecret) {
    return { ok: false, reason: 'Razorpay verification not configured' };
  }
  const auth = Buffer.from(`${opts.keyId}:${opts.keySecret}`).toString('base64');
  // apiBase lets a test or the local stack point the same code at a stand-in
  // gateway; it is unset in production, so the real API is the default.
  const base = (opts.apiBase?.trim() || 'https://api.razorpay.com').replace(/\/$/, '');
  const res = await fetch(`${base}/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!res.ok) return { ok: false, reason: `razorpay ${res.status}` };
  const payment = (await res.json()) as RzpPayment;
  if (payment.status !== 'captured') return { ok: false, reason: `payment status ${payment.status}` };
  if ((payment.amount ?? 0) < expectedMinor) return { ok: false, reason: 'amount below addon price' };
  return { ok: true };
}
