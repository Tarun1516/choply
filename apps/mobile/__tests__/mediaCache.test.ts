// Thumbnail cache (Phase 2): decrypted media is kept on the device so a
// channel does not re-download and re-decrypt on every render.
//
// In the test runtime (no expo-file-system, no Cache API) the module must
// degrade to "no cache" instead of throwing: a preview is a convenience.
import { describe, expect, it, beforeEach, vi } from 'vitest';

// The module branches on Platform; the test runtime is not React Native.
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

import { getCachedMedia, putCachedMedia, clearMediaCache, __resetMediaCacheForTests } from '../lib/mediaCache';

const bytes = (s: string) => new TextEncoder().encode(s);

beforeEach(() => {
  __resetMediaCacheForTests();
});

describe('media cache without a backing store', () => {
  it('put/get degrade to null instead of throwing', async () => {
    expect(await putCachedMedia('att-1', 'image/png', bytes('png'))).toBeNull();
    expect(await getCachedMedia('att-1', 'image/png')).toBeNull();
  });

  it('clearing is safe when nothing is cached', async () => {
    await expect(clearMediaCache()).resolves.toBeUndefined();
  });
});
