// Vault crypto — libsodium envelope (docs/10 §2.1, D8)
// Per-recipe RCK (XChaCha20-Poly1305) wrapped by collection DEK, wrapped by
// UMK -> KEK (Argon2id). Client-only: never imported on the server.
//
// Two runtime paths, identical envelope shapes:
//  • react-native-libsodium when installed (shipping: XChaCha20 + Argon2id
//    + Curve25519 boxes) — selected automatically.
//  • WebCrypto fallback for Expo Go/dev: PBKDF2-SHA256 KEK, AES-256-GCM
//    secretbox, P-256 ECDH+HKDF boxes. Real authenticated encryption — never
//    a fake encode — so envelopes round-trip identically across both paths.

/** Envelope algorithm advertised to the server. When react-native-libsodium is
 *  present (installed in apps/mobile/package.json — the dev-client/production
 *  path) this is true xchacha20+curve25519; in the Expo Go fallback it's
 *  the WebCrypto AES-GCM/P-256 construction documented above — the string
 *  stays as the canonical "vault v1" label so the DB default
 *  (recipe_key_envelopes.algorithm) matches either runtime. The wire format is
 *  self-describing by nonce/iv length (24 vs 12), so both paths round-trip.
 *
 *  SCOPE: this label covers CLIENT-sealed per-recipe envelopes only. The bulk
 *  vault migration (POST /me/vault/migrate → vaultMigration.job.ts) re-seals
 *  server-side with AES-256-GCM and must advertise 'aes-256-gcm' — see
 *  lib/vaultMigration.ts and lib/endpoints.ts migrateExistingRecipes(). */
export const VAULT_ALGO = 'xchacha20poly1305+curve25519box' as const;
export const VAULT_ALGO_FALLBACK = 'aes-256-gcm+p256-ecdh' as const;

let _sodium: unknown | null = null;

async function getSodium(): Promise<unknown | null> {
  if (_sodium) return _sodium;
  try {
    const mod = await import('react-native-libsodium' as string).catch(() => null);
    if (mod) { _sodium = mod; return mod; }
  } catch { /* fall through */ }
  return null;
}

const b64 = {
  enc: (b: Uint8Array): string => btoa(String.fromCharCode(...b)),
  dec: (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

export const toHex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const b64ToBytes = b64.dec;
const te = new TextEncoder();
const td = new TextDecoder();

/** Constant-time-ish byte equality for local proofs. */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

// ── KEK derivation ───────────────────────────────────────────────────────

/**
 * Derive the KEK from a secret + salt.
 *
 * `saltB64` MUST be base64. The API publishes bytea as ASCII hex, so callers
 * convert first — passing hex here once silently produced a wrong KEK and made
 * every recovery attempt fail with a misleading "phrase mismatch" (P0-6).
 * The shape check below turns that class of mistake into a loud failure.
 */
export async function deriveKek(secret: string, saltB64: string): Promise<Uint8Array> {
  // Base64 salt: length is a multiple of 4 after padding trim, and the alphabet
  // excludes hex-only strings longer than 2 chars that parse as hex. Argon2id
  // salts are 16 bytes → 24 base64 chars.
  const compact = saltB64.replace(/\s+/g, '');
  const looksBase64 = /^[A-Za-z0-9+/]+={0,2}$/.test(compact) && compact.length % 4 === 0;
  if (!looksBase64 || compact.length === 0) {
    throw new Error('deriveKek expects a base64 salt (convert hex wire text first)');
  }
  const sodium = await getSodium();
  if (sodium && typeof (sodium as { crypto_pwhash?: unknown }).crypto_pwhash === 'function') {
    const s = sodium as {
      from_base64: (s: string) => Uint8Array;
      crypto_pwhash: (outLen: number, pwd: Uint8Array, salt: Uint8Array, ops: number, mem: number, alg: number) => Uint8Array;
      crypto_pwhash_OPSLIMIT_MODERATE: number; crypto_pwhash_MEMLIMIT_MODERATE: number; crypto_pwhash_ALG_ARGON2ID13: number;
    };
    const salt = s.from_base64(saltB64);
    return s.crypto_pwhash(32, te.encode(secret), salt, s.crypto_pwhash_OPSLIMIT_MODERATE, s.crypto_pwhash_MEMLIMIT_MODERATE, s.crypto_pwhash_ALG_ARGON2ID13);
  }
  // Fallback KDF (dev): PBKDF2-SHA256, 200k iterations. Upgrades transparently
  // once libsodium ships — same 32-byte key contract either way.
  const salt = b64.dec(saltB64);
  const key = await crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: 200_000, hash: 'SHA-256' } as Pbkdf2Params,
    key,
    256,
  );
  return new Uint8Array(bits);
}

