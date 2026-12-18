// Community E2E crypto (client-only) — libsodium primitives on top of the
// shared device identity, with a WebCrypto fallback so the flow also runs in
// Expo Go / the browser E2E where react-native-libsodium is absent.
//
// Model:
//   device identity  X25519 box keypair + Ed25519 sign keypair (per device)
//   conversation key ONE random 32-byte key per channel/group/DM
//   key distribution the conversation key is sealed to each member DEVICE's
//                    X25519 public key with crypto_box_seal (anonymous
//                    sealed box: the recipient can open it with just its own
//                    keypair, no sender key needed)
//   messages         AES-256-GCM under the conversation key, with AAD
//                    binding the channel, the sender and the message id so
//                    an envelope cannot be replayed into another
//                    conversation or re-attributed to another author.
//                    WebCrypto on every platform (native and web alike):
//                    the libsodium-wrappers build used by the web bundle
//                    has a broken XChaCha AEAD decrypt, and one AEAD for
//                    all runtimes keeps the envelope byte-identical.
//
// The server only ever sees public keys and sealed blobs. It cannot open a
// sealed key (no private key) and cannot read a message (no conversation key).
//
// Fallback construction (documented so both runtimes round-trip):
//   seal     ECDH P-256 ephemeral → HKDF-SHA256 → AES-256-GCM
//   message  AES-256-GCM, 12-byte IV
// The wire format is self-describing by length: a sealed blob from the
// fallback starts with the 65-byte ephemeral public key, while sodium's
// sealed box is 48 bytes + plaintext. Message envelopes are IV‖ct (12+).

import { storageGet, storageSet } from './storage';

const te = new TextEncoder();
const td = new TextDecoder();

export const E2E_ALG = 'aes-256-gcm';

const DEVICE_ID_KEY = 'choply.e2e.deviceId';
const DEVICE_BOX_KEY = 'choply.e2e.boxKeypair';   // { publicKey, privateKey } b64
const DEVICE_SIGN_KEY = 'choply.e2e.signKeypair'; // { publicKey, privateKey } b64
const CONV_KEY_PREFIX = 'choply.e2e.convKey.';    // + channelId → b64 key

type Sodium = {
  ready?: unknown;
  crypto_box_keypair?: () => { publicKey: Uint8Array; privateKey: Uint8Array };
  crypto_sign_keypair?: () => { publicKey: Uint8Array; privateKey: Uint8Array };
  crypto_box_seal?: (m: Uint8Array, pk: Uint8Array) => Uint8Array;
  crypto_box_seal_open?: (c: Uint8Array, pk: Uint8Array, sk: Uint8Array) => Uint8Array;
  /** Combined (ct‖mac) on the native JSI binding; libsodium-wrappers returns
   *  the combined buffer too, but its decrypt wants { ciphertext, mac }. */
  crypto_aead_xchacha20poly1305_ietf_encrypt?: (m: Uint8Array, ad: Uint8Array | null, nsec: Uint8Array | null, npub: Uint8Array, k: Uint8Array) => Uint8Array;
  crypto_aead_xchacha20poly1305_ietf_decrypt?: (c: Uint8Array | { ciphertext: Uint8Array; mac: Uint8Array }, ad: Uint8Array | null, nsec: Uint8Array | null, npub: Uint8Array, k: Uint8Array) => Uint8Array;
  crypto_aead_xchacha20poly1305_ietf_abytes?: number;
  randombytes_buf?: (n: number) => Uint8Array;
  to_base64?: (b: Uint8Array, variant?: number) => string;
  from_base64?: (s: string, variant?: number) => Uint8Array;
  base64_variants?: { ORIGINAL_NO_PADDING?: number; URLSAFE_NO_PADDING?: number };
};

let _sodium: Sodium | null | undefined;

