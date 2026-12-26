// Route domain: billing — plans (public), entitlements, usage, add-ons,
// provider webhooks (API spec §2.14, §4).
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { eq, sql } from 'drizzle-orm';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import {
  PRICING, ADDONS, PLANS, addonPurchaseSchema, type PlanTier, type BillingRail, checkoutOrderSchema,
  subscriptionCreateSchema, lifetimeCreateSchema, priceInrFor, closingOfferInr, TRIAL, CLOSING_OFFER,
  type SubscriptionTerm, type BillingTerm, nextBillingDate,
} from '@choply/shared';
import { findLifetime, hasSubscribedBefore } from '../services/subscriptionAccess';
import { trackEvent } from '../lib/metrics';
import { getPrivilegedDb, bindRlsUser } from '../db';

/** A privileged client with the caller's RLS identity bound (a separate
 *  connection, so the identity is bound per call rather than per request
 *  transaction). Falls back to the request's own db when not configured. */
async function privilegedWithUser(env: Env, userId: string, fallback: DbClient): Promise<DbClient> {
  const privileged = getPrivilegedDb(env);
  if (!privileged) return fallback;
  await bindRlsUser(privileged, userId);
  return privileged;
}
import {
  buildEntitlements,
  getActiveSubscription,
  getUsageCounters,
  creditAddon,
  applyRevenueCatEvent,
  applyRazorpayEvent,
  asWebhookPayer,
  verifyRazorpayPayment,
  type EntitlementSource,
} from '../services/billingService';
import {
  GST_SAC_OIDAR,
  GST_DEFAULT_RATE,
  buildInvoicePreview,
  isValidGstin,
  type InvoicePreview,
  type AddonType,
  type PlanEntitlements,
  ANALYTICS_EVENTS,
} from '@choply/shared';

export const billingRoutes = new Hono<{ Bindings: Env }>();
export const billingPublicRoutes = new Hono<{ Bindings: Env }>();

/** GET /billing/plans — Public (no auth). Mirrors PRD §8 exactly. */
billingPublicRoutes.get('/plans', (c) =>
  c.json({
    data: (
      Object.keys(PRICING) as PlanTier[]
    ).map((tier) => ({
      id: tier,
      monthlyInr: PRICING[tier].monthlyInr,
      yearlyInr: PRICING[tier].yearlyInr,
      weeklyInr: PRICING[tier].weeklyInr ?? null,
      lifetimeInr: PRICING[tier].lifetimeInr ?? null,
      features: Object.keys(PLANS[tier]).filter((k) => k.endsWith('Max') || k.endsWith('PerMonth') || k.endsWith('PerDay')),
    })),
    addons: ADDONS.map((a) => ({ id: a.id, priceInr: a.priceInr })),
  }),
);

/** Webhooks (§4): signature verification happens BEFORE anything is persisted.
 *  Fail-closed — a missing secret rejects rather than trusting raw events,
 *  because billing_events feed subscription/entitlement state. */
billingPublicRoutes.post('/revenuecat/webhook', async (c) => {
  const auth = c.req.header('Authorization') ?? '';
  const expected = c.env.REVENUECAT_WEBHOOK_AUTH;
  if (!expected) throw err.authInvalid('Webhook not configured');
  // RevenueCat sends the shared secret as `Authorization: Bearer <secret>`.
  if (!timingSafeEqual(auth.replace(/^Bearer\s+/i, ''), expected)) {
    throw err.authInvalid('Invalid webhook signature');
  }

  // Webhooks resolve the payer by email when notes are absent, so they run on
  // the SEPARATE privileged connection (DATABASE_URL_PRIVILEGED) when it is
  // configured; otherwise the ordinary one (payer-by-email then finds nothing).
  const db = getPrivilegedDb(c.env) ?? c.get('db');
  const raw = await c.req.text();
  let body: { event?: RcEvent } = {};
  try { body = JSON.parse(raw) as { event?: RcEvent }; } catch { /* malformed */ }

  if (db && body.event?.id) {
    // Webhooks carry no caller identity, so the RLS ledger policies deny them
    // directly; this definer records the event and reports first delivery.
    const rows = await db.execute(sql`
      select id, inserted from public.ledger_record_billing_event(
        ${'revenuecat'}, ${body.event.id}, ${JSON.stringify(body)}::jsonb
      )`);
    const inserted = (rows[0] as { inserted?: boolean } | undefined)?.inserted === true;
    // Apply first delivery only — replays are already reflected in state.
    if (inserted) {
      const event = body.event;
      await asWebhookPayer(db, event.app_user_id, (tx) => applyRevenueCatEvent(tx, event))
        .catch((e) => console.error('revenuecat apply failed', e));
      // PRD §11 server-authoritative conversion event (store rail).
      const rcType = body.event?.type ?? '';
      if (rcType === 'INITIAL_PURCHASE' || rcType === 'RENEWAL') {
        trackEvent(c.env, body.event?.app_user_id ?? null, ANALYTICS_EVENTS.planPurchased, {
          rail: 'revenuecat',
          product: body.event?.product_id ?? null,
          term: /yearly|annual/i.test(body.event?.product_id ?? '') ? 'yearly' : 'monthly',
        });
      }
    }
  }
  return c.json({ received: true });
});

