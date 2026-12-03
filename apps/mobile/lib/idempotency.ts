// Idempotency-Key helper (API §1.5). The server's `idempotency()` middleware
// rejects every non-UUID key with a 400, so client keys must always be
// UUID-v4 shaped. Hermes has no global `crypto.randomUUID`; this is a
// client-generated dedupe token, not a security primitive.
export function newIdempotencyKey(): string {
  const hex = (n: number): string =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16); // 8|9|a|b
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${variant}${hex(3)}-${hex(12)}`;
}