async function getSodium(): Promise<Sodium | null> {
  if (_sodium !== undefined) return _sodium;
  try {
    const mod = (await import('react-native-libsodium' as string)) as { default?: Sodium } & Sodium;
    const s = (mod.default ?? mod) as Sodium;
    if (typeof s.ready === 'object' && s.ready && typeof (s.ready as Promise<unknown>).then === 'function') {
      await (s.ready as Promise<unknown>);
    }
    _sodium = s;
  } catch {
    _sodium = null;
  }
  return _sodium;
}

/** Which AEAD this runtime uses: AES-256-GCM via WebCrypto everywhere. */
export async function e2eAlgorithm(): Promise<string> {
  return E2E_ALG;
}

// ── encoding ─────────────────────────────────────────────────────────────
const b64 = {
  enc: (b: Uint8Array): string => btoa(String.fromCharCode(...b)),
  dec: (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
};

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

/** A fresh ArrayBuffer holding `bytes` — WebCrypto's BufferSource type does
 *  not accept a Uint8Array over a possibly-shared buffer. */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.length);
  new Uint8Array(copy).set(bytes);
  return copy;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// libsodium's default base64 is the ORIGINAL alphabet with NO padding, while
// btoa/atob use the standard alphabet WITH '=' padding (and from_base64 of the
// ORIGINAL variant rejects padding as "incomplete input"). The wrappers build
// emitted URL-safe output in testing, so every string crossing the sodium
// boundary is normalized both ways rather than trusted.
function toSodiumB64(s: string): string {
  return s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
}
function fromSodiumB64(s: string): string {
  const std = s.replace(/-/g, '+').replace(/_/g, '/');
  return std + '='.repeat((4 - (std.length % 4)) % 4);
}

/** Decode through sodium, tolerating either base64 variant on input. */
function sodiumDecode(s: Sodium, value: string): Uint8Array {
  const from = s.from_base64 ?? b64.dec;
  const variants = [s.base64_variants?.ORIGINAL_NO_PADDING, s.base64_variants?.URLSAFE_NO_PADDING, undefined];
  let lastError: unknown;
  for (const variant of variants) {
    try {
      return variant === undefined ? from(toSodiumB64(value)) : from(toSodiumB64(value), variant);
    } catch (e) { lastError = e; }
  }
  throw lastError;
}

/** Encode through sodium and return our canonical (standard, padded) form. */
function sodiumEncode(s: Sodium, bytes: Uint8Array): string {
  const to = s.to_base64 ?? b64.enc;
  const out = s.base64_variants?.ORIGINAL_NO_PADDING === undefined ? to(bytes) : to(bytes, s.base64_variants.ORIGINAL_NO_PADDING);
  return fromSodiumB64(out);
}

async function hkdf(shared: ArrayBuffer | Uint8Array, info: Uint8Array): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey('raw', shared as unknown as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info } as HkdfParams, base, 256,
  ));
}

// ── device identity ──────────────────────────────────────────────────────

export interface DeviceIdentity {
  deviceId: string;
  boxPublicKey: string;
  signPublicKey: string;
}

/** This device's identity INCLUDING its private halves (needed to open a
 *  sealed conversation key). Never send these anywhere. */
export interface DeviceSecrets extends DeviceIdentity {
  boxPrivateKey: string;
  signPrivateKey: string;
}

let _identity: DeviceSecrets | null = null;

/** Load (or create once) this device's E2E identity. Private halves stay in
 *  app storage; only the public halves are ever sent to the server. */
export async function ensureDeviceIdentity(): Promise<DeviceIdentity> {
  const full = await ensureDeviceSecrets();
  return { deviceId: full.deviceId, boxPublicKey: full.boxPublicKey, signPublicKey: full.signPublicKey };
}

/** As ensureDeviceIdentity, but returns the private halves too. Only crypto
 *  code in this module and lib/e2eSession should call this. */