/** HMAC-SHA256 hex verify via WebCrypto (Workers-native, no Node deps). */
async function verifyHmacSha256Hex(secret: string, payload: string, signatureHex: string): Promise<boolean> {
  try {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sig = signatureHex.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sig)) return false;
    return crypto.subtle.verify(
      'HMAC',
      key,
      Uint8Array.from(sig.match(/.{2}/g)!.map((b) => Number.parseInt(b, 16))),
      enc.encode(payload),
    );
  } catch {
    return false;
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Razorpay plans are reusable resources. Resolve them once per isolate (env
// override wins) instead of creating a new plan on every checkout. The price
// is part of the key, so a catalogue change naturally provisions a new plan.
// Cold isolates may each create one plan — harmless, and the env overrides let
// ops pin canonical IDs.
const planIdCache = new Map<string, string>();
const planIdInflight = new Map<string, Promise<string>>();

async function resolveRazorpayPlanId(
  env: Env,
  auth: string,
  planTier: 'pro' | 'ai_pro_plus' | 'team',
  term: SubscriptionTerm,
  amountMinor: number,
): Promise<string> {
  const envKey = `RAZORPAY_PLAN_${planTier.toUpperCase()}_${term.toUpperCase()}` as keyof Env;
  const override = env[envKey];
  if (typeof override === 'string' && override) return override;

  const cacheKey = `${planTier}:${term}:${amountMinor}`;
  const cached = planIdCache.get(cacheKey);
  if (cached) return cached;
  const inflight = planIdInflight.get(cacheKey);
  if (inflight) return inflight;

  const pending = (async () => {
    const res = await fetch('https://api.razorpay.com/v1/plans', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        period: term,
        interval: 1,
        item: {
          name: `Choply ${planTier} (${term})`,
          amount: amountMinor,
          currency: 'INR',
          description: `Choply ${planTier} subscription — ${term}`,
        },
        notes: { planTier, term },
      }),
    });
    if (!res.ok) throw err.provider(`Razorpay plan failed (${res.status})`);
    const plan = (await res.json()) as { id?: string };
    if (!plan.id) throw err.provider('Razorpay plan response missing id');
    planIdCache.set(cacheKey, plan.id);
    return plan.id;
  })().finally(() => planIdInflight.delete(cacheKey));
  planIdInflight.set(cacheKey, pending);
  return pending;
}

billingPublicRoutes.post('/razorpay/webhook', async (c) => {
  const secret = c.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw err.authInvalid('Webhook not configured');
  const raw = await c.req.text();
  const signature = c.req.header('X-Razorpay-Signature') ?? '';
  // Razorpay signs the EXACT raw body with HMAC-SHA256(secret).
  if (!(await verifyHmacSha256Hex(secret, raw, signature))) {
    throw err.authInvalid('Invalid webhook signature');
  }

  // Same as the RevenueCat webhook: payer lookup may go by email.
  const db = getPrivilegedDb(c.env) ?? c.get('db');
  let body: RzpWebhookBody = {};
  try {
    body = JSON.parse(raw) as RzpWebhookBody;
  } catch { /* verified but malformed — log and ack */ }

  const eventId = c.req.header('X-Razorpay-Event-Id')?.trim()
    || `${body.event ?? 'event'}:${await sha256Hex(raw)}`;
  if (db) {
    const rows = await db.execute(sql`
      select id, inserted from public.ledger_record_billing_event(
        ${'razorpay'}, ${eventId}, ${JSON.stringify(body)}::jsonb
      )`);
    const inserted = (rows[0] as { inserted?: boolean } | undefined)?.inserted === true;
    if (inserted) {
      const paid = body.payload?.payment?.entity;
      const payerRef = body.payload?.subscription?.entity?.notes?.userId
        ?? body.payload?.payment_link?.entity?.notes?.userId
        ?? paid?.notes?.userId ?? body.payload?.refund?.entity?.notes?.userId ?? paid?.email;
      await asWebhookPayer(db, payerRef, (tx) => applyRazorpayEvent(tx, body))
        .catch((e) => console.error('razorpay apply failed', e));
      // PRD §11 server-authoritative conversion event (UPI AutoPay rail).
      const rzpType = body.event ?? '';
      const rzpNotes = body.payload?.payment?.entity?.notes ?? body.payload?.subscription?.entity?.notes ?? {};
      if (rzpType === 'payment.captured' || rzpType === 'subscription.activated' || rzpType === 'subscription.charged') {
        trackEvent(c.env, rzpNotes.userId ?? null, ANALYTICS_EVENTS.planPurchased, {
          rail: 'razorpay',
          plan: rzpNotes.planTier ?? null,
          term: rzpNotes.term ?? 'monthly',
        });
      }
    }
  }
  return c.json({ received: true });
});

