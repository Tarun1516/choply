// Typed endpoint helpers for the /shopping domain (docs/06 §2.6, F4.2 +
// FR-4.4) — carts list/detail/export, checkout hand-off, budget summary and
// linked stores. Response shapes mirror apps/api/src/routes/shopping.ts
// verbatim (trust the route code: budget/summary returns totalMinor +
// topLabels, NOT an entries[] array, and checkout returns { handoff }).
import { api } from './client';

// ── types ──

export type CartState = 'draft' | 'confirmed' | 'ordered' | 'failed' | 'cancelled';

/** Deep-link rails wired in v1 (shopping.ts checkoutSchema enum). */
export type CheckoutPlatform = 'blinkit' | 'zepto' | 'instamart' | 'bigbasket' | 'ondc';

/** Row from GET /shopping/carts — item count + rupee total inlined by the
 *  server so the list renders without N detail fetches. */
export interface CartSummary {
  id: string;
  state: CartState;
  provider: string | null;
  currency: string;
  itemCount: number;
  /** Rupees (server divides subtotal_minor by 100); null until priced. */
  subtotalInr: number | null;
  priceCheckedAt: string | null;
  createdAt: string;
}

/** shopping_cart_items row as returned by GET /shopping/carts/:id (raw DB
 *  row — note subtotalMinor, not subtotalInr, and quantity as a string
 *  because the column is numeric). */
export interface CartItemRow {
  id: string;
  cartId: string;
  name: string;
  ingredientId: string | null;
  quantity: string;
  unit: string;
  /** Per-unit price in paise; null until the pricing worker quotes it. */
  unitPriceMinor: number | null;
  available: boolean;
  substitutionOf: string | null;
}

export interface CartDetail {
  id: string;
  ownerId: string | null;
  workspaceId: string | null;
  agentRunId: string | null;
  provider: string | null;
  state: CartState;
  /** Paise (integer column); null until the pricing worker fills it. */
  subtotalMinor: number | null;
  currency: string;
  priceCheckedAt: string | null;
  checkoutDeeplink: string | null;
  ondcOrderId: string | null;
  createdAt: string;
  items: CartItemRow[];
}

/** GET /shopping/carts/:id/export — plain-text list fallback (FR-4.2). */
export interface CartExport {
  cartId: string;
  itemCount: number;
  text: string;
}

export interface CheckoutRequest {
  platform: CheckoutPlatform;
  /** v1 rails only hand off via deep_link; ondc_init needs a confirmed run. */
  mode: 'deep_link' | 'ondc_init';
  agentRunId?: string;
}

/** POST /shopping/carts/:id/checkout success: platform hand-off payload. */
export interface CheckoutResult {
  handoff?:
    | { type: 'deep_link'; url?: string }
    | { type: 'ondc_transaction'; transactionId?: string };
}

/** GET /shopping/budget/summary. The route returns month-to-date totals +
 *  a per-label breakdown, not a raw ledger (entries[] stays server-side). */
export interface BudgetSummary {
  /** 'YYYY-MM' window the totals cover. */
  month: string;
  periodStart: string;
  periodEnd: string;
  /** Month-to-date spend in paise. */
  totalMinor: number;
  entryCount: number;
  /** sourceType → paise. */
  bySource: Record<string, number>;
  topLabels: Array<{ label: string; amountMinor: number }>;
  budget: {
    /** Monthly cap in paise; null when the user never set one. */
    monthlyCapMinor: number | null;
    alertPct: number;
    pct: number;
    alert: boolean;
  };
}

/** Row from GET /shopping/linked-accounts. */
export interface LinkedAccount {
  id: string;
  platform: string;
  status: string;
  linkedAt: string;
  scopes: string[];
}

// ── fetchers ──

export function listCarts(limit = 50) {
  return api.get<{ data: CartSummary[] }>(`/shopping/carts?limit=${limit}`);
}

export function fetchCart(id: string) {
  return api.get<CartDetail>(`/shopping/carts/${id}`);
}

