// Route domain: billing — plans (public), entitlements, usage, add-ons,
// provider webhooks (API spec §2.14, §4).
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import {
  PRICING, ADDONS, PLANS, addonPurchaseSchema, type PlanTier, type BillingRail, checkoutOrderSchema,
} from '@choply/shared';
import {
  buildEntitlements,
  getActiveSubscription,
  getUsageCounters,
  creditAddon,
  applyRevenueCatEvent,
  applyRazorpayEvent,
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

  const db = c.get('db');
  const raw = await c.req.text();
  let body: { event?: RcEvent } = {};
  try { body = JSON.parse(raw) as { event?: RcEvent }; } catch { /* malformed */ }

  if (db && body.event?.id) {
    const inserted = await db.insert(s.billingEvents).values({
      rail: 'revenuecat',
      railEventId: body.event.id,
      payload: body as never,
    }).onConflictDoNothing({ target: s.billingEvents.railEventId }).returning({ id: s.billingEvents.id });
    // Apply first delivery only — replays are already reflected in state.
    if (inserted.length > 0) {
      await applyRevenueCatEvent(db, body.event).catch((e) => console.error('revenuecat apply failed', e));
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

billingPublicRoutes.post('/razorpay/webhook', async (c) => {
  const secret = c.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw err.authInvalid('Webhook not configured');
  const raw = await c.req.text();
  const signature = c.req.header('X-Razorpay-Signature') ?? '';
  // Razorpay signs the EXACT raw body with HMAC-SHA256(secret).
  if (!(await verifyHmacSha256Hex(secret, raw, signature))) {
    throw err.authInvalid('Invalid webhook signature');
  }

  const db = c.get('db');
  let body: RzpWebhookBody = {};
  try {
    body = JSON.parse(raw) as RzpWebhookBody;
  } catch { /* verified but malformed — log and ack */ }

  const eventId = body.payload?.payment?.entity?.id ?? `${body.event ?? 'event'}:${Date.now()}`;
  if (db) {
    const inserted = await db.insert(s.billingEvents).values({
      rail: 'razorpay',
      railEventId: eventId,
      payload: body as never,
    }).onConflictDoNothing({ target: s.billingEvents.railEventId }).returning({ id: s.billingEvents.id });
    if (inserted.length > 0) {
      await applyRazorpayEvent(db, body).catch((e) => console.error('razorpay apply failed', e));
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
interface RzpWebhookBody {
  event?: string;
  payload?: { payment?: { entity?: RzpPaymentEntity }; subscription?: { entity?: RzpSubscriptionEntity } };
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
      amountInr:
        p.term === 'yearly'
          ? (PRICING[p.planTier as PlanTier]?.yearlyInr ?? 0)
          : (PRICING[p.planTier as PlanTier]?.monthlyInr ?? 0),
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
    // RevenueCat receipts: when an API key is available, fall back to REST
    // verification by GET /v1/subscribers/{app_user_id} — the webhook-first
    // path still wins when seen in billing_events.
    if (process.env.REVENUECAT_API_KEY) {
      try {
        const rcRes = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(user.id)}`, {
          headers: { Authorization: `Bearer ${process.env.REVENUECAT_API_KEY}` },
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
    } else {
      const seen = await db.query.billingEvents.findFirst({
        where: (e, { eq }) => eq(e.railEventId, body.receiptOrOrderId),
      });
      if (!seen) throw err.validation('Unknown RevenueCat receipt — wait for the purchase webhook');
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
 *  Returns a JSON invoice (PDF generation is a follow-up). Looks up the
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
 *  TODO: replace the JSON envelope with a signed PDF once the customer's
 *  invoicing flow is in production. The PDF generator will live in
 *  `apps/api/src/lib/invoicePdf.ts`. */
billingRoutes.get('/invoice/:runId', async (c) => {
  const user = c.get('user');
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const runId = c.req.param('runId');
  const gstin = c.req.query('gstin') ?? null;

  // The runId is the `railEventId` (Razorpay `order_id`/`payment_id` or
  // RevenueCat `event_id`) — we look it up in the webhook ledger.
  const event = await db.query.billingEvents.findFirst({ where: (e, { eq }) => eq(e.railEventId, runId) });
  if (!event) throw err.notFound('Invoice not found for the given runId');

  const profile = await db.query.profiles.findFirst({ where: (p, { eq }) => eq(p.id, user.id) });
  if (!profile) throw err.notFound('Profile not found');

  // Pull the addon purchase record (the billed line item) when this is an
  // addon purchase; for subscription charges there is no addon row and we
  // fall back to the webhook payload.
  const addon = await db.query.addonPurchases.findFirst({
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