interface RcEvent {
  id?: string;
  type?: string;
  app_user_id?: string;
  product_id?: string;
  expiration_at_ms?: number;
}
interface RzpPaymentEntity { id?: string; status?: string; amount?: number; notes?: Record<string, string>; email?: string }
interface RzpSubscriptionEntity { id?: string; status?: string; current_end?: number; notes?: Record<string, string> }
interface RzpRefundEntity { id?: string; payment_id?: string; amount?: number; status?: string; notes?: Record<string, string> }
interface RzpWebhookBody {
  event?: string;
  payload?: {
    payment?: { entity?: RzpPaymentEntity };
    subscription?: { entity?: RzpSubscriptionEntity };
    refund?: { entity?: RzpRefundEntity };
    payment_link?: { entity?: { notes?: Record<string, string> } };
  };
}

/** GET /billing/entitlements — typed mirror of PRD §9; clients cache ≤5 min. */
billingRoutes.get('/entitlements', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const sub = await getActiveSubscription(db, user.id);
  const source: EntitlementSource = (sub?.rail as BillingRail) ?? 'manual';
  const expiresAt = sub?.currentPeriodEnd?.toISOString();

  return c.json(buildEntitlements(tier, source, expiresAt));
});

/** GET /billing/usage — every §9 counter with limit + resetsAt. */
billingRoutes.get('/usage', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const tier = await resolveTier(db, user.id);
  const counters = await getUsageCounters(db, user.id, tier);

  const addonRow = await db.query.usageCounters.findFirst({
    where: (u, { and, eq }) => and(eq(u.userId, user.id), eq(u.periodKind, 'monthly')),
  });

  return c.json({
    periodStart: counters[0]?.resetsAt ?? null,
    counters: [
      ...counters,
      {
        key: 'addonMinutes',
        used: Number(addonRow?.addonMinutesBalance ?? 0),
        limit: -1,
        resetsAt: counters.find((x) => x.key === 'partnerMinutes')?.resetsAt ?? null,
      },
    ],
  });
});

/**
 * GET /billing/invoices — purchase history for the caller's own account.
 * Backs the Settings → Billing invoice list. Sourced from `addon_purchases`
 * (one row per provider-verified purchase) plus active subscription rows, so
 * it never needs a separate ledger table.
 */
billingRoutes.get('/invoices', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const wsId = c.get('workspaceId') ?? null;
  // Personal scope: only the caller's own rows. Workspace scope (X-Workspace-Id
  // set): the caller's rows OR the workspace's — Team invoices live on the ws.
  const [purchases, subs] = await Promise.all([
    db.query.addonPurchases.findMany({
      where: wsId
        ? (a, { eq, or }) => or(eq(a.userId, user.id), eq(a.workspaceId, wsId))
        : (a, { eq }) => eq(a.userId, user.id),
      orderBy: (a, { desc }) => [desc(a.createdAt)],
      limit: 100,
    }),
    db.query.subscriptions.findMany({
      where: wsId
        ? (p, { eq, or }) => or(eq(p.userId, user.id), eq(p.workspaceId, wsId))
        : (p, { eq }) => eq(p.userId, user.id),
      orderBy: (p, { desc }) => [desc(p.createdAt)],
      limit: 50,
    }),
  ]);

  const addonLabel: Record<string, string> = {
    partner_min_60: 'Cooking Partner +60 min',
    partner_min_300: 'Cooking Partner +300 min',
    extra_seat: 'Extra team seat',
    extra_workspace: 'Extra workspace',
    priority_voice: 'Priority voice pack',
  };

  const data = [
    ...purchases.map((p) => ({
      id: p.id,
      amountInr: (p.priceMinor ?? 0) / 100,
      description: `${addonLabel[p.addon] ?? p.addon}${p.quantity > 1 ? ` ×${p.quantity}` : ''}`,
      createdAt: (p.createdAt ?? new Date()).toISOString(),
      status: p.status === 'active' ? ('paid' as const) : (p.status as 'open' | 'failed'),
    })),
    ...subs.map((p) => ({
      id: p.id,
      // A trial has not been charged yet.
      amountInr: p.status === 'trialing' ? 0 : (priceInrFor(p.planTier as PlanTier, p.term as BillingTerm) ?? 0),
      description: `${p.planTier} · ${p.term}`,
      createdAt: (p.createdAt ?? new Date()).toISOString(),
      status:
        p.status === 'active' || p.status === 'trialing'
          ? ('paid' as const)
          : p.status === 'past_due'
            ? ('failed' as const)
            : ('open' as const),
    })),
  ]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 100);

  return c.json({ data });
});