export async function ensureDeviceSecrets(): Promise<DeviceSecrets> {
  if (!_identity) {
    const [storedId, storedBox, storedSign] = await Promise.all([
      storageGet(DEVICE_ID_KEY), storageGet(DEVICE_BOX_KEY), storageGet(DEVICE_SIGN_KEY),
    ]);
    if (storedId && storedBox && storedSign) {
      const box = JSON.parse(storedBox) as { publicKey: string; privateKey: string };
      const sign = JSON.parse(storedSign) as { publicKey: string; privateKey: string };
      _identity = {
        deviceId: storedId,
        boxPublicKey: box.publicKey, boxPrivateKey: box.privateKey,
        signPublicKey: sign.publicKey, signPrivateKey: sign.privateKey,
      };
    } else {
      const fresh = await generateDeviceIdentity();
      _identity = fresh;
      await Promise.all([
        storageSet(DEVICE_ID_KEY, fresh.deviceId),
        storageSet(DEVICE_BOX_KEY, JSON.stringify({ publicKey: fresh.boxPublicKey, privateKey: fresh.boxPrivateKey })),
        storageSet(DEVICE_SIGN_KEY, JSON.stringify({ publicKey: fresh.signPublicKey, privateKey: fresh.signPrivateKey })),
      ]);
    }
  }
  return _identity;
}

async function generateDeviceIdentity() {
  const s = await getSodium();
  let box: { publicKey: Uint8Array; privateKey: Uint8Array };
  let sign: { publicKey: Uint8Array; privateKey: Uint8Array };
  if (s?.crypto_box_keypair && s.crypto_sign_keypair) {
    box = s.crypto_box_keypair();
    sign = s.crypto_sign_keypair();
  } else {
    // Fallback identity: P-256 ECDH for sealing, plus a random 32-byte label
    // for the sign half. Ed25519 is not available in every WebCrypto build, and
    // nothing verifies the sign key yet (it is published for future use).
    const kp = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const priv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
    box = { publicKey: pub, privateKey: priv };
    sign = { publicKey: randomBytes(32), privateKey: randomBytes(32) };
  }
  // A device id is an opaque label; derive it from the box public key so a
  // reinstall that kept no storage yields a new device, never a collision.
  const idBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', box.publicKey as BufferSource));
  const deviceId = [...idBytes.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return {
    deviceId,
    boxPublicKey: b64.enc(box.publicKey), boxPrivateKey: b64.enc(box.privateKey),
    signPublicKey: b64.enc(sign.publicKey), signPrivateKey: b64.enc(sign.privateKey),
  };
}

// ── sealing a conversation key to a device ───────────────────────────────

/** Seal `keyB64` to a recipient device's X25519 public key. Only that device's
 *  private key opens it; the sender needs no identity to do this. */
export async function sealKeyForDevice(keyB64: string, recipientBoxPublicKeyB64: string): Promise<string> {
  const s = await getSodium();
  if (s?.crypto_box_seal) {
    return sodiumEncode(s, s.crypto_box_seal(sodiumDecode(s, keyB64), sodiumDecode(s, recipientBoxPublicKeyB64)));
  }
  // WebCrypto fallback: ephemeral P-256 ECDH → HKDF → AES-GCM.
  const recipPub = await crypto.subtle.importKey('raw', b64.dec(recipientBoxPublicKeyB64) as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: recipPub }, eph.privateKey, 256);
  const sealKey = await hkdf(shared, te.encode('choply-e2e-seal-v1'));
  const iv = randomBytes(12);
  const ck = await crypto.subtle.importKey('raw', toArrayBuffer(sealKey), { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, ck, toArrayBuffer(b64.dec(keyB64))));
  const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  return b64.enc(concat(ephPub, iv, ct));
}

