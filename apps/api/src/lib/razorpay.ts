// Razorpay helpers shared by the creator purchase flow (NF6).
// The billing webhook verifies provider events with X-Razorpay-Signature over
// the RAW body (billing.ts); checkout callbacks verify the canonical
// `order_id|payment_id` HMAC that Razorpay's checkout.js hands back. Both are
// HMAC-SHA256 over KEY_SECRET — this module only covers the checkout shape.
import { verifyHmacSha256Hex } from './cryptoHmac';

export async function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signatureHex: string,
  keySecret: string,
): Promise<boolean> {
  return verifyHmacSha256Hex(keySecret, `${orderId}|${paymentId}`, signatureHex);
}
