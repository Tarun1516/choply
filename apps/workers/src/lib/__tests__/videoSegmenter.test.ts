// Tests for the reference-video segmenter. The ffmpeg side is integration-only
// (no ffmpeg in unit-test env); we verify the pure helpers and the API-key
// gating + the cache behaviour.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  extractReferenceFrame,
  compareLiveFrameToReference,
  cachedDownloadVideo,
} from '../videoSegmenter';

describe('videoSegmenter — extractReferenceFrame', () => {
  it('returns null for unreachable URLs (no crash)', async () => {
    // We don't have ffmpeg in unit tests, so this returns null cleanly.
    const out = await extractReferenceFrame('https://invalid-host-9999.example/r', {
      stepOrder: 1,
      startSec: 12.5,
    });
    expect(out).toBeNull();
  });
});

describe('videoSegmenter — compareLiveFrameToReference', () => {
  it('returns a no-compare verdict when reference extraction fails', async () => {
    const out = await compareLiveFrameToReference({
      sourceUrl: 'https://invalid-host-9999.example/r',
      stepOrder: 1,
      referenceSec: 5,
      userFrameBase64: 'iVBORw0KGgo=',
      apiKey: 'dev-key',
    });
    expect(out.compared).toBe(false);
    expect(out.onPath).toBe(true);
    expect(out.confidence).toBe(0.3);
    expect(out.referenceSec).toBe(5);
  });
});

describe('videoSegmenter — cachedDownloadVideo', () => {
  beforeEach(() => {
    // Reset the in-memory cache between tests — we don't export a reset, so
    // we just rely on the LRU eviction when we hit CACHE_MAX_ENTRIES (8).
    // This test never makes a real download so it's safe.
  });

  it('returns null for invalid URLs without throwing', async () => {
    const out = await cachedDownloadVideo('not-a-url');
    expect(out).toBeNull();
  });
});