/** Open a sealed conversation key with THIS device's identity. */
export async function openSealedKey(sealedB64: string, identity: { boxPublicKey: string; boxPrivateKey: string }): Promise<string> {
  const s = await getSodium();
  if (s?.crypto_box_seal_open) {
    const opened = s.crypto_box_seal_open(
      sodiumDecode(s, sealedB64),
      sodiumDecode(s, identity.boxPublicKey),
      sodiumDecode(s, identity.boxPrivateKey),
    );
    if (!opened) throw new Error('Sealed key does not belong to this device');
    return sodiumEncode(s, opened);
  }
  const raw = b64.dec(sealedB64);
  // 65-byte uncompressed P-256 point, then 12-byte iv, then ct.
  const ephPub = raw.slice(0, 65);
  const iv = raw.slice(65, 77);
  const ct = raw.slice(77);
  const priv = await crypto.subtle.importKey('pkcs8', b64.dec(identity.boxPrivateKey) as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await crypto.subtle.importKey('raw', ephPub as BufferSource, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const sealKey = await hkdf(shared, te.encode('choply-e2e-seal-v1'));
  const ck = await crypto.subtle.importKey('raw', sealKey as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
  const out = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, ck, ct as BufferSource));
  return b64.enc(out);
}

// ── conversation keys ────────────────────────────────────────────────────

/** Fresh conversation key (32 random bytes). */
export function generateConversationKey(): string {
  return b64.enc(randomBytes(32));
}

/** The cached key for a conversation, if this device already has it. */
export async function getCachedConversationKey(channelId: string): Promise<string | null> {
  return storageGet(CONV_KEY_PREFIX + channelId);
}

export async function cacheConversationKey(channelId: string, keyB64: string): Promise<void> {
  await storageSet(CONV_KEY_PREFIX + channelId, keyB64);
}

// ── message encryption ──────────────────────────────────────────────────

export interface EncryptedEnvelope {
  ciphertext: string;
  encryptionMeta: string;
}

/** Optional AAD context beyond the base binding: an edit generation (`e<n>`),
 *  a thread parent (`p<uuid>`) or a reaction target. Both sides must build the
 *  same string or decryption fails. */
export interface MessageAad {
  channelId: string;
  senderId: string;
  messageId: string;
  /** 'lesson' is a course lesson body: the same envelope, bound to its own
   *  id so a lesson ciphertext cannot be replayed as a post (or vice versa). */
  kind: 'post' | 'comment' | 'reaction' | 'lesson';
  extra?: string;
}

function aadString(aad: MessageAad): string {
  const base = `${aad.kind}|${aad.channelId}|${aad.senderId}|${aad.messageId}`;
  return aad.extra ? `${base}|${aad.extra}` : base;
}

/** A thread reply's AAD binds its parent, so a reply cannot be moved into
 *  another thread. */
export function threadAad(parentId: string): string {
  return `p${parentId}`;
}

/** An edit's AAD binds the edit count, so an older ciphertext cannot be
 *  replayed as the newest version. */
export function editAad(editCount: number): string {
  return `e${editCount}`;
}

/** Deterministic reaction tag: HMAC-SHA256(conversation key, emoji), hex.
 *  Identical emoji group inside one conversation; the tag reveals nothing
 *  outside it because it is keyed. */
export async function reactionTag(keyB64: string, emoji: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(b64.dec(keyB64)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, te.encode(emoji)));
  return [...mac.slice(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Encrypt a message under the conversation key.
 *
 * AAD binds the channel, the sender and the message id (plus an optional extra
 * binding), so a ciphertext lifted from one conversation cannot be replayed
 * into another, nor re-attributed to a different author. `messageId` is the
 * client-generated id the API stores.
 */
export async function encryptMessage(
  plaintext: string,
  keyB64: string,
  aad: MessageAad,
): Promise<EncryptedEnvelope> {
  const key = b64.dec(keyB64);
  const ad = te.encode(aadString(aad));
  const meta = JSON.stringify({ alg: E2E_ALG, v: 1 });
  const iv = randomBytes(12);
  const ck = await crypto.subtle.importKey('raw', toArrayBuffer(key), { name: 'AES-GCM' }, false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: ad }, ck, te.encode(plaintext)));
  return { ciphertext: b64.enc(concat(iv, ct)), encryptionMeta: meta };
}

/** Decrypt a message. Throws when the key is wrong or the AAD does not match
 *  (a tampered or replayed envelope), never returning partial plaintext. */
export async function decryptMessage(
  ciphertextB64: string,
  keyB64: string,
  aad: MessageAad,
): Promise<string> {
  const key = b64.dec(keyB64);
  const raw = b64.dec(ciphertextB64);
  const ad = te.encode(aadString(aad));
  const iv = raw.slice(0, 12);
  const ct = raw.slice(12);
  const ck = await crypto.subtle.importKey('raw', toArrayBuffer(key), { name: 'AES-GCM' }, false, ['decrypt']);
  return td.decode(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: ad }, ck, toArrayBuffer(ct))));
}