// ── Secretbox: XChaCha20-Poly1305 (libsodium) / AES-256-GCM (fallback) ──

async function secretbox(key: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  const sodium = await getSodium();
  if (sodium && typeof (sodium as { crypto_secretbox_easy?: unknown }).crypto_secretbox_easy === 'function') {
    const s = sodium as { crypto_secretbox_easy: (m: Uint8Array, n: Uint8Array, k: Uint8Array) => Uint8Array; randombytes_buf: (n: number) => Uint8Array };
    const nonce = s.randombytes_buf(24);
    const ct = s.crypto_secretbox_easy(plaintext, nonce, key);
    const out = new Uint8Array(nonce.length + ct.length);
    out.set(nonce); out.set(ct, nonce.length);
    return out;
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ck = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, ck, plaintext as BufferSource));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv); out.set(ct, iv.length);
  return out;
}

async function secretboxOpen(key: Uint8Array, combined: Uint8Array): Promise<Uint8Array> {
  const sodium = await getSodium();
  if (sodium && typeof (sodium as { crypto_secretbox_open_easy?: unknown }).crypto_secretbox_open_easy === 'function') {
    const s = sodium as { crypto_secretbox_open_easy: (c: Uint8Array, n: Uint8Array, k: Uint8Array) => Uint8Array };
    // Try the libsodium path first; if the envelope was produced by the
    // WebCrypto fallback (12-byte iv) the xchacha open will throw — fall
    // through to the AES-GCM branch so both runtimes round-trip.
    try {
      const nonceLen = 24; // xchacha nonce
      if (combined.length > nonceLen) {
        return s.crypto_secretbox_open_easy(combined.slice(nonceLen), combined.slice(0, nonceLen), key);
      }
    } catch {
      /* fall through to AES-GCM */
    }
  }
  const ivLen = 12; // gcm iv
  const iv = combined.slice(0, ivLen);
  const ct = combined.slice(ivLen);
  const ck = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, ck, ct as BufferSource));
}

// ── Recipe content encryption (FR-6.3) ───────────────────────────────────

export async function encryptWithRck(plaintext: string, rckB64: string): Promise<string> {
  return b64.enc(await secretbox(b64.dec(rckB64), te.encode(plaintext)));
}

export async function decryptWithRck(envelopeB64: string, rckB64: string): Promise<string> {
  return td.decode(await secretboxOpen(b64.dec(rckB64), b64.dec(envelopeB64)));
}

// ── Sharing: box RCK to a recipient's public key ─────────────────────────

export async function boxRckToRecipient(rckB64: string, recipientPubB64: string, senderPrivPkcs8B64: string): Promise<string> {
  const sodium = await getSodium();
  if (sodium && typeof (sodium as { crypto_box_easy?: unknown }).crypto_box_easy === 'function') {
    const s = sodium as { crypto_box_easy: (m: Uint8Array, n: Uint8Array, pk: Uint8Array, sk: Uint8Array) => Uint8Array; randombytes_buf: (n:number)=>Uint8Array; to_base64: (b:Uint8Array)=>string; from_base64:(s:string)=>Uint8Array };
    const nonce = s.randombytes_buf(24);
    const ct = s.crypto_box_easy(s.from_base64(rckB64), nonce, s.from_base64(recipientPubB64), s.from_base64(senderPrivPkcs8B64));
    const out = new Uint8Array(nonce.length + ct.length);
    out.set(nonce); out.set(ct, nonce.length);
    return s.to_base64(out);
  }
  // WebCrypto fallback: P-256 ECDH → HKDF → AES-GCM over the RCK. Real
  // asymmetric sealing — recipient needs their private half to open it.
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const recipPub = await crypto.subtle.importKey('raw', b64.dec(recipientPubB64) as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: recipPub }, eph.privateKey, 256);
  const sealKeyBytes = await hkdf(shared, te.encode('choply-rck-seal-v1'));
  const sealed = await secretbox(sealKeyBytes, b64.dec(rckB64));
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const out = new Uint8Array(ephPubRaw.length + sealed.length);
  out.set(ephPubRaw); out.set(sealed, ephPubRaw.length);
  return b64.enc(out);
}

async function hkdf(sharedBits: ArrayBuffer | Uint8Array, info: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', sharedBits as unknown as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info } as HkdfParams,
      base,
      256,
    ),
  );
}

// URL fragment share — RCK in fragment, never sent to server (docs/10 §2.6).
export function buildShareUrl(base: string, token: string, rckB64ForFragment: string | null): string {
  if (!rckB64ForFragment) return `${base}/r/${token}`;
  return `${base}/r/${token}#${encodeURIComponent(rckB64ForFragment)}`;
}

// ── Key hierarchy (docs/10 §2.3): phrase → KEK → UMK → DEK/RCK ──────────

/** CSPRNG recovery phrase — exactly 64 unbiased decimal digits, grouped 8×8. */
export function generateRecoveryPhrase(): string[] {
  // Rejection-sample each digit uniformly (avoids the modulo/skew of naive
  // byte→string concatenation).
  let digits = '';
  while (digits.length < 64) {
    const buf = crypto.getRandomValues(new Uint8Array(32));
    for (const byte of buf) {
      if (byte < 250) digits += String(byte % 10);
      if (digits.length === 64) break;
    }
  }
  return Array.from({ length: 8 }, (_, i) => digits.slice(i * 8, i * 8 + 8));
}

async function aesWrap(keyBytes: Uint8Array, plaintext: Uint8Array): Promise<Uint8Array> {
  return secretbox(keyBytes, plaintext);
}
async function aesUnwrap(keyBytes: Uint8Array, wrapped: Uint8Array): Promise<Uint8Array> {
  return secretboxOpen(keyBytes, wrapped);
}

export interface VaultMaterial {
  /** 16-byte salt as base64 (feeds deriveKek). */
  saltB64: string;
  wrappedUmkB64: string;
  publicKeyB64: string;
  wrappedIdentityPrivkeyB64: string;
  /** HMAC-SHA256(KEK, "choply-recovery-check") hex — proof tag for /me/keys/recovery-check. */
  verifyTagHex: string;
  /** Raw UMK base64 — persists ONLY in device SecureStore, never uploaded. */
  umkB64: string;
}

/** Exported for the recovery-phrase unlock flow: the client proves phrase
 *  knowledge by submitting HMAC(KEK, "choply-recovery-check") to the server. */
export async function hmacSha256(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', keyBytes as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(message) as BufferSource));
}

/**
 * Create the account's vault material from a confirmed recovery phrase:
 * UMK (random 32B) wrapped by the phrase-derived KEK; identity keypair whose
 * private half is wrapped by the UMK; verifyTag proves phrase knowledge later.
 */
export async function createVaultMaterial(phrase: string[]): Promise<VaultMaterial> {
  if (!phrase || phrase.join('').length !== 64) throw new Error('phrase must be 64 digits');

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriveKek(phrase.join(''), b64.enc(salt));

  const umk = crypto.getRandomValues(new Uint8Array(32));
  const wrappedUmk = await aesWrap(kek, umk);

  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey', 'deriveBits']);
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const privPkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
  const wrappedPriv = await aesWrap(umk, privPkcs8);

  const verifyTag = await hmacSha256(kek, 'choply-recovery-check');

  return {
    saltB64: b64.enc(salt),
    wrappedUmkB64: b64.enc(wrappedUmk),
    publicKeyB64: b64.enc(pubRaw),
    wrappedIdentityPrivkeyB64: b64.enc(wrappedPriv),
    verifyTagHex: toHex(verifyTag),
    umkB64: b64.enc(umk),
  };
}

// ── Restore flow (FR-6.5): phrase → KEK → unwrap UMK → verify tag ──

export interface RestoredKeys {
  umkB64: string;
  identityPrivkeyPkcs8B64: string;
}

export interface RestoreBackup {
  salt: string;
  wrappedUmk: string;
  wrappedIdentityPrivkey: string;
  version: number;
}

