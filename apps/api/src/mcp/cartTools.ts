// MCP cart tools — proxies + descriptions.
import { cartDraftSchema, cartPriceCompareSchema, cartCheckoutHandoffSchema } from '@choply/ai';

export { cartDraftSchema, cartPriceCompareSchema, cartCheckoutHandoffSchema };
export const CART_TOOL_DOCS = {
  'cart.draft': 'Build a draft cart for the given recipes or items, pantry-aware. The host persists and triggers a price refresh.',
  'cart.price_compare': 'Trigger a price refresh + comparison for an existing cart draft.',
  'cart.checkout_handoff': 'Hand off the cart to a grocery platform (deep link or ONDC). REQUIRES user confirmation; never auto-runs.',
} as const;
