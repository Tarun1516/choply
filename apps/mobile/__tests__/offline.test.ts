import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    getItemAsync: async (k: string) => store.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => { store.set(k, v); },
    deleteItemAsync: async (k: string) => { store.delete(k); },
    getAllKeysAsync: async () => [...store.keys()],
  };
});

import {
  cachedRead, readCache, writeCache, isOfflineError, resolveLww, enqueueLwwWrite,
  pendingLwwCount, flushLwwWrites, __clearLwwForTests, cacheList,
} from '../lib/offline';
import { clearAccountScopedStorage, storageGet, storageSet } from '../lib/storage';

beforeEach(async () => {
  await __clearLwwForTests();
});

describe('offline cache (FR-1.8)', () => {
  it('writes and reads a snapshot with a timestamp', async () => {
    await writeCache('library:any', { data: [1, 2, 3] });
    const hit = await readCache<{ data: number[] }>('library:any');
    expect(hit?.data.data).toEqual([1, 2, 3]);
    expect(typeof hit?.at).toBe('number');
  });

  it('cachedRead returns fresh data and persists it', async () => {
    const res = await cachedRead('k1', async () => ({ v: 7 }));
    expect(res.fromCache).toBe(false);
    expect(res.data).toEqual({ v: 7 });
    const again = await cachedRead('k1', async () => { throw new TypeError('Network request failed'); });
    expect(again.fromCache).toBe(true);
    expect(again.data).toEqual({ v: 7 });
  });

  it('cachedRead rethrows auth errors instead of serving stale cache', async () => {
    await writeCache('k2', { v: 1 });
    const err = Object.assign(new Error('Unauthorized'), { code: 'AUTH_REQUIRED' });
    await expect(cachedRead('k2', async () => { throw err; })).rejects.toThrow('Unauthorized');
  });

  it('cachedRead rethrows offline errors when there is no cache', async () => {
    await expect(cachedRead('k3', async () => { throw new TypeError('Network request failed'); }))
      .rejects.toThrow('Network request failed');
  });

  it('cacheList stores the list and every entity for offline detail opens', async () => {
    await cacheList('pantry_items', [{ id: 'a' }, { id: 'b' }]);
    expect(await readCache('pantry_items:list')).not.toBeNull();
    expect((await readCache<{ id: string }>('pantry_items:a'))?.data.id).toBe('a');
  });

  it('sign-out purge removes every account-scoped cache and queue, not device prefs', async () => {
    await writeCache('pantry:all', { data: [{ id: 'a' }] });
    await cacheList('recipes', [{ id: 'r1' }]);
    await enqueueLwwWrite({ entity: 'pantry_items:a', fields: { qty: 2 }, updatedAt: Date.now(), path: '/pantry/items/a' });
    await storageSet('choply.offline.writes', '[{"path":"/x"}]');
    await storageSet('choply.offline.shares', '[{"url":"https://x"}]');
    await storageSet('choply.analytics.queue', '[{"event":"x"}]');
    await storageSet('choply.activeWorkspaceId', 'ws-1');
    await storageSet('choply.locale', 'en');
    await clearAccountScopedStorage();
    expect(await readCache('pantry:all')).toBeNull();
    expect(await readCache('recipes:r1')).toBeNull();
    expect(await pendingLwwCount()).toBe(0);
    expect(await storageGet('choply.offline.writes')).toBeNull();
    expect(await storageGet('choply.offline.shares')).toBeNull();
    expect(await storageGet('choply.analytics.queue')).toBeNull();
    expect(await storageGet('choply.activeWorkspaceId')).toBeNull();
    expect(await storageGet('choply.locale')).toBe('en');
  });

  it('classifies offline vs server errors', () => {
    expect(isOfflineError(new TypeError('Network request failed'))).toBe(true);
    expect(isOfflineError(Object.assign(new Error('x'), { code: 'NETWORK_TIMEOUT' }))).toBe(true);
    expect(isOfflineError(Object.assign(new Error('x'), { code: 'AUTH_REQUIRED' }))).toBe(false);
    expect(isOfflineError(new Error('VALIDATION_FAILED'))).toBe(false);
  });
});

describe('per-field last-write-wins (FR-1.8 / PRD §10)', () => {
  it('newer record wins on shared fields, disjoint fields merge', () => {
    const merged = resolveLww(
      { fields: { qty: 1, unit: 'g' }, updatedAt: 100 },
      { fields: { qty: 5, note: 'fresh' }, updatedAt: 200 },
    );
    expect(merged.qty).toBe(5);       // newer wins
    expect(merged.unit).toBe('g');    // only in older → kept
    expect(merged.note).toBe('fresh');// only in newer → kept
  });

  it('older record loses a conflicting field even if it is written second', () => {
    const merged = resolveLww(
      { fields: { qty: 9 }, updatedAt: 300 },
      { fields: { qty: 2 }, updatedAt: 250 },
    );
    expect(merged.qty).toBe(9);
  });

  it('coalesces repeated edits to one entity into a single queued write', async () => {
    await enqueueLwwWrite({ entity: 'pantry:a', fields: { qty: 1 }, updatedAt: 1, path: '/pantry/items/a' });
    await enqueueLwwWrite({ entity: 'pantry:a', fields: { qty: 2 }, updatedAt: 2, path: '/pantry/items/a' });
    await enqueueLwwWrite({ entity: 'pantry:a', fields: { qty: 3, unit: 'kg' }, updatedAt: 3, path: '/pantry/items/a' });
    expect(await pendingLwwCount()).toBe(1);
    const sent: Array<{ path: string; fields: Record<string, unknown> }> = [];
    const n = await flushLwwWrites(async (path, fields) => { sent.push({ path, fields }); });
    expect(n).toBe(1);
    expect(sent[0]!.fields).toMatchObject({ qty: 3, unit: 'kg' });
    expect(await pendingLwwCount()).toBe(0);
  });

  it('keeps a write queued when its replay fails', async () => {
    await enqueueLwwWrite({ entity: 'pantry:b', fields: { qty: 1 }, updatedAt: 1, path: '/pantry/items/b' });
    const n = await flushLwwWrites(async () => { throw new Error('still offline'); });
    expect(n).toBe(0);
    expect(await pendingLwwCount()).toBe(1);
  });
});
