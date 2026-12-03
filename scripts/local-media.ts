// Process-local media bucket for the local development runner; never a
// production fallback. Mirrors the slice of the R2 binding surface the API
// actually uses — put / get / delete — so every media route (avatar, heirloom
// photos, voice notes, receipts) works against local disk with no Cloudflare
// account, no R2 bucket and no wrangler emulator.
//
// Beta local-dev only. Not for any deployed environment.
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface LocalMediaObject {
  body: Buffer;
  contentType: string;
  size: number;
}

/**
 * @param root directory the bucket stores objects under; created on first write.
 */
export function createLocalMediaBucket(root: string) {
  const base = resolve(root);

  // Objects are addressed by key like `avatars/<id>/<uuid>.jpg`. Keys come from
  // the API, never the network, but reject traversal anyway so a bug in a route
  // can never read or write outside the media root.
  const pathFor = (key: string): string => {
    const clean = key.replace(/^\/+/, '');
    if (clean.split('/').includes('..')) throw new Error(`Invalid media key: ${key}`);
    const full = join(base, clean);
    if (!full.startsWith(base)) throw new Error(`Invalid media key: ${key}`);
    return full;
  };

  return {
    async put(
      key: string,
      value: ArrayBuffer | Uint8Array,
      options?: { httpMetadata?: { contentType?: string } },
    ): Promise<void> {
      const file = pathFor(key);
      mkdirSync(dirname(file), { recursive: true });
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      writeFileSync(file, bytes);
      // Store the content type beside the object; a real bucket keeps it in
      // object metadata and so must this one, or served media loses its type.
      writeFileSync(
        `${file}.meta`,
        JSON.stringify({ contentType: options?.httpMetadata?.contentType ?? 'application/octet-stream' }),
      );
    },

    async get(key: string): Promise<LocalMediaObject | null> {
      const file = pathFor(key);
      try {
        const body = readFileSync(file);
        let contentType = 'application/octet-stream';
        try {
          contentType = (JSON.parse(readFileSync(`${file}.meta`, 'utf8')) as { contentType?: string })
            .contentType ?? contentType;
        } catch { /* metadata is best-effort */ }
        return { body, contentType, size: statSync(file).size };
      } catch {
        return null;
      }
    },

    async delete(key: string): Promise<void> {
      const file = pathFor(key);
      rmSync(file, { force: true });
      rmSync(`${file}.meta`, { force: true });
    },
  };
}
