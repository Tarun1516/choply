// Client-side search (Phase 7): the local index and URL extraction.
//
// The index is the only place search can read from (the server cannot read
// E2E messages), so these tests pin its contract: plaintext is never stored
// as-is, the ring is capped, edits replace, deletes remove, and a search
// returns newest-first hits with the match position for highlighting.
import { describe, expect, it, vi, beforeEach } from 'vitest';

// linkPreview re-exports a pure URL helper but imports the API client, which
// pulls in react-native; the test only needs the pure part.
vi.mock('../lib/client', () => ({ api: { get: async () => ({ preview: null }) } }));

vi.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => values.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => { values.set(key, value); },
    deleteItemAsync: async (key: string) => { values.delete(key); },
    // storageKeysWithPrefix uses this for the all-channel search.
    getAllKeysAsync: async () => [...values.keys()],
  };
});

import {
  indexMessage, removeIndexed, reindexMessage, searchMessages, clearChannelIndex,
  INDEX_CAP_PER_CHANNEL, __resetMessageIndexForTests,
} from '../lib/messageIndex';
import { extractFirstUrl } from '../lib/linkPreview';
import { storageGet } from '../lib/storage';

const CH = '123e4567-e89b-42d3-a456-426614174000';
const CH2 = '223e4567-e89b-42d3-a456-426614174000';
const msg = (id: string, text: string, extra: Partial<Parameters<typeof indexMessage>[0]> = {}) => ({
  id, channelId: CH, senderId: 'u1', senderName: 'Asha', text, createdAt: new Date().toISOString(), ...extra,
});

beforeEach(async () => {
  __resetMessageIndexForTests();
  await clearChannelIndex(CH);
  await clearChannelIndex(CH2);
});

describe('message index', () => {
  it('stores ciphertext on disk, never the plaintext', async () => {
    await indexMessage(msg('m1', 'secret masala ratio'));
    const blob = await storageGet(`choply.msgIndex.${CH}`);
    expect(blob).toBeTruthy();
    expect(blob).not.toContain('secret masala');
  });

  it('round-trips and searches case-insensitively, newest first', async () => {
    await indexMessage(msg('m1', 'Masala ratio', { createdAt: '2026-01-01T00:00:00Z' }));
    await indexMessage(msg('m2', 'masala again', { createdAt: '2026-02-01T00:00:00Z' }));
    const hits = await searchMessages('MASALA');
    expect(hits.map((h) => h.id)).toEqual(['m2', 'm1']);
    expect(hits[0]!.matchAt).toBe(0);
  });

  it('scopes to a channel when asked', async () => {
    await indexMessage(msg('m1', 'dosa'));
    await indexMessage(msg('m2', 'dosa', { channelId: CH2 }));
    expect((await searchMessages('dosa', CH)).map((h) => h.id)).toEqual(['m1']);
    expect((await searchMessages('dosa')).length).toBe(2);
  });

  it('is idempotent by id, replaces on edit and removes on delete', async () => {
    await indexMessage(msg('m1', 'old text'));
    await indexMessage(msg('m1', 'old text'));
    expect((await searchMessages('old')).length).toBe(1);
    await reindexMessage(msg('m1', 'new text'));
    expect((await searchMessages('old')).length).toBe(0);
    expect((await searchMessages('new')).length).toBe(1);
    await removeIndexed('m1', CH);
    expect((await searchMessages('new')).length).toBe(0);
  });

  it('caps each channel as a ring, dropping the oldest', async () => {
    for (let i = 0; i < INDEX_CAP_PER_CHANNEL + 5; i++) {
      await indexMessage(msg(`m${i}`, `note ${i}`, { createdAt: new Date(2026, 0, 1, 0, i).toISOString() }));
    }
    const hits = await searchMessages('note', CH, 1000);
    expect(hits.length).toBe(INDEX_CAP_PER_CHANNEL);
    expect(hits.some((h) => h.id === 'm0')).toBe(false);
  });

  it('an empty query is not a search', async () => {
    await indexMessage(msg('m1', 'anything'));
    expect(await searchMessages('   ')).toEqual([]);
  });
});

describe('extractFirstUrl', () => {
  it('finds a link and trims trailing punctuation', () => {
    expect(extractFirstUrl('see https://example.com/a?b=1, and more')).toBe('https://example.com/a?b=1');
    expect(extractFirstUrl('(http://x.test/y).')).toBe('http://x.test/y');
  });
  it('ignores non-http schemes and plain text', () => {
    expect(extractFirstUrl('mailto:a@b.c')).toBeNull();
    expect(extractFirstUrl('no link here')).toBeNull();
  });
});
