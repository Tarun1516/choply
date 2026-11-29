// Offline reads + per-field last-write-wins (FR-1.8, PRD §10).
//
// The screen-facing contract for offline-first behaviour:
//   • `cachedRead(key, fetcher)` — try the network; on any failure fall back to
//     the last successful response persisted on-device, so a cook in a basement
//     kitchen still sees their library/pantry/calendar.
//   • `enqueueLwwWrite(...)` — record a field-level edit with a client timestamp
//     so the replay can resolve conflicting writes field-by-field instead of
//     clobbering whole rows (top-level LWW, PRD §10).
//
// Storage is the same abstracted key-value store the rest of the app uses
// (AsyncStorage on device; an in-memory map under test), so this module has no
// native dependency and works in the web export too. It is deliberately a thin
// layer above `lib/powersync.ts` (which owns the real SQLite sync engine): the
// cache here is the *fallback* when SQLite is unavailable, e.g. Expo Go.
import { storageGet, storageSet, storageDelete } from './storage';

const CACHE_PREFIX = 'choply.offlineCache.';
const LWW_PREFIX = 'choply.lww.';
const LWW_QUEUE_KEY = 'choply.lww.queue';

export interface CachedEntry<T> {
  data: T;
  /** Epoch ms when this snapshot was written. */
  at: number;
}

/** Read the last persisted copy for a key, or null. Never throws. */
export async function readCache<T>(key: string): Promise<CachedEntry<T> | null> {
  try {
    const raw = await storageGet(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedEntry<T>;
    if (!parsed || typeof parsed.at !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Persist a snapshot for a key. Never throws (offline cache is best-effort). */
export async function writeCache<T>(key: string, data: T): Promise<void> {
  try {
    await storageSet(`${CACHE_PREFIX}${key}`, JSON.stringify({ data, at: Date.now() }));
  } catch {
    /* quota / unavailable storage: keep serving the network result */
  }
}

export async function clearCache(key: string): Promise<void> {
  try { await storageDelete(`${CACHE_PREFIX}${key}`); } catch { /* no-op */ }
}

/** True when an error means "the network is unreachable", not "the server
 *  rejected us". Auth (401) and validation (400) errors must NOT silently fall
 *  back to cache — those need to surface so the user can fix them. */
export function isOfflineError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'NETWORK_TIMEOUT' || code === 'NETWORK_ERROR') return true;
  return (
    msg.includes('network request failed') ||
    msg.includes('failed to fetch') ||
    msg.includes('network error') ||
    msg.includes('timeout') ||
    msg.includes('offline') ||
    msg.includes('econnrefused')
  );
}

export interface OfflineReadResult<T> {
  data: T;
  /** True when the value came from the on-device cache (network was down). */
  fromCache: boolean;
  /** Epoch ms of the cached snapshot when fromCache is true. */
  cachedAt?: number;
}

/**
 * Network-first read with offline fallback.
 *
 * On success the response is persisted and returned. On an *offline* error the
 * cached copy is returned (marked fromCache) when one exists; otherwise the
 * error is rethrown so the screen can show a real empty/error state. Non-offline
 * errors (auth, validation) always propagate.
 */
export async function cachedRead<T>(
  key: string,
  fetcher: () => Promise<T>,
): Promise<OfflineReadResult<T>> {
  try {
    const data = await fetcher();
    await writeCache(key, data);
    return { data, fromCache: false };
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    const cached = await readCache<T>(key);
    if (cached) return { data: cached.data, fromCache: true, cachedAt: cached.at };
    throw err;
  }
}

// ── Per-field last-write-wins ──

export interface LwwWrite {
  /** Stable key for the entity, e.g. `pantry_items:<uuid>`. */
  entity: string;
  /** Only the fields this edit touched — the unit of conflict resolution. */
  fields: Record<string, unknown>;
  /** Client clock at edit time; the replay picks the newest field value. */
  updatedAt: number;
  /** Endpoint the replay should PATCH. */
  path: string;
}

/** Compare two field maps by timestamp; returns the newer field set merged
 *  field-by-field. Pure + exported so the conflict rule is unit-testable. */
export function resolveLww(
  a: { fields: Record<string, unknown>; updatedAt: number } | null,
  b: { fields: Record<string, unknown>; updatedAt: number },
): Record<string, unknown> {
  if (!a) return { ...b.fields };
  const out: Record<string, unknown> = { ...a.fields, ...b.fields };
  // Fields only in `a` (and not in `b`) keep a's value; when both carry the same
  // key the newer record wins wholesale for that key.
  if (a.updatedAt > b.updatedAt) {
    for (const k of Object.keys(a.fields)) {
      if (k in b.fields) out[k] = a.fields[k];
    }
  }
  return out;
}

async function readQueue(): Promise<LwwWrite[]> {
  try {
    const raw = await storageGet(LWW_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as LwwWrite[]) : [];
  } catch {
    return [];
  }
}

async function saveQueue(queue: LwwWrite[]): Promise<void> {
  try { await storageSet(LWW_QUEUE_KEY, JSON.stringify(queue)); } catch { /* no-op */ }
}

/**
 * Record a field-level edit for offline replay. Coalesces against any pending
 * write for the same entity using `resolveLww`, so ten quick edits to a pantry
 * quantity collapse to one PATCH carrying the newest value.
 */
export async function enqueueLwwWrite(write: LwwWrite): Promise<void> {
  const queue = await readQueue();
  const existingIdx = queue.findIndex((w) => w.entity === write.entity);
  if (existingIdx >= 0) {
    const existing = queue[existingIdx]!;
    queue[existingIdx] = {
      ...existing,
      fields: resolveLww(existing, write),
      updatedAt: Math.max(existing.updatedAt, write.updatedAt),
      path: write.path,
    };
  } else {
    queue.push(write);
  }
  await saveQueue(queue);
}

export async function pendingLwwCount(): Promise<number> {
  return (await readQueue()).length;
}

/**
 * Replay pending LWW writes. Each entity becomes ONE PATCH carrying the merged
 * field set; successes are dropped from the queue, failures stay for next time.
 * `patch` is injected so this is testable without a live API.
 */
export async function flushLwwWrites(
  patch: (path: string, fields: Record<string, unknown>) => Promise<void>,
): Promise<number> {
  const queue = await readQueue();
  if (queue.length === 0) return 0;
  const remaining: LwwWrite[] = [];
  let sent = 0;
  for (const w of queue) {
    try {
      await patch(w.path, w.fields);
      sent += 1;
    } catch {
      remaining.push(w);
    }
  }
  await saveQueue(remaining);
  return sent;
}

/** Test/seam helper: drop all LWW state. */
export async function __clearLwwForTests(): Promise<void> {
  await saveQueue([]);
}

/** Cache every entity of a list under its own key so a detail screen can open
 *  offline. Called after a successful list fetch. */
export async function cacheList<T extends { id: string }>(table: string, items: T[]): Promise<void> {
  await writeCache(`${table}:list`, items);
  await Promise.all(items.map((it) => writeCache(`${table}:${it.id}`, it)));
}