/** POST /billing/addons — provider-verified purchase, then credit (§5.5). */
/**
 * Which declared entitlement each add-on rides on. Add-ons with no entry are
 * unconditionally purchasable (e.g. priority_voice).
 */
const ADDON_REQUIRES: Partial<Record<AddonType, keyof PlanEntitlements>> = {
  partner_min_60: 'minutePacks',
  partner_min_300: 'minutePacks',
};

billingRoutes.post('/addons', validate(addonPurchaseSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');

  const body = c.get('validated') as { addonId: 'partner_min_60' | 'partner_min_300' | 'extra_seat' | 'extra_workspace' | 'priority_voice'; rail: BillingRail; receiptOrOrderId: string };

  const tier = await resolveTier(db, user.id);
  // `minutePacks` (§9.7) is the declared flag for the partner-minute add-ons and
  // was never checked — it is true on every plan today, so this gate is
  // currently permissive, but it now tracks the plan matrix if that changes.
  if (ADDON_REQUIRES[body.addonId] && !PLANS[tier][ADDON_REQUIRES[body.addonId]!]) {
    throw err.entitlementPlan(`${ADDON_REQUIRES[body.addonId]} is not available on ${tier}`);
  }
  if (body.addonId === 'extra_seat' && tier !== 'team') {
    throw err.entitlementPlan('Extra seats require the Team plan');
  }
  if (body.addonId === 'extra_workspace' && !PLANS[tier].canCreateWorkspace) {
    throw err.entitlementPlan('Extra workspaces require ai_pro_plus or Team');
  }

  // Entitlement integrity (docs/10 §5.5): the app never trusts local purchase
  // state — Razorpay payments are re-fetched server-side before crediting.
  if (body.rail === 'razorpay') {
    const addon = ADDONS.find((a) => a.id === body.addonId);
    const expected = (addon?.priceInr ?? 0) * 100;
    const verdict = await verifyRazorpayPayment(
      { keyId: c.env.RAZORPAY_KEY_ID, keySecret: c.env.RAZORPAY_KEY_SECRET },
      body.receiptOrOrderId,
      expected,
    );
    if (!verdict.ok) throw err.validation(`Payment verification failed: ${verdict.reason ?? 'unknown'}`);
  } else {
    // RevenueCat receipts: REST-verify that the entitlement is active. The key
    // lives on `c.env` (Workers runtime config); a missing key fails closed
    // rather than silently weakening verification.
    const rcKey = c.env.REVENUECAT_API_KEY;
    if (!rcKey) throw err.provider('RevenueCat not configured');
    try {
      const rcRes = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(user.id)}`, {
        headers: { Authorization: `Bearer ${rcKey}` },
      });
      if (!rcRes.ok) throw new Error('rc lookup failed');
      const data = (await rcRes.json()) as { subscriber?: { entitlements?: Record<string, { expires_date?: string }> } };
      // Auto-buy minutes addon only credits when the corresponding
      // entitlement is present AND not expired.
      const map: Record<string, string> = { partner_min_60: 'partner_minutes_60', partner_min_300: 'partner_minutes_300' };
      const ent = data.subscriber?.entitlements?.[map[body.addonId] ?? ''];
      if (!ent || (ent.expires_date && new Date(ent.expires_date) < new Date())) {
        throw new Error('entitlement not active');
      }
    } catch (e) {
      throw err.validation(`RevenueCat verification failed: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  const result = await creditAddon(db, user.id, body.addonId, body.rail as EntitlementSource, body.receiptOrOrderId);
  return c.json(result, 201);
});

/** POST /billing/razorpay/order — creates a real order for the paywall rail.
 *  notes carry userId/plan/term so payment.captured grants the subscription. */
billingRoutes.post('/razorpay/order', validate(checkoutOrderSchema), async (c) => {
  const user = c.get('user');
  if (!c.env.RAZORPAY_KEY_ID || !c.env.RAZORPAY_KEY_SECRET) {
    throw err.provider('Razorpay not configured');
  }
  const parsed = { data: c.get('validated') as { planTier: 'pro' | 'ai_pro_plus' | 'team'; term: 'monthly' | 'yearly' }, success: true };

  const priceInr = parsed.data.term === 'yearly'
    ? PRICING[parsed.data.planTier].yearlyInr
    : PRICING[parsed.data.planTier].monthlyInr;
  if (priceInr <= 0) throw err.validation('Selected plan is not purchasable directly');

  const auth = Buffer.from(`${c.env.RAZORPAY_KEY_ID}:${c.env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: priceInr * 100,
      currency: 'INR',
      receipt: `choply:${parsed.data.planTier}:${parsed.data.term}`,
      notes: { userId: user.id, planTier: parsed.data.planTier, term: parsed.data.term },
    }),
  });
  if (!res.ok) throw err.provider(`Razorpay order failed (${res.status})`);
  const order = (await res.json()) as { id: string; amount: number; currency: string; short_url?: string };
  return c.json({
    orderId: order.id,
    amountMinor: order.amount,
    currency: order.currency,
    keyId: c.env.RAZORPAY_KEY_ID,
    // Hosted payment page (RN without the native SDK) — capture webhook applies.
    paymentUrl: order.short_url ?? `https://api.razorpay.com/v1/checkout/${order.id}`,
  }, 201);
});

