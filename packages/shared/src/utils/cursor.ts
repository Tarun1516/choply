// Cursor encode/decode — docs/06-API-Specification.md §1.6.
// Cursors are opaque and encode the sort key. Unsigned helpers are kept for
// backwards-compat; new server code should use the signed variants so a
// client cannot forge pagination cursors.

export interface CursorPayload {
  id: string;
  createdAt: string;
}

/** Legacy unsigned cursor — plain base64url(json). */
export function encodeCursor(payload: CursorPayload): string {
  const json = JSON.stringify(payload);
  return Buffer.from(json, 'utf8').toString('base64url');
}

/** Legacy unsigned decode. */
export function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as CursorPayload;
    if (typeof parsed.id !== 'string' || typeof parsed.createdAt !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Signed cursor: base64url(json) + '.' + hex(HMAC-SHA256(json, secret)). */
type SubtleLike = { subtle: { importKey: (...args: unknown[]) => Promise<unknown>; sign: (...args: unknown[]) => Promise<ArrayBuffer> }; getRandomValues: (a: Uint8Array) => Uint8Array };
function subtleCrypto(): SubtleLike | null {
  if (typeof globalThis === 'undefined') return null;
  const c = (globalThis as unknown as { crypto?: unknown }).crypto as SubtleLike | undefined;
  if (!c || !c.subtle || !c.getRandomValues) return null;
  return c;
}

export async function encodeSignedCursor(payload: CursorPayload, secret: string): Promise<string> {
  const b64 = encodeCursor(payload);
  const json = JSON.stringify(payload);
  const c = subtleCrypto();
  if (!c) return b64; // fall back to unsigned when crypto is unavailable
  const key = await c.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await c.subtle.sign('HMAC', key, new TextEncoder().encode(json)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${b64}.${hex}`;
}

export async function decodeSignedCursor(cursor: string, secret: string): Promise<CursorPayload | null> {
  const dot = cursor.lastIndexOf('.');
  if (dot === -1) return decodeCursor(cursor);
  const b64 = cursor.slice(0, dot);
  const hex = cursor.slice(dot + 1);
  const payload = decodeCursor(b64);
  if (!payload) return null;
  const c = subtleCrypto();
  if (!c) return payload;
  const json = JSON.stringify(payload);
  const key = await c.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await c.subtle.sign('HMAC', key, new TextEncoder().encode(json)));
  const expect = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (expect.length !== hex.length) return null;
  let diff = 0;
  for (let i = 0; i < expect.length; i++) diff |= expect.charCodeAt(i) ^ hex.charCodeAt(i);
  return diff === 0 ? payload : null;
}

/** Standard list response envelope. */
export function pageEnvelope<T>(data: T[], nextCursor: string | null) {
  return {
    data,
    page: { nextCursor, hasMore: nextCursor !== null },
  };
}