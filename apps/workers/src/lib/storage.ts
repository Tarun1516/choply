// R2 media lifecycle: signed upload URLs, media size limits, no video
// retention (FR ToS posture — extraction copies, originals discarded).
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const MEDIA_MAX_BYTES = 25 * 1024 * 1024;

/** Verify an R2 presigned signature (X-Choply-Sig = HMAC-SHA256 of key+expires). */
export function verifySignedUpload(key: string, expiresAt: string, signature: string): boolean {
  const secret = process.env.R2_SECRET_ACCESS_KEY;
  if (!secret) return false;
  const expected = createHmac('sha256', secret).update(`${key}:${expiresAt}`).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 15-min signed media URL (delegated to apps/api which owns R2 bindings). */
export function signedMediaUrl(key: string): string {
  return `${process.env.API_BASE_URL?.replace(/\/$/, '') ?? ''}/media/signed?key=${encodeURIComponent(key)}`;
}

export function mediaChecksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assertMediaSizeOk(bytes: Uint8Array): void {
  if (bytes.byteLength > MEDIA_MAX_BYTES) {
    throw new Error(`media exceeds ${MEDIA_MAX_BYTES} bytes`);
  }
}