/** POST /billing/razorpay/subscription — UPI AutoPay / card e-mandate.
 *  Plans are cached (env override or one-time creation); the subscription's
 *  notes carry userId/planTier/term so subscription.* webhooks attribute it.
 *  Razorpay's standard UPI AutoPay per-debit limit is ₹15,000, so `team`
 *  yearly (₹22,999) is flagged `upiAutopayEligible: false` and must settle
 *  via card/e-mandate. */
billingRoutes.post('/razorpay/subscription', validate(subscriptionCreateSchema), async (c) => {
  const user = c.get('user');
  const keyId = c.env.RAZORPAY_KEY_ID;
  const keySecret = c.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw err.provider('Razorpay not configured');

  const body = c.get('validated') as { planTier: 'pro' | 'ai_pro_plus' | 'team'; term: SubscriptionTerm; offer?: 'closing' };
  const priceInr = priceInrFor(body.planTier, body.term);
  if (priceInr === undefined) throw err.validation('This plan is not sold that way');
  const amountMinor = priceInr * 100;

  const db = c.get('db') as DbClient | null;
  if (db && body.planTier === 'pro' && (await findLifetime(db, user.id))) {
    throw err.validation('You already have Pro for life');
  }

  // Trial and offer are decided here, never by what the app says it showed.
  const newcomer = db ? !(await hasSubscribedBefore(db, user.id)) : false;
  const offerAllowed = newcomer && body.planTier === CLOSING_OFFER.tier && body.term === CLOSING_OFFER.term;
  if (body.offer && !offerAllowed) throw err.validation('This offer is for first-time subscribers');
  const trial = !body.offer && newcomer && body.term === TRIAL.term
    && (TRIAL.tiers as readonly string[]).includes(body.planTier);

  const now = new Date();
  // A later start means nothing is charged on the plan until then. With the
  // offer, the discounted first year is taken up front as an add-on and the
  // full-price renewals begin a year from now.
  const startAt = body.offer
    ? Math.floor(nextBillingDate(now, 'yearly').getTime() / 1000)
    : trial ? Math.floor(now.getTime() / 1000) + TRIAL.days * 86_400 : null;
  const firstYearInr = body.offer ? closingOfferInr() : null;

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const planId = await resolveRazorpayPlanId(c.env, auth, body.planTier, body.term, amountMinor);

  const res = await fetch('https://api.razorpay.com/v1/subscriptions', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan_id: planId,
      // Razorpay requires an explicit finite billing cycle.
      total_count: body.term === 'yearly' ? 10 : body.term === 'weekly' ? 520 : 120,
      quantity: 1,
      customer_notify: 1,
      ...(startAt ? { start_at: startAt } : {}),
      ...(firstYearInr ? { addons: [{ item: { name: 'Choply Pro, first year', amount: firstYearInr * 100, currency: 'INR' } }] } : {}),
      notes: {
        userId: user.id, planTier: body.planTier, term: body.term,
        ...(startAt ? { kind: body.offer ? 'first_year' : 'trial', startAt: String(startAt) } : {}),
      },
    }),
  });
  if (!res.ok) throw err.provider(`Razorpay subscription failed (${res.status})`);
  const subscription = (await res.json()) as { id?: string; status?: string; short_url?: string };
  if (!subscription.id) throw err.provider('Razorpay subscription response missing id');

  return c.json({
    subscriptionId: subscription.id,
    status: subscription.status ?? 'created',
    amountMinor,
    currency: 'INR',
    keyId,
    // Hosted authorisation page — the activated webhook grants the tier.
    paymentUrl: subscription.short_url ?? '',
    upiAutopayEligible: amountMinor <= 1_500_000,
    trialDays: trial ? TRIAL.days : 0,
    firstChargeMinor: firstYearInr ? firstYearInr * 100 : trial ? 0 : amountMinor,
  }, 201);
});

