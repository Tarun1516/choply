// Short-lived media playback tokens (FR-1.6 audio playback, docs/06 §5.4
// "R2 signed URLs expire in 15 min"). Stateless HMAC-SHA256 over
// `voice-note:${id}:${exp}` with MEDIA_SIGNING_SECRET — the audio object key
// never travels to the client, and a leaked URL self-destructs at `exp`.
import type { Env } from '../env';

const TOKEN_TTL_MS = 15 * 60_000;

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

/** Mint `${exp}.${hmac}` valid 15 minutes from now. */
export async function signVoiceToken(env: Env, noteId: string): Promise<{ token: string; expiresAt: string } | null> {
  const secret = env.MEDIA_SIGNING_SECRET?.trim();
  if (!secret) return null;
  const exp = Date.now() + TOKEN_TTL_MS;
  const sig = await hmac(secret, `voice-note:${noteId}:${exp}`);
  return { token: `${exp}.${sig}`, expiresAt: new Date(exp).toISOString() };
}

/** Verify a playback token for `noteId`. Expired or tampered → false. */
export async function verifyVoiceToken(env: Env, noteId: string, token: string): Promise<boolean> {
  const secret = env.MEDIA_SIGNING_SECRET?.trim();
  if (!secret) return false;
  const [expStr, sig] = token.split('.');
  const exp = Number(expStr);
  if (!expStr || !sig || !Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = await hmac(secret, `voice-note:${noteId}:${exp}`);
  return constantTimeEquals(expected, sig);
}
