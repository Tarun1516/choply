// HMAC-SHA256 hex verification via WebCrypto (Workers-native, no Node deps).
// Shared by the billing webhook (billing.ts) and the creator checkout callback
// (creator.ts / lib/razorpay.ts) so both verify with the exact same code path.
export async function verifyHmacSha256Hex(
  secret: string,
  payload: string,
  signatureHex: string,
): Promise<boolean> {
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
