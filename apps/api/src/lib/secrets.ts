// Linked-account credential vault (docs/10 §5.2, FR-4.2).
// Grocery OAuth tokens are AES-256-GCM encrypted with LINKED_ACCOUNT_KEK
// before touching Postgres — the column is ciphertext-only by construction.
// Fail-closed: when the KEK is unset, linking is refused (PROVIDER_ERROR)
// rather than storing plaintext.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGO = 'aes-256-gcm';
const PREFIX = 'v1';

function kek(): Buffer {
  const hex = process.env.LINKED_ACCOUNT_KEK ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('LINKED_ACCOUNT_KEK must be 64 hex chars (32 bytes) — refusing plaintext credential storage');
  }
  return Buffer.from(hex, 'hex');
}

/** Encrypt a provider token → `v1:<iv-b64>:<tag-b64>:<ct-b64>`. */
export function encryptLinkedSecret(plaintext: string): string {
  const key = kek();
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [PREFIX, iv.toString('base64'), tag.toString('base64'), ct.toString('base64')].join(':');
}

/** Decrypt a vault envelope back to the provider token. */
export function decryptLinkedSecret(envelope: string): string {
  const key = kek();
  const [prefix, ivB64, tagB64, ctB64] = envelope.split(':');
  if (prefix !== PREFIX || !ivB64 || !tagB64 || !ctB64) throw new Error('Unknown credential envelope version');
  const decipher = createDecipheriv(ALGO, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
}
