// Process-local KV for the local development runner only; never a production fallback.
export function createLocalKv(now: () => number = Date.now) {
  const entries = new Map<string, { value: string; expiresAt?: number }>();
  return {
    async get(key: string, type?: string) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== undefined && entry.expiresAt <= now()) {
        entries.delete(key);
        return null;
      }
      return type === 'json' ? JSON.parse(entry.value) : entry.value;
    },
    async put(key: string, value: string, options?: { expiration?: number; expirationTtl?: number }) {
      const expiresAt = options?.expiration !== undefined
        ? options.expiration * 1000
        : options?.expirationTtl !== undefined ? now() + options.expirationTtl * 1000 : undefined;
      entries.set(key, { value, expiresAt });
    },
    async delete(key: string) { entries.delete(key); },
    // Mirrors the real KV list contract (prefix filter, expired keys hidden).
    // Without it, any route that lists keys (typing presence) 500s locally
    // while working in production.
    async list(options?: { prefix?: string; limit?: number; cursor?: string }) {
      const prefix = options?.prefix ?? '';
      const live = [...entries.entries()]
        .filter(([key, entry]) => key.startsWith(prefix) && !(entry.expiresAt !== undefined && entry.expiresAt <= now()))
        .sort(([a], [b]) => a.localeCompare(b));
      const start = options?.cursor ? Number(options.cursor) : 0;
      const limit = options?.limit ?? 1000;
      const page = live.slice(start, start + limit);
      const done = start + limit >= live.length;
      return {
        keys: page.map(([name, entry]) => ({ name, expiration: entry.expiresAt ? Math.floor(entry.expiresAt / 1000) : undefined })),
        list_complete: done,
        cursor: done ? undefined : String(start + limit),
      };
    },
  };
}
