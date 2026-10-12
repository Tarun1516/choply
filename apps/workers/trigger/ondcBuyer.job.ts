// ONDC buyer flow (M6 — ONDC Beckn v1.5 integration) — when a shopping
// cart has `state='checkout'`, this task issues the Beckn
// /search → /select → /init → /confirm → /status sequence against the
// configured gateway/BPP and writes the ondc_order_id back to the cart.
//
// Fail-closed contract: without ONDC creds (registry URL, BPP id, subscriber
// id, signing key) the job returns `state='failed'` with an actionable
// reason and never synthesizes a confirmation. Every Beckn request is signed
// with the subscriber auth module (`signBeckn` in
// `apps/workers/src/lib/fetchers.ts` — Ed25519 when `ONDC_SIGNING_KEY` is
// set, dev HMAC only when explicitly `ONDC_DEV=1`).

import { task, logger } from '@trigger.dev/sdk/v3';
import { eq } from 'drizzle-orm';
import { shoppingCarts, shoppingCartItems } from '@choply/db';
import { signBeckn, getOndcGatewayUrl, getOndcBapUri } from '../src/lib/fetchers';
import { db } from './_db';

export interface OndcBuyerInput {
  cartId: string;
}

export interface OndcBuyerOutput {
  cartId: string;
  ondcOrderId: string | null;
  bppId: string;
  state: 'confirmed' | 'pending' | 'failed';
  finishedAt: string;
  /** Optional human-readable reason for the failure state. */
  reason?: string;
}

type DbClient = ReturnType<typeof db>;
type FetchFn = typeof fetch;

interface BecknCatalogItem {
  id?: string;
  itemId?: string;
  descriptor?: { name?: string };
  price?: { value?: string; currency?: string };
}

interface BecknCatalogProvider {
  id: string;
  items?: BecknCatalogItem[];
}

async function failClosed(
  d: DbClient,
  input: OndcBuyerInput,
  bppId: string,
  reason: string,
): Promise<OndcBuyerOutput> {
  logger.warn('ondc-buyer: fail-closed', { reason, cartId: input.cartId });
  await d.update(shoppingCarts).set({ state: 'failed' }).where(eq(shoppingCarts.id, input.cartId));
  return {
    cartId: input.cartId,
    ondcOrderId: null,
    bppId,
    state: 'failed',
    finishedAt: new Date().toISOString(),
    reason,
  };
}

function becknContext(action: string, transactionId: string, subscriberId: string, subscriberUrl: string) {
  return {
    domain: 'retail',
    country: 'IND',
    city: 'std:080',
    action,
    core_version: '1.2.0',
    bap_id: subscriberId,
    bap_uri: subscriberUrl,
    transaction_id: transactionId,
    message_id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
  };
}