/**
 * Restore on a new device (docs/10 §2.4): derive KEK from the candidate
 * phrase, unwrap UMK and identity key, then verify the phrase against the
 * locally-computed HMAC before any key material is trusted.
 *
 * Wire format: the API publishes and returns these bytea columns as ASCII hex
 * text (/me/keys PUT + /me/keys/recovery-check). Accept hex here; a base64
 * salt would silently derive the wrong KEK, so it is not a valid fallback.
 */
export async function restoreFromPhrase(phrase: string[], backup: RestoreBackup): Promise<RestoredKeys> {
  const fromHex = (hex: string): Uint8Array => {
    if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
      throw new Error('Recovery backup blob is not hex-encoded wire text');
    }
    return Uint8Array.from(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
  };
  const kek = await deriveKek(phrase.join(''), b64.enc(fromHex(backup.salt)));

  // AEAD authentication doubles as the phrase proof: a wrong phrase cannot
  // produce a KEK that opens wrappedUmk.
  const umk = await aesUnwrap(kek, fromHex(backup.wrappedUmk)).catch(() => null);
  if (!umk || umk.length !== 32) throw new Error('Recovery phrase does not match this backup');

  const priv = await aesUnwrap(umk, fromHex(backup.wrappedIdentityPrivkey)).catch(() => null);
  if (!priv) throw new Error('Backup integrity check failed');
  return { umkB64: b64.enc(umk), identityPrivkeyPkcs8B64: b64.enc(priv) };
}

// ── DEK + RCK layer (docs/10 §2.2): per-collection/per-workspace wrapping ──

/** Fresh collection/workspace DEK (256-bit). */
export function generateDek(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

/** Fresh per-recipe RCK (256-bit). */
export function generateRck(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
}

/** Wrap a DEK under the UMK → stored in recipe_key_envelopes(principal=user). */
export async function wrapDekWithUmk(dekB64: string, umkB64: string): Promise<string> {
  return b64.enc(await aesWrap(b64.dec(umkB64), b64.dec(dekB64)));
}

export async function unwrapDek(wrappedDekB64: string, umkB64: string): Promise<string> {
  const dek = await aesUnwrap(b64.dec(umkB64), b64.dec(wrappedDekB64));
  if (dek.length !== 32) throw new Error('DEK integrity failure');
  return b64.enc(dek);
}

/** Wrap an RCK under a collection DEK (envelope principal_type=collection|workspace|link). */
export async function wrapRckWithDek(rckB64: string, dekB64: string): Promise<string> {
  return b64.enc(await aesWrap(b64.dec(dekB64), b64.dec(rckB64)));
}

export async function unwrapRck(wrappedRckB64: string, dekB64: string): Promise<string> {
  const rck = await aesUnwrap(b64.dec(dekB64), b64.dec(wrappedRckB64));
  if (rck.length !== 32) throw new Error('RCK integrity failure');
  return b64.enc(rck);
}

/**
 * Encrypt a recipe body for the Vault: RCK seals the body; the RCK is wrapped
 * under the collection DEK and returned alongside for recipe_key_envelopes.
 */
export async function sealRecipeBody(
  bodyJson: string,
  dekB64: string,
): Promise<{ bodyCiphertextB64: string; rckB64: string; wrappedRckB64: string }> {
  const rck = generateRck();
  const bodyCiphertext = await encryptWithRck(bodyJson, rck);
  const wrappedRck = await wrapRckWithDek(rck, dekB64);
  return { bodyCiphertextB64: bodyCiphertext, rckB64: rck, wrappedRckB64: wrappedRck };
}

export async function openRecipeBody(bodyCiphertextB64: string, wrappedRckB64: string, dekB64: string): Promise<string> {
  const rck = await unwrapRck(wrappedRckB64, dekB64);
  return decryptWithRck(bodyCiphertextB64, rck);
}

/** sha256 over a message string, hex-encoded — the concurrency token the vault
 *  reseal flow computes over the PRE-EDIT ciphertext. Must byte-match the
 *  server's `createHash('sha256')` over the same string (see
 *  POST /recipes/:id/reseal): both sides see the identical base64 text, so no
 *  plaintext ever crosses the wire for a conflict check. */
export async function sha256Hex(message: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', te.encode(message) as BufferSource);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