/** GET /billing/offers — what this caller, specifically, may still be offered. */
billingRoutes.get('/offers', async (c) => {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');

  const [subscribed, lifetime] = await Promise.all([hasSubscribedBefore(db, user.id), findLifetime(db, user.id)]);
  return c.json({
    lifetimeOwned: Boolean(lifetime),
    trial: subscribed ? null : { days: TRIAL.days, term: TRIAL.term, tiers: [...TRIAL.tiers] },
    closingOffer: subscribed ? null : {
      planTier: CLOSING_OFFER.tier,
      term: CLOSING_OFFER.term,
      percentOff: CLOSING_OFFER.percentOff,
      firstYearInr: closingOfferInr(),
      regularInr: PRICING[CLOSING_OFFER.tier].yearlyInr,
    },
  });
});

/** POST /billing/razorpay/lifetime — a one-time Razorpay payment link. The
 *  payment webhook grants lifetime access. */
billingRoutes.post('/razorpay/lifetime', validate(lifetimeCreateSchema), async (c) => {
  const user = c.get('user');
  const keyId = c.env.RAZORPAY_KEY_ID;
  const keySecret = c.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw err.provider('Razorpay not configured');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');

  const { planTier } = c.get('validated') as { planTier: 'pro' };
  const priceInr = priceInrFor(planTier, 'lifetime');
  if (priceInr === undefined) throw err.validation('This plan is not sold that way');
  if (await findLifetime(db, user.id)) throw err.validation('You already have Pro for life');
  // Never leave someone paying every month for what they now own outright.
  const current = await getActiveSubscription(db, user.id);
  if (current && !current.cancelAtPeriodEnd) {
    throw err.validation('Cancel your current plan first, then buy lifetime access');
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: priceInr * 100,
      currency: 'INR',
      description: 'Choply Pro, lifetime',
      notes: { userId: user.id, planTier, term: 'lifetime' },
    }),
  });
  if (!res.ok) throw err.provider(`Razorpay payment link failed (${res.status})`);
  const link = (await res.json()) as { id?: string; short_url?: string };
  if (!link.short_url) throw err.provider('Razorpay payment link response missing URL');

  return c.json({ paymentUrl: link.short_url, amountMinor: priceInr * 100, currency: 'INR' }, 201);
});

/** GET /billing/subscription — the caller's active subscription plus the
 *  pending-cancellation flag. Store-managed (RevenueCat) rows are read-only
 *  here; the client deep-links to the store to manage them. */
billingRoutes.get('/subscription', async (c) => {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');

  const plan = await resolveTier(db, user.id);
  const sub = await getActiveSubscription(db, user.id);
  if (!sub) return c.json({ plan, subscription: null });

  const currentPeriodEnd = sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null;
  return c.json({
    plan,
    subscription: {
      id: sub.id,
      planTier: sub.planTier,
      rail: sub.rail,
      status: sub.status,
      term: sub.term,
      currentPeriodEnd,
      nextChargeAt: sub.cancelAtPeriodEnd ? null : currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    },
  });
});

/** POST /billing/subscription/cancel — schedule cancellation at cycle end.
 *  Razorpay supports `cancel_at_cycle_end`; store subscriptions (RevenueCat)
 *  must be cancelled in the App Store / Play Store, so we return a 409 with
 *  the manage URL instead of pretending to cancel. */