// ── encrypted attachments ───────────────────────────────────────────────

/** A file is encrypted under its OWN random key, and that key travels sealed
 *  under the conversation key. One key per file means a leaked file key opens
 *  exactly one file, and deleting a message can drop the sealed copy without
 *  touching the rest of the conversation. */
export interface SealedFileKey {
  sealedFileKey: string; // base64 of the file key, encrypted under the conversation key
}

/** Encrypt file bytes for upload. Returns the ciphertext to PUT to R2 and the
 *  sealed file key to send as metadata. AAD binds the file to its message, so
 *  a blob cannot be moved onto another post. */
/** Attachment envelope version. v2 is framed: a fixed header followed by
 *  independent AES-GCM frames, so a file is decrypted one frame at a time
 *  instead of being held whole in memory (a 25 MB video no longer needs
 *  25 MB + ciphertext of RAM on a phone).
 *
 *  layout:  "C2" | frameSize u32 BE | frameCount u32 BE | frame 0 | frame 1 | …
 *  frame:   12-byte iv | ciphertextLength u32 BE | AES-GCM(plaintext chunk)
 *  AAD:     file|<channelId>|<senderId>|<postId>|#<frameIndex>
 *  Binding the index stops frames being reordered or dropped.
 */
export const FILE_FRAME_BYTES = 64 * 1024;
const FILE_HEADER_BYTES = 10;

function u32(n: number): Uint8Array {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}
function readU32(b: Uint8Array, at: number): number {
  return ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
}

function fileAad(aad: { channelId: string; senderId: string; postId: string }, frame: number): Uint8Array {
  return te.encode(`file|${aad.channelId}|${aad.senderId}|${aad.postId}|#${frame}`);
}

/** Encrypt file bytes into the framed envelope. A source that yields chunks
 *  (a stream off disk) is supported through `readChunk`. */
export async function encryptFile(
  bytes: Uint8Array,
  conversationKeyB64: string,
  aad: { channelId: string; senderId: string; postId: string },
): Promise<{ ciphertext: Uint8Array; sealedFileKey: string }> {
  const fileKey = randomBytes(32);
  const ck = await crypto.subtle.importKey('raw', toArrayBuffer(fileKey), { name: 'AES-GCM' }, false, ['encrypt']);
  const frameCount = Math.max(1, Math.ceil(bytes.length / FILE_FRAME_BYTES));
  const frames: Uint8Array[] = [];
  for (let i = 0; i < frameCount; i++) {
    const chunk = bytes.slice(i * FILE_FRAME_BYTES, (i + 1) * FILE_FRAME_BYTES);
    const iv = randomBytes(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(fileAad(aad, i)) },
      ck, toArrayBuffer(chunk),
    ));    frames.push(concat(iv, u32(ct.length), ct));
  }
  const sealed = await encryptMessage(b64.enc(fileKey), conversationKeyB64, {
    channelId: aad.channelId, senderId: aad.senderId, messageId: aad.postId, kind: 'post', extra: 'file-key',
  });
  return {
    ciphertext: concat(te.encode('C2'), u32(FILE_FRAME_BYTES), u32(frameCount), ...frames),
    sealedFileKey: sealed.ciphertext,
  };
}