export function exportCart(id: string) {
  return api.get<CartExport>(`/shopping/carts/${id}/export`);
}

/** POST /shopping/carts/:id/checkout. Each attempt mints a fresh key — the
 *  server's idempotency middleware replays same-key+same-body, and a retry
 *  after a stale-quote 409 must NOT be a replay. */
export function checkoutCart(id: string, body: CheckoutRequest) {
  return api.post<CheckoutResult>(`/shopping/carts/${id}/checkout`, body, newIdempotencyKey());
}

export function fetchBudgetSummary() {
  return api.get<BudgetSummary>('/shopping/budget/summary');
}

export function fetchLinkedAccounts() {
  return api.get<{ data: LinkedAccount[] }>('/shopping/linked-accounts');
}

// ── error classification (ApiClientError ducks as { code, message, details }) ──

type ApiErrorLike = { code?: string; message?: string; isEntitlement?: boolean };

export function apiErrorCode(e: unknown): string {
  return (e as ApiErrorLike | null)?.code ?? '';
}

export function apiErrorMessage(e: unknown, fallback: string): string {
  const msg = (e as ApiErrorLike | null)?.message;
  return msg && msg !== 'Request failed' ? msg : fallback;
}

/** 402 ENTITLEMENT_LIMIT (+ the plan-required variant) → paywall, never a
 *  silent cutoff (PRD §9). */
export function isEntitlementError(e: unknown): boolean {
  const err = e as ApiErrorLike | null;
  return err?.isEntitlement === true || err?.code === 'ENTITLEMENT_LIMIT' || err?.code === 'ENTITLEMENT_PLAN_REQUIRED';
}

/** Quotes are time-boxed (QUOTE_TTL_MS in shopping.ts): checkout aborts with
 *  CONFLICT "Cart quotes are stale — re-confirm to refresh prices" and the
 *  server fires a re-quote in the background. */
export function isStaleQuoteError(e: unknown): boolean {
  const err = e as ApiErrorLike | null;
  return err?.code === 'CONFLICT' && /stale/i.test(err?.message ?? '');
}

/** Cart already left 'draft' (ordered/cancelled/…). */
export function isNotDraftError(e: unknown): boolean {
  const err = e as ApiErrorLike | null;
  return err?.code === 'CONFLICT' && /not in draft/i.test(err?.message ?? '');
}

/** Agent-run confirmation gate (missing.md A3): run unconfirmed (409) or the
 *  run never requested confirmation (403). Both mean "confirm the run first". */
export function isAgentConfirmationError(e: unknown): boolean {
  const err = e as ApiErrorLike | null;
  if (!err) return false;
  return (
    (err.code === 'CONFLICT' && /not been confirmed/i.test(err.message ?? '')) ||
    err.code === 'AUTH_FORBIDDEN'
  );
}

// ── money formatting ──

/**
 * Hermes has no global crypto.randomUUID (see lib/powersync.ts) and the
 * idempotency middleware validates a UUID-shaped key, so mint a v4-format
 * hex string client-side.
 */
export function newIdempotencyKey(): string {
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16); // 8|9|a|b
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}

/** ₹ amount from a RUPEE value (the list endpoint already divides by 100).
 *  Manual lakh grouping — Intl.toLocaleString availability varies on Hermes. */
export function formatInr(valueInr: number): string {
  const neg = valueInr < 0;
  const abs = Math.abs(valueInr);
  const [whole, frac] = abs.toFixed(2).split('.');
  const digits = whole ?? '0';
  const cents = frac ?? '00';
  let grouped = digits;
  if (digits.length > 3) {
    const head = digits.slice(0, -3);
    const tail = digits.slice(-3);
    grouped = `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
  }
  return `${neg ? '-' : ''}₹${grouped}${cents === '00' ? '' : `.${cents}`}`;
}

/** ₹ amount from a paise (minor-unit) value. */
export function formatMinor(minor: number): string {
  return formatInr(minor / 100);
}
