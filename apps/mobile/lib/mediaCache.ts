// Decrypted-media cache (Phase 2: thumbnail cache).
//
// Attachments arrive as E2E ciphertext and are decrypted on the device. The
// decrypted bytes are a local convenience, so they are cached here instead of
// being re-fetched and re-decrypted on every render:
//   • native: one file per attachment in the app cache dir, with an LRU cap
//   • web:    the Cache API (a blob URL cannot survive a reload)
// The cache holds DECRYPTED content, so it is keyed by attachment id and
// wiped with the app's cache; entries for attachments the server no longer
// returns age out through the cap.
import { Platform } from 'react-native';

const MAX_ENTRIES = 100;
const MAX_AGE_MS = 7 * 24 * 3_600_000;
const WEB_CACHE = 'choply-media-v1';
const FILE_PREFIX = 'choply-media-';

interface Entry { uri: string; at: number }
// In-memory index of what is cached, in insertion order (LRU by touch).
const index = new Map<string, Entry>();

type FS = {
  cacheDirectory?: string;
  readAsStringAsync?: (uri: string) => Promise<string>;
  writeAsStringAsync?: (uri: string, data: string, opts?: { encoding?: string }) => Promise<void>;
  deleteAsync?: (uri: string, opts?: { idempotent?: boolean }) => Promise<void>;
  getInfoAsync?: (uri: string) => Promise<{ exists: boolean; modificationTime?: number }>;
};

async function fs(): Promise<FS | null> {
  return (await import('expo-file-system' as string).catch(() => null)) as FS | null;
}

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

/** Cache key: the attachment plus the mime (an attachment never changes mime,
 *  but a stale entry for a re-uploaded id must not win). */
function keyOf(id: string, mime: string): string {
  return `${id}:${mime}`;
}

async function evictIfNeeded(): Promise<void> {
  const now = Date.now();
  const stale = [...index.entries()].filter(([, e]) => now - e.at > MAX_AGE_MS).map(([k]) => k);
  const over = [...index.keys()].slice(0, Math.max(0, index.size - MAX_ENTRIES));
  for (const k of [...stale, ...over]) {
    const e = index.get(k);
    index.delete(k);
    if (!e) continue;
    if (Platform.OS === 'web') {
      const cache = await (globalThis as { caches?: CacheStorage }).caches?.open(WEB_CACHE).catch(() => null);
      await cache?.delete(e.uri).catch(() => undefined);
    } else {
      const f = await fs();
      await f?.deleteAsync?.(e.uri, { idempotent: true }).catch(() => undefined);
    }
  }
}

/**
 * The cached URI for one decrypted attachment, or null.
 *
 * On web the bytes are held in the Cache API under a key derived from the
 * attachment id and returned as a fresh blob URL; on native the file URI is
 * returned directly (Image/VideoView read it).
 */
export async function getCachedMedia(id: string, mime: string): Promise<string | null> {
  const key = keyOf(id, mime);
  const hit = index.get(key);
  if (Platform.OS === 'web') {
    const cache = await (globalThis as { caches?: CacheStorage }).caches?.open(WEB_CACHE).catch(() => null);
    if (!cache) return null;
    const res = await cache.match(key).catch(() => undefined);
    if (!res) { index.delete(key); return null; }
    const blob = await res.blob();
    hit && (hit.at = Date.now());
    return URL.createObjectURL(blob);
  }
  const f = await fs();
  if (!hit?.uri) return null;
  const info = await f?.getInfoAsync?.(hit.uri).catch(() => null);
  if (!info?.exists) { index.delete(key); return null; }
  hit.at = Date.now();
  return hit.uri;
}

/** Store decrypted bytes; returns the URI to render (or null when no cache
 *  is available, in which case the caller keeps its in-memory URL). */
export async function putCachedMedia(id: string, mime: string, bytes: Uint8Array): Promise<string | null> {
  const key = keyOf(id, mime);
  if (Platform.OS === 'web') {
    const cache = await (globalThis as { caches?: CacheStorage }).caches?.open(WEB_CACHE).catch(() => null);
    if (!cache) return null;
    await cache.put(key, new Response(toArrayBuffer(bytes), { headers: { 'Content-Type': mime } })).catch(() => undefined);
    index.set(key, { uri: key, at: Date.now() });
    await evictIfNeeded();
    return URL.createObjectURL(new Blob([toArrayBuffer(bytes)], { type: mime }));
  }
  const f = await fs();
  if (!f?.cacheDirectory || !f.writeAsStringAsync) return null;
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
  const uri = `${f.cacheDirectory}${FILE_PREFIX}${id}.${ext}`;
  // Base64: the FS API writes text, and binary must survive the round trip.
  await f.writeAsStringAsync(uri, toB64(bytes), { encoding: 'base64' }).catch(() => undefined);
  index.set(key, { uri, at: Date.now() });
  await evictIfNeeded();
  return uri;
}

/** Read a cached native file back as bytes (not needed for rendering, which
 *  uses the URI directly, but useful for sharing/saving). */
export async function readCachedMedia(id: string, mime: string): Promise<Uint8Array | null> {
  const hit = index.get(keyOf(id, mime));
  if (!hit || Platform.OS === 'web') return null;
  const f = await fs();
  const b64 = await f?.readAsStringAsync?.(hit.uri).catch(() => null);
  return b64 ? fromB64(b64) : null;
}

/** Wipe everything (sign-out, or the privacy screen's "clear cache"). */
export async function clearMediaCache(): Promise<void> {
  for (const k of [...index.keys()]) {
    const e = index.get(k)!;
    index.delete(k);
    if (Platform.OS === 'web') {
      const cache = await (globalThis as { caches?: CacheStorage }).caches?.open(WEB_CACHE).catch(() => null);
      await cache?.delete(e.uri).catch(() => undefined);
    } else {
      const f = await fs();
      await f?.deleteAsync?.(e.uri, { idempotent: true }).catch(() => undefined);
    }
  }
}

/** Test hook. */
export function __resetMediaCacheForTests(): void {
  index.clear();
}
