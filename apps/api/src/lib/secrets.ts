// Linked-account credential vault (docs/10 §5.2, FR-4.2).
// Grocery OAuth tokens are AES-256-GCM encrypted with LINKED_ACCOUNT_KEK
// before touching Postgres — the column is ciphertext-only by construction.
// Fail-closed: when the KEK is unset, linking is refused (PROVIDER_ERROR)
// rather than storing plaintext.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const PREFIX = 'v1';

function kek(override?: string): Buffer {
  // Runtime bindings (c.env) take precedence; process.env exists only for
  // Node-local tests and tooling. Workers do not populate process.env with
  // secrets, so callers MUST pass the runtime value.
  const hex = override ?? process.env.LINKED_ACCOUNT_KEK ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('LINKED_ACCOUNT_KEK must be 64 hex chars (32 bytes) — refusing plaintext credential storage');
  }
  return Buffer.from(hex, 'hex');
}

/** Encrypt a provider token → `v1:<iv-b64>:<tag-b64>:<ct-b64>`. */
export function encryptLinkedSecret(plaintext: string, keyHex?: string): string {
  const key = kek(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv, { authTagLength: 16 });
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Decrypt a vault envelope back to the provider token. */
export function decryptLinkedSecret(envelope: string, keyHex?: string): string {
  const key = kek(keyHex);
  const [prefix, ivB64, tagB64, ctB64] = envelope.split(':');
  if (prefix !== PREFIX || !ivB64 || !tagB64 || !ctB64) throw new Error('Unknown credential envelope version');
  const tag = Buffer.from(tagB64, 'base64');
  if (tag.length !== 16) throw new Error('Invalid credential envelope auth tag');
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, 'base64'), { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
