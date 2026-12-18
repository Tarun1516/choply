// Creator-subscription split (Phase 5).
//
// The user pays the creator's sticker price; Choply's platform fee and the
// payment-gateway fee come OUT of it. Decided terms (2026-12-15):
//   user pays 200  →  Choply 10% (20) + gateway ~2% (4)  →  creator 176
//
// Kept in shared (not the API) because the checkout screen must show the SAME
// itemization the server will charge: a second implementation on the client
// is how "you pay 200, creator gets 180" bugs happen.

export const DEFAULT_PLATFORM_FEE_BPS = 1_000; // 10%
export const DEFAULT_GATEWAY_FEE_BPS = 200;     // ~2% (Razorpay, estimated)

export interface SplitInput {
  amountMinor: number;
  /** Choply's cut, basis points (1000 = 10%). */
  feeBps?: number;
  /** Estimated payment-gateway fee, basis points (200 = 2%). */
  gatewayBps?: number;
}

export interface Split {
  amountMinor: number;
  platformMinor: number;
  gatewayMinor: number;
  creatorMinor: number;
}

/**
 * Split a payment. Rounding: platform and gateway round HALF UP to the
 * nearest paisa, and the creator gets the remainder, so the parts always sum
 * exactly to what the user paid (no lost or invented paisa).
 */
export function splitCreatorPayment(input: SplitInput): Split {
  const amountMinor = Math.max(0, Math.round(input.amountMinor));
  const feeBps = input.feeBps ?? DEFAULT_PLATFORM_FEE_BPS;
  const gatewayBps = input.gatewayBps ?? DEFAULT_GATEWAY_FEE_BPS;
  const halfUp = (numerator: number): number => Math.floor((numerator + 5_000) / 10_000);
  const platformMinor = halfUp(amountMinor * feeBps);
  const gatewayMinor = halfUp(amountMinor * gatewayBps);
  // Guard against an absurd fee configuration eating more than the payment.
  const creatorMinor = Math.max(0, amountMinor - platformMinor - gatewayMinor);
  return { amountMinor, platformMinor, gatewayMinor, creatorMinor };
}