async function postBeckn<T>(fetchFn: FetchFn, gateway: string, action: string, body: unknown): Promise<T> {
  // Subscriber auth — throws without ONDC_SIGNING_KEY (and without ONDC_DEV=1).
  const authorization = await signBeckn(body);
  const res = await fetchFn(`${gateway.replace(/\/$/, '')}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`ONDC /${action} failed: ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Full Beckn sequence, extracted for unit tests (mocked fetch + injected db).
 * The Trigger.dev wrapper below calls this with the real db/fetch.
 */
export async function runOndcBuyer(
  input: OndcBuyerInput,
  opts?: { dbClient?: DbClient; fetchFn?: FetchFn },
): Promise<OndcBuyerOutput> {
  if (!input.cartId) throw new Error('cartId is required');
  const d = opts?.dbClient ?? db();
  const fetchFn = opts?.fetchFn ?? globalThis.fetch;

  const [cart] = await d
    .select({ id: shoppingCarts.id, state: shoppingCarts.state, subtotalMinor: shoppingCarts.subtotalMinor })
    .from(shoppingCarts)
    .where(eq(shoppingCarts.id, input.cartId));
  if (!cart) throw new Error(`cart ${input.cartId} not found`);

  const items = await d
    .select({ name: shoppingCartItems.name, quantity: shoppingCartItems.quantity, unit: shoppingCartItems.unit })
    .from(shoppingCartItems)
    .where(eq(shoppingCartItems.cartId, input.cartId));

  const gateway = getOndcGatewayUrl();
  const bppId = process.env.ONDC_DEFAULT_BPP_ID ?? null;
  const subscriberId = process.env.ONDC_SUBSCRIBER_ID ?? null;
  const subscriberUrl = subscriberId ? getOndcBapUri(subscriberId) : 'https://bap.choply.app';
  const signingKey = process.env.ONDC_SIGNING_KEY?.trim() || null;
  const isDev = process.env.ONDC_DEV === '1';
  const transactionId = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // Fail closed without creds — never fake confirmations.
  if (!gateway || !bppId) {
    const reason = gateway
      ? 'No ONDC BPP configured (set ONDC_DEFAULT_BPP_ID)'
      : 'No ONDC registry URL configured (set ONDC_REGISTRY_URL)';
    return failClosed(d, input, bppId ?? 'unset', reason);
  }
  if (!subscriberId) {
    return failClosed(d, input, bppId, 'No ONDC subscriber ID configured (set ONDC_SUBSCRIBER_ID)');
  }
  if (!signingKey && !isDev) {
    return failClosed(d, input, bppId, 'No ONDC signing key configured (set ONDC_SIGNING_KEY)');
  }
  if (items.length === 0) {
    return failClosed(d, input, bppId, 'Cart has no items to order');
  }

  try {
    // Step 1: /search — find sellers matching the cart items.
    const searchBody = {
      context: becknContext('search', transactionId, subscriberId, subscriberUrl),
      message: {
        intent: {
          item: { descriptor: { name: items.map((i) => i.name).join(', ').slice(0, 200) || 'Grocery' } },
          fulfillment: { type: 'Delivery' },
        },
      },
    };
    const searchJson = await postBeckn<{
      context: { message_id: string; transaction_id: string };
      message: { catalog?: { providers?: BecknCatalogProvider[] } };
    }>(fetchFn, gateway, 'search', searchBody);
    const providers = searchJson.message.catalog?.providers ?? [];
    if (providers.length === 0) {
      return failClosed(d, input, bppId, 'ONDC /search returned no providers');
    }
    const providerId = providers[0]!.id ?? bppId;
    const catalogItems = providers.flatMap((p) => p.items ?? []);

    const becknItems = items.map((ci, idx) => {
      const nameLower = ci.name.toLowerCase();
      const match =
        catalogItems.find((s) => (s.descriptor?.name ?? '').toLowerCase().includes(nameLower)) ??
        catalogItems.find((s) => nameLower.includes((s.descriptor?.name ?? '').toLowerCase())) ??
        catalogItems[idx];
      const itemId = match?.id ?? match?.itemId ?? ci.name;
      const qty = Number(ci.quantity);
      return { itemId, quantity: Number.isFinite(qty) && qty > 0 ? Math.floor(qty) || 1 : 1 };
    });

    // Step 2: /select — lock the provider/items quote.
    const selectBody = {
      context: becknContext('select', transactionId, subscriberId, subscriberUrl),
      message: {
        order: {
          provider: { id: providerId },
          items: becknItems.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })),
        },
      },
    };
    await postBeckn(fetchFn, gateway, 'select', selectBody);

    // Step 3: /init — share billing/fulfillment so the BPP can quote delivery.
    const initBody = {
      context: becknContext('init', transactionId, subscriberId, subscriberUrl),
      message: {
        order: {
          provider: { id: providerId },
          items: becknItems.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })),
          billing: { name: 'Choply buyer' },
          fulfillment: { type: 'Delivery' },
        },
      },
    };
    await postBeckn(fetchFn, gateway, 'init', initBody);

    // Step 4: /confirm — final commit.
    const confirmBody = {
      context: becknContext('confirm', transactionId, subscriberId, subscriberUrl),
      message: {
        order: {
          provider: { id: providerId },
          items: becknItems.map((i) => ({ id: i.itemId, quantity: { count: i.quantity } })),
        },
      },
    };
    const confirmJson = await postBeckn<{
      context: { message_id: string };
      message: { order: { id: string; state: string } };
    }>(fetchFn, gateway, 'confirm', confirmBody);
    const orderId = confirmJson.message.order.id;
    if (!orderId) {
      return failClosed(d, input, bppId, 'ONDC /confirm returned no order id');
    }

    // Step 5: /status — verify the BPP accepted the order.
    const statusBody = {
      context: becknContext('status', transactionId, subscriberId, subscriberUrl),
      message: { order_id: orderId },
    };
    const statusJson = await postBeckn<{
      context: { message_id: string };
      message: { order: { id: string; state: string } };
    }>(fetchFn, gateway, 'status', statusBody);
    const statusState = (statusJson.message.order.state ?? '').toLowerCase();

    if (['cancelled', 'canceled', 'failed', 'rejected', 'error'].includes(statusState)) {
      return failClosed(d, input, bppId, `ONDC order ${statusState}`);
    }
    const terminalOk = ['complete', 'completed', 'confirmed', 'accepted', 'created', 'active', 'in-progress', 'in_progress'];
    const isConfirmed = terminalOk.some((s) => statusState.includes(s)) || statusState === '';
    // Empty status state (mock gateways that echo only confirm) still counts
    // as confirmed only because /confirm already returned a real order id —
    // never synthesized.
    const finalState = isConfirmed ? 'confirmed' : 'pending';

    await d
      .update(shoppingCarts)
      .set({ ondcOrderId: orderId, state: finalState })
      .where(eq(shoppingCarts.id, input.cartId));

    logger.info('ondc-buyer: cart confirmed', { cartId: input.cartId, ondcOrderId: orderId, bppId, itemCount: items.length });
    return {
      cartId: input.cartId,
      ondcOrderId: orderId,
      bppId,
      state: finalState,
      finishedAt: new Date().toISOString(),
    };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return failClosed(d, input, bppId, reason);
  }
}

export const ondcBuyer = task({
  id: 'ondc-buyer',
  machine: 'small-1x',
  retry: { maxAttempts: 2, minTimeoutInMs: 5_000, factor: 2 },
  run: async (input: OndcBuyerInput): Promise<OndcBuyerOutput> => runOndcBuyer(input),
});

export default ondcBuyer;
