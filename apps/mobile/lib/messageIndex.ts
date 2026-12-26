// Local message index for client-side search (Phase 7).
//
// The server cannot answer a search: messages are E2E and it holds only
// ciphertext. So search runs HERE, over what this device has already
// decrypted. Plaintext is never written to disk: each indexed message is
// stored as AES-GCM ciphertext under a per-device index key kept in the
// device keystore (lib/e2e's conversation-key cache is the same store). The
// index is dumb but useful: a per-channel ring of recent messages, searched
// by decrypting in memory.
//
// It is a cache, not a source of truth: losing it only means search is empty
// until the channel is opened again.
import { storageGet, storageSet, storageDelete, storageKeysWithPrefix } from './storage';

export interface IndexedMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt: string;
}

/** Per-channel cap. A ring, oldest dropped first: the index must not grow
 *  without bound on a busy phone. */
export const INDEX_CAP_PER_CHANNEL = 300;

const KEY_PREFIX = 'choply.msgIndex.';
const INDEX_SECRET_KEY = 'choply.msgIndex.secret';

let cachedSecret: Uint8Array | null = null;

/** Text as bytes whose backing store TS knows is an ArrayBuffer (what the
 *  WebCrypto signatures accept). */
function te(s: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;
}
function td(b: Uint8Array): string { return new TextDecoder().decode(b); }

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toArrayBuffer(u: Uint8Array): ArrayBuffer {
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;
}

/** The index key: random per device, kept in the keystore-backed store. */
async function indexSecret(): Promise<Uint8Array> {
  if (cachedSecret) return cachedSecret;
  const stored = await storageGet(INDEX_SECRET_KEY);
  if (stored) {
    cachedSecret = fromB64(stored);
    return cachedSecret;
  }
  const fresh = crypto.getRandomValues(new Uint8Array(32));
  await storageSet(INDEX_SECRET_KEY, toB64(fresh));
  cachedSecret = fresh;
  return fresh;
}

async function seal(plain: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', toArrayBuffer(await indexSecret()), { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, te(plain)));
  const joined = new Uint8Array(iv.length + ct.length);
  joined.set(iv); joined.set(ct, iv.length);
  return toB64(joined);
}

async function open(sealed: string): Promise<string | null> {
  try {
    const raw = fromB64(sealed);
    const key = await crypto.subtle.importKey('raw', toArrayBuffer(await indexSecret()), { name: 'AES-GCM' }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(raw.slice(0, 12)) }, key, toArrayBuffer(raw.slice(12)));
    return td(new Uint8Array(plain));
  } catch {
    return null; // the key changed or the blob is corrupt: treat as absent
  }
}

async function readChannel(channelId: string): Promise<IndexedMessage[]> {
  const blob = await storageGet(KEY_PREFIX + channelId);
  if (!blob) return [];
  const plain = await open(blob);
  if (!plain) return [];
  try {
    const rows = JSON.parse(plain) as IndexedMessage[];
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

async function writeChannel(channelId: string, rows: IndexedMessage[]): Promise<void> {
  await storageSet(KEY_PREFIX + channelId, await seal(JSON.stringify(rows.slice(-INDEX_CAP_PER_CHANNEL))));
}

/** Remember one decrypted message (called by the channel screen after it
 *  decrypts a row). Idempotent by id; a no-op for empty text. */
export async function indexMessage(msg: IndexedMessage): Promise<void> {
  if (!msg.text.trim()) return;
  const rows = await readChannel(msg.channelId);
  if (rows.some((r) => r.id === msg.id)) return;
  rows.push(msg);
  await writeChannel(msg.channelId, rows);
}

/** Forget one message (an edit replaces it; a delete removes it). */
export async function removeIndexed(id: string, channelId: string): Promise<void> {
  const rows = await readChannel(channelId);
  const next = rows.filter((r) => r.id !== id);
  if (next.length !== rows.length) await writeChannel(channelId, next);
}

/** Replace a message's indexed text (an edit). */
export async function reindexMessage(msg: IndexedMessage): Promise<void> {
  const rows = await readChannel(msg.channelId);
  const i = rows.findIndex((r) => r.id === msg.id);
  if (i >= 0) rows[i] = msg; else rows.push(msg);
  await writeChannel(msg.channelId, rows);
}

export interface SearchHit extends IndexedMessage {
  /** Where the match starts in `text`, for highlighting. */
  matchAt: number;
}

/**
 * Search the local index. Case-insensitive substring over decrypted text.
 * With a channelId it searches that channel; without, every indexed channel.
 * Newest first.
 */
export async function searchMessages(query: string, channelId?: string, limit = 50): Promise<SearchHit[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const channelIds = channelId
    ? [channelId]
    : (await storageKeysWithPrefix(KEY_PREFIX)).map((k) => k.slice(KEY_PREFIX.length));
  const hits: SearchHit[] = [];
  for (const cid of channelIds) {
    for (const row of await readChannel(cid)) {
      const at = row.text.toLowerCase().indexOf(needle);
      if (at >= 0) hits.push({ ...row, matchAt: at });
    }
  }
  hits.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return hits.slice(0, limit);
}

/** Everything indexed on this device for the given channels (all of them when
 *  none are named), newest first. The media pages read links out of it. */
export async function listIndexed(channelIds?: string[]): Promise<IndexedMessage[]> {
  const ids = channelIds ?? (await storageKeysWithPrefix(KEY_PREFIX))
    .map((k) => k.slice(KEY_PREFIX.length))
    // The index key lives under the same prefix and is not a channel.
    .filter((k) => k !== 'secret');
  const rows = (await Promise.all(ids.map(readChannel))).flat();
  return rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/** Drop one channel's index (left the channel, or cleared the device). */
export async function clearChannelIndex(channelId: string): Promise<void> {
  await storageDelete(KEY_PREFIX + channelId);
}

/** Test hook: forget the in-memory key so a fresh store is read. */
export function __resetMessageIndexForTests(): void {
  cachedSecret = null;
}
