// LiveKit access-token minting (docs/09 §106, docs/06 §2.4). LiveKit accepts
// standard JWTs signed HS256 with the project's API key/secret — WebCrypto is
// enough, so the Worker needs no SDK dependency.
//
//   header  { alg: HS256, typ: JWT }
//   claims  { iss: apiKey, sub: identity, jti: room, nbf, exp, iat,
//             video: { room, roomJoin, canPublish, canSubscribe, canPublishData } }
//
// Tokens are single-purpose and short-lived (15 min) per docs/10 §6.6.

export interface LiveKitEnv {
  LIVEKIT_URL?: string;
  LIVEKIT_API_KEY?: string;
  LIVEKIT_API_SECRET?: string;
}

export class LiveKitNotConfiguredError extends Error {
  constructor() {
    super('LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set');
    this.name = 'LiveKitNotConfiguredError';
  }
}

function b64url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function hmacSha256(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

/** Mint a join token for `identity` on one room. TTL defaults to 15 minutes. */
export async function mintLiveKitToken(
  env: LiveKitEnv,
  opts: { identity: string; room: string; ttlSeconds?: number; canPublishDataOnly?: boolean },
): Promise<{ token: string; url: string; expiresIn: number }> {
  if (!env.LIVEKIT_URL || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET) {
    throw new LiveKitNotConfiguredError();
  }
  const ttl = opts.ttlSeconds ?? 15 * 60;
  const now = Math.floor(Date.now() / 1000);

  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = {
    iss: env.LIVEKIT_API_KEY,
    sub: opts.identity,
    jti: opts.room,
    iat: now,
    nbf: now - 5,
    exp: now + ttl,
    video: {
      room: opts.room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    },
    name: opts.identity,
  };
  const payload = b64url(JSON.stringify(claims));
  const sig = await hmacSha256(env.LIVEKIT_API_SECRET, `${header}.${payload}`);

  return {
    token: `${header}.${payload}.${b64url(sig)}`,
    url: env.LIVEKIT_URL,
    expiresIn: ttl,
  };
}
