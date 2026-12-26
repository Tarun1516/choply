// Share-link tokens. Only the SHA-256 hash is stored, so a database leak cannot
// hand out working links. To let the people allowed to see a link copy it again
// later, the token is derived from a server secret and the row id instead of
// being random: the API can rebuild it, the database alone cannot.
//
// Without MEDIA_SIGNING_SECRET the token is random and, like links made before
// this, can only be copied at the moment it is created.
import type { Env } from '../env';

export type InviteScope = 'channel' | 'community' | 'recipe';

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function derive(secret: string, scope: InviteScope, id: string, size: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`share-link:v1:${scope}:${id}`));
  return base64url(new Uint8Array(mac).slice(0, size));
}

export async function mintInviteToken(env: Env | undefined, scope: InviteScope, id: string, size = 32): Promise<string> {
  const secret = env?.MEDIA_SIGNING_SECRET?.trim();
  return secret ? derive(secret, scope, id, size) : base64url(crypto.getRandomValues(new Uint8Array(size)));
}

/** The token of an existing link, or null when it cannot be rebuilt (a random
 *  token, or the secret has changed). The stored hash is the proof. */
export async function rebuildInviteToken(
  env: Env | undefined, scope: InviteScope, id: string, storedHash: string | null | undefined, size = 32,
): Promise<string | null> {
  const secret = env?.MEDIA_SIGNING_SECRET?.trim();
  if (!secret || !storedHash) return null;
  const token = await derive(secret, scope, id, size);
  return (await sha256Hex(token)) === storedHash ? token : null;
}