billingRoutes.post('/subscription/cancel', async (c) => {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');

  const sub = await getActiveSubscription(db, user.id);
  if (!sub) throw err.notFound('No active subscription');
  if (sub.rail === 'lifetime') throw err.validation('Lifetime access has nothing to cancel');

  if (sub.rail !== 'razorpay' || !sub.railSubscriptionId) {
    return c.json({
      cancelled: false,
      rail: sub.rail,
      manageUrl: sub.rail === 'revenuecat' ? 'https://apps.apple.com/account/subscriptions' : null,
      currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      message: 'Store-managed subscription — cancel from the App Store or Play Store.',
    }, 409);
  }

  const keyId = c.env.RAZORPAY_KEY_ID;
  const keySecret = c.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw err.provider('Razorpay not configured');
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const cancelAt = (atCycleEnd: 0 | 1) => fetch(
    `https://api.razorpay.com/v1/subscriptions/${encodeURIComponent(sub.railSubscriptionId!)}/cancel`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancel_at_cycle_end: atCycleEnd }),
    },
  );
  let res = await cancelAt(1);
  // A trial or a prepaid first year has no billing cycle running yet, and
  // Razorpay refuses "at cycle end" for those. Cancelling outright stops the
  // future charges; access still runs to the date recorded here.
  if (res.status === 400) res = await cancelAt(0);
  if (!res.ok) throw err.provider(`Razorpay cancellation failed (${res.status})`);

  await db.execute(sql`
    select public.transition_subscription_webhook(
      ${user.id}::uuid, ${'razorpay'}, ${sub.status}, null, ${true})`);

  return c.json({
    cancelled: true,
    cancelAtPeriodEnd: true,
    currentPeriodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
    rail: 'razorpay',
  });
});

/** GET /billing/invoice/preview — pure GST invoice preview (no DB, no Razorpay).
 *  Query: amountMinor (paise, required), description, quantity, rate,
 *  sellerState (default 29/Karnataka), gstin (optional customer GSTIN),
 *  seq (invoice sequence, default 1). Returns the same math as the booked
 *  invoice endpoint so clients can render totals before payment. */
billingRoutes.get('/invoice/preview', async (c) => {
  const amountMinor = Number(c.req.query('amountMinor'));
  if (!Number.isInteger(amountMinor) || amountMinor < 0) {
    throw err.validation('amountMinor (integer paise) is required');
  }
  const gstin = c.req.query('gstin') ?? null;
  if (gstin && !isValidGstin(gstin)) throw err.validation('gstin is not a valid GSTIN');
  const preview: InvoicePreview = buildInvoicePreview({
    amountMinor,
    quantity: Math.max(1, Number(c.req.query('quantity') ?? 1)),
    description: c.req.query('description') ?? 'Choply subscription',
    rate: c.req.query('rate') ? Number(c.req.query('rate')) : GST_DEFAULT_RATE,
    sellerStateCode: c.req.query('sellerState') ?? sellerStateOf(c.env),
    customerGstin: gstin,
    invoiceSeq: Number(c.req.query('seq') ?? 1),
  });
  return c.json({
    ...preview,
    supplier: supplierOf(c.env),
    customer: { gstin },
    notes:
      'Preview only — not a tax invoice. The booked invoice is issued at ' +
      'GET /billing/invoice/:runId after the payment webhook lands.',
  });
});

/** Seller GSTIN/state come from env — never hardcoded (no fake GSTIN). */
function sellerStateOf(env: Env): string {
  return env.CHOPLY_SELLER_STATE ?? process.env.CHOPLY_SELLER_STATE ?? '29';
}

function supplierOf(env: Env) {
  const gstin = env.CHOPLY_GSTIN ?? process.env.CHOPLY_GSTIN;
  if (!gstin) {
    throw err.provider(
      'GSTIN_NOT_CONFIGURED: seller GSTIN is not configured (set CHOPLY_GSTIN). ' +
        'Invoice issue is disabled until the production GSTIN is provisioned.',
    );
  }
  return {
    legalName: 'Choply India Pvt Ltd',
    gstin,
    state: sellerStateOf(env),
    sac: GST_SAC_OIDAR,
  };
}

/** Deterministic invoice sequence derived from the payment run id. */
function seqForRunId(runId: string): number {
  let h = 0;
  for (let i = 0; i < runId.length; i++) h = (h * 31 + runId.charCodeAt(i)) % 1_000_000;
  return h;
}

/** GET /billing/invoice/:runId?gstin=... — M6 GST invoice for a paid run.
 *  Returns JSON by default, or a PDF when `format=pdf` (or Accept includes
 *  application/pdf); see services/pdf.ts renderInvoicePdf. Looks up the
 *  billing event by `railEventId` and joins against the user's profile
 *  to compose the GST line items. No live Razorpay calls — the ledger row
 *  written by the payment webhook is the single source of truth.
 *
 *  Indian GST rules: B2C invoices with a customer GSTIN are treated as
 *  B2B; the seller (Choply India Pvt Ltd) is the supplier, the supplied
 *  service is "Online Information & Database Access" (SAC 998315) at
 *  18% IGST for inter-state or 9% CGST + 9% SGST for intra-state. We
 *  compute the split based on the Choply-registered state vs the
 *  customer's GSTIN state.
 *
 *  The PDF is generated in-Worker by `services/pdf.ts` (no external
 *  service); e-invoicing/IRN remains a separate onboarding requirement. */
