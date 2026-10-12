// FR-4.2: quick-commerce price refresh for cart drafts.
// With GROCERY_DATA_API_KEY configured, item prices are re-quoted per platform
// and the cart subtotal is recomputed; the >10% drift rule (docs/09 §7) marks
// confirmed carts back to draft so checkout re-confirms. Without the key, the
// job recomputes subtotal from stored line prices and refreshes the timestamp
// — honest bookkeeping instead of a silent no-op.
import { task } from '@trigger.dev/sdk/v3';
import { eq } from 'drizzle-orm';
import { shoppingCarts, shoppingCartItems } from '@choply/db';
import { db } from './_db';

interface Quote {
  platform: string;
  title: string;
  priceMinor: number;
  available: boolean;
  deepLink?: string;
}

/** Persisted on shopping_cart_items.quotes (0023). */
interface StoredQuote {
  platform: string;
  title: string;
  /** Rupees, matching the API contract in types/api.ts. */
  priceInr: number;
  available: boolean;
  deepLink?: string;
}

async function fetchQuotes(items: Array<{ id: string; name: string }>): Promise<Map<string, Quote> | null> {
  const key = process.env.GROCERY_DATA_API_KEY;
  if (!key || items.length === 0) return null;
  try {
    const res = await fetch('https://api.choply-grocery-data.internal/v1/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ items: items.map((i) => i.name) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const quotes = (await res.json()) as { quotes?: Record<string, Quote> };
    if (!quotes.quotes) return null;
    const byId = new Map<string, Quote>();
    for (const [name, q] of Object.entries(quotes.quotes)) {
      const match = items.find((i) => i.name.toLowerCase() === name.toLowerCase());
      if (match) byId.set(match.id, q);
    }
    return byId;
  } catch {
    return null;
  }
}

export const groceryPriceRefresh = task({
  id: 'grocery-price-refresh',
  machine: 'small-1x',
  run: async (payload: { cartDraftId: string }) => {
    const d = db();
    const [cart] = await d.select().from(shoppingCarts).where(eq(shoppingCarts.id, payload.cartDraftId));
    if (!cart || cart.state === 'ordered' || cart.state === 'cancelled') return { skipped: true };

    const items = await d
      .select({ id: shoppingCartItems.id, name: shoppingCartItems.name, priceMinor: shoppingCartItems.unitPriceMinor })
      .from(shoppingCartItems)
      .where(eq(shoppingCartItems.cartId, payload.cartDraftId));

    // Re-quote where a data provider is configured; unavailable items flip to
    // available=false so checkout can substitute or drop them with notice
    // (F4 edge case).
    const quotes = await fetchQuotes(items);
    let updated = 0;
    for (const item of items) {
      const q = quotes?.get(item.id);
      if (!q) continue;
      // FR-4.2: persist the per-platform quote so POST /shopping/cart-drafts
      // can return real `productMatches` instead of a hardcoded []. The best
      // (cheapest available) quote still drives the line price, which is what
      // checkout actually charges.
      const stored: StoredQuote = {
        platform: q.platform,
        title: q.title,
        priceInr: q.priceMinor / 100,
        available: q.available,
        ...(q.deepLink ? { deepLink: q.deepLink } : {}),
      };
      await d
        .update(shoppingCartItems)
        .set({ unitPriceMinor: q.priceMinor, available: q.available, quotes: [stored] })
        .where(eq(shoppingCartItems.id, item.id));
      updated++;
    }

    // Recompute subtotal + drift detection (>10% vs confirmed total → re-confirm).
    const fresh = quotes
      ? await d
          .select({ unitPriceMinor: shoppingCartItems.unitPriceMinor })
          .from(shoppingCartItems)
          .where(eq(shoppingCartItems.cartId, payload.cartDraftId))
      : items.map((i) => ({ unitPriceMinor: i.priceMinor }));
    const newSubtotal = fresh.reduce((a, i) => a + (i.unitPriceMinor ?? 0), 0);
    const drifted =
      (cart.state === 'confirmed' || cart.state === 'draft') &&
      cart.subtotalMinor != null &&
      Number(cart.subtotalMinor) > 0 &&
      Math.abs(newSubtotal - Number(cart.subtotalMinor)) / Number(cart.subtotalMinor) > 0.1;

    await d
      .update(shoppingCarts)
      .set({
        subtotalMinor: newSubtotal,
        priceCheckedAt: new Date(),
        // Drift rule: force re-confirmation before any checkout proceeds.
        ...(drifted && cart.state === 'confirmed' ? { state: 'draft' } : {}),
      })
      .where(eq(shoppingCarts.id, payload.cartDraftId));

    return { refreshed: updated, subtotalMinor: newSubtotal, drifted };
  },
});
