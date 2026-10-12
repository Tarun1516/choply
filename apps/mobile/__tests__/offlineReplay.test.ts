// FR-1.8 — offline edit queue replay.
//
// The SecureStore queue, the coalescing logic and the route map all existed,
// but the real client's flush() returned a hardcoded 0 and no screen ever
// called queueWrite, so queued edits were accepted and then never sent. These
// tests pin the replay contract so that cannot silently regress again.
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

const queueState: { items: Record<string, string> } = { items: {} };

// expo-secure-store is imported dynamically inside powersync.ts. Stub it so the
// queue round-trips through an in-memory store.
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => (k in queueState.items ? queueState.items[k] : null),
  setItemAsync: async (k: string, v: string) => {
    queueState.items[k] = v;
  },
  deleteItemAsync: async (k: string) => {
    delete queueState.items[k];
  },
}));


async function importFresh() {
  vi.resetModules();
  return await import('../lib/powersync');
}

function makeApi(responses: Array<{ ok: boolean; status: number }>) {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  let i = 0;
  return {
    calls,
    api: {
      baseUrl: 'https://api.test/v1',
      token: async () => 'tok',
      fetch: (async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
        calls.push({ url, method: init.method ?? 'GET', headers: init.headers, body: JSON.parse(String(init.body ?? '{}')) });
        const r = responses[i++] ?? { ok: true, status: 200 };
        return { ok: r.ok, status: r.status } as Response;
      }) as unknown as typeof fetch,
    },
  };
}

beforeEach(() => {
  queueState.items = {};
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FR-1.8 offline edit replay', () => {
  it('replays a queued recipe update as a PATCH carrying only the changed fields', async () => {
    const { getPowerSync } = await importFresh();
    const { calls, api } = makeApi([{ ok: true, status: 200 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'Biryani', servings: 4 } });
    const flushed = await ps.flush(api);

    expect(flushed).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('PATCH');
    expect(calls[0]!.url).toBe('https://api.test/v1/recipes/r1');
    // Field-level LWW: only what changed, never the whole row.
    expect(calls[0]!.body).toEqual({ title: 'Biryani', servings: 4 });
  });

  it('carries a deterministic Idempotency-Key so a retry dedupes server-side', async () => {
    const { getPowerSync } = await importFresh();
    const { calls, api } = makeApi([{ ok: true, status: 200 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('pantry_items', 'update', { id: 'p1', changes: { quantity: 2 } });
    await ps.flush(api);

    expect(calls[0]!.headers['Idempotency-Key']).toMatch(/^pantry_items:p1:update$/);
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
  });

  it('POSTs an insert to the collection route', async () => {
    const { getPowerSync } = await importFresh();
    const { calls, api } = makeApi([{ ok: true, status: 201 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('recipes', 'insert', { title: 'Dal' });
    expect(await ps.flush(api)).toBe(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.test/v1/recipes');
  });

  it('coalesces several updates to the same row into one PATCH (last write wins)', async () => {
    const { getPowerSync } = await importFresh();
    const { calls, api } = makeApi([{ ok: true, status: 200 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'A' }, at: undefined });
    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'B' } });
    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'C' } });

    expect(await ps.flush(api)).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ title: 'C' });
  });

  it('keeps failed writes queued instead of dropping them', async () => {
    const { getPowerSync, pendingOfflineWriteCount } = await importFresh();
    const { api } = makeApi([{ ok: false, status: 500 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'X' } });
    expect(await ps.flush(api)).toBe(0);
    expect(await pendingOfflineWriteCount()).toBe(1);
  });

  it('treats 402/409 as durably refused (does not retry forever)', async () => {
    const { getPowerSync, pendingOfflineWriteCount } = await importFresh();
    const { api } = makeApi([{ ok: false, status: 402 }]);
    const ps = await getPowerSync();

    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'X' } });
    expect(await ps.flush(api)).toBe(1);
    expect(await pendingOfflineWriteCount()).toBe(0);
  });

  it('refuses to queue a server-only table', async () => {
    const { getPowerSync } = await importFresh();
    const ps = await getPowerSync();
    await expect(ps.queueWrite('user_key_backups', 'insert', { x: 1 })).rejects.toThrow();
  });

  it('survives a network throw and retains the write', async () => {
    const { getPowerSync, pendingOfflineWriteCount } = await importFresh();
    const ps = await getPowerSync();
    await ps.queueWrite('recipes', 'update', { id: 'r1', changes: { title: 'X' } });
    const api = {
      baseUrl: 'https://api.test/v1',
      token: async () => 'tok',
      fetch: (async () => { throw new Error('ECONNREFUSED'); }) as unknown as typeof fetch,
    };
    expect(await ps.flush(api)).toBe(0);
    expect(await pendingOfflineWriteCount()).toBe(1);
  });
});