billingRoutes.get('/invoice/:runId', async (c) => {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  // The invoice prints the caller's own email. Use the separate privileged
  // connection with the SAME caller identity bound, so row policies still
  // scope it to this user while the email column is readable.
  const invoiceDb = await privilegedWithUser(c.env, user.id, db);
  const runId = c.req.param('runId');
  const gstin = c.req.query('gstin') ?? null;

  // The runId is the `railEventId` (Razorpay `order_id`/`payment_id` or
  // RevenueCat `event_id`). The ledger is not client-readable (it holds full
  // provider payloads), so the lookup goes through a definer that returns the
  // row ONLY when it paid for the caller's own subscription or add-on.
  const rows = await invoiceDb.execute(sql`
    select id, rail, rail_event_id as "railEventId", payload
    from public.billing_event_owned_by_caller(${runId})`);
  const event = rows[0] as { id: string; rail: string; railEventId: string; payload: unknown } | undefined;
  if (!event) throw err.notFound('Invoice not found for the given runId');

  const profile = await invoiceDb.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, user.id) });
  if (!profile) throw err.notFound('Profile not found');

  // Pull the addon purchase record (the billed line item) when this is an
  // addon purchase; for subscription charges there is no addon row and we
  // fall back to the webhook payload.
  const addon = await invoiceDb.query.addonPurchases.findFirst({
    where: (a, { and, eq }) => and(eq(a.userId, user.id), eq(a.id, runId)),
  });

  const amountMinor = addon?.priceMinor ?? (event.payload as { amountMinor?: number } | null)?.amountMinor ?? 0;
  if (gstin && !isValidGstin(gstin)) throw err.validation('gstin is not a valid GSTIN');

  const preview: InvoicePreview = buildInvoicePreview({
    amountMinor,
    quantity: addon?.quantity ?? 1,
    description: addon ? `Choply add-on: ${addon.addon}` : 'Choply subscription',
    rate: GST_DEFAULT_RATE,
    sellerStateCode: sellerStateOf(c.env),
    customerGstin: gstin,
    invoiceSeq: seqForRunId(runId),
  });

  const wantsPdf = c.req.query('format') === 'pdf' || (c.req.header('accept') ?? '').includes('application/pdf');
  if (wantsPdf) {
    const supplier = supplierOf(c.env);
    const { renderInvoicePdf } = await import('../services/pdf');
    const bytes = renderInvoicePdf({
      invoiceNumber: preview.invoiceNumber,
      issueDate: preview.issueDate,
      supplierName: supplier.legalName,
      supplierGstin: supplier.gstin,
      customerName: profile.displayName ?? profile.email ?? 'Customer',
      customerGstin: gstin,
      description: preview.description,
      quantity: preview.quantity,
      taxableValueMinor: preview.taxableValueMinor,
      taxRate: preview.taxRate,
      taxMinor: preview.taxMinor,
      totalMinor: preview.totalMinor,
      taxBreakup: preview.breakup,
    });
    return c.body(bytes as unknown as ArrayBuffer, 200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${preview.invoiceNumber}.pdf"` });
  }
  return c.json({
    invoiceNumber: preview.invoiceNumber,
    issueDate: preview.issueDate,
    supplier: supplierOf(c.env),
    customer: {
      legalName: profile.displayName,
      email: profile.email ?? null,
      gstin,
    },
    lines: [
      {
        description: preview.description,
        quantity: preview.quantity,
        unitPriceMinor: amountMinor,
        taxableValueMinor: preview.taxableValueMinor,
        taxRate: preview.taxRate,
        taxMinor: preview.taxMinor,
        totalMinor: preview.totalMinor,
      },
    ],
    totals: {
      subtotalMinor: preview.taxableValueMinor,
      taxMinor: preview.taxMinor,
      totalMinor: preview.totalMinor,
      currency: 'INR',
    },
    // Intra-state (seller state == customer GSTIN state, or no GSTIN on a
    // B2C counter sale) splits CGST + SGST 50/50; inter-state bills IGST.
    taxBreakup: preview.breakup,
    notes:
      'This is a system-generated invoice under Section 31 of the CGST Act, 2017. ' +
      'PDF + e-invoicing (IRN) integration lands in the customer onboarding sprint.',
  });
});