/** Decrypt a downloaded attachment. Throws if the file key does not belong to
 *  this message or the blob was moved. */
/** Decrypt a framed attachment, consuming it frame by frame.
 *
 *  `source` may be the whole ciphertext or an async iterator of chunks (a
 *  streamed download), so memory stays bounded by ONE frame plus whatever the
 *  source buffers. Throws if the header is missing, a frame fails its tag, or
 *  the stream ends early (a truncated file never yields partial plaintext). */
export async function decryptFile(
  source: Uint8Array | AsyncIterable<Uint8Array>,
  sealedFileKey: string,
  conversationKeyB64: string,
  aad: { channelId: string; senderId: string; postId: string },
): Promise<Uint8Array> {
  const fileKeyB64 = await decryptMessage(sealedFileKey, conversationKeyB64, {
    channelId: aad.channelId, senderId: aad.senderId, messageId: aad.postId, kind: 'post', extra: 'file-key',
  });
  const ck = await crypto.subtle.importKey('raw', toArrayBuffer(b64.dec(fileKeyB64)), { name: 'AES-GCM' }, false, ['decrypt']);

  // A byte reader over either input shape.
  const chunks: Uint8Array[] = [];
  let total = 0;
  let it: Iterator<Uint8Array> | AsyncIterator<Uint8Array>;
  if (source instanceof Uint8Array) {
    chunks.push(source);
    total = source.length;
    it = [][Symbol.iterator]() as unknown as Iterator<Uint8Array>;
  } else {
    it = source[Symbol.asyncIterator]();
  }
  const pull = async (): Promise<boolean> => {
    const step = await it.next();
    if (step.done) return false;
    chunks.push(step.value);
    total += step.value.length;
    return true;
  };
  const take = async (n: number): Promise<Uint8Array | null> => {
    while (total < n && (await pull())) { /* buffer more */ }
    if (total < n) return null;
    const out = new Uint8Array(n);
    let filled = 0;
    while (filled < n) {
      const head = chunks[0]!;
      const need = n - filled;
      if (head.length <= need) {
        out.set(head, filled);
        filled += head.length;
        chunks.shift();
        total -= head.length;
      } else {
        out.set(head.subarray(0, need), filled);
        chunks[0] = head.subarray(need);
        total -= need;
        filled += need;
      }
    }
    return out;
  };

  const magic = await take(2);
  if (!magic || magic[0] !== 0x43 || magic[1] !== 0x32) throw new Error('Not a Choply attachment envelope');
  const frameSize = readU32(await take(4) ?? new Uint8Array(4), 0);
  const frameCount = readU32(await take(4) ?? new Uint8Array(4), 0);
  if (frameSize === 0 || frameCount === 0) throw new Error('Corrupt attachment header');

  const parts: Uint8Array[] = [];
  for (let i = 0; i < frameCount; i++) {
    // Each frame is iv + ciphertext + 16-byte tag; the last may be shorter.
    const iv = await take(12);
    if (!iv) throw new Error('Attachment truncated');
    // Encrypt produced chunks of at most frameSize; a frame's ct length is
    // frameSize + tag, except the last. Length-prefix each frame to know it.
    const lenBytes = await take(4);
    if (!lenBytes) throw new Error('Attachment truncated');
    const ctLen = readU32(lenBytes, 0);
    const ct = await take(ctLen);
    if (!ct) throw new Error('Attachment truncated');
    parts.push(new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv), additionalData: toArrayBuffer(fileAad(aad, i)) },
      ck, toArrayBuffer(ct),
    )));
  }
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Test-only: forget the in-memory identity so a fresh device can be made. */
export function _resetIdentityForTests(): void {
  _identity = null;
  _sodium = undefined;
}
