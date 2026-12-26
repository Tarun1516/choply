// The chat feed's ordering and paging rules (items are held newest first).
import { describe, it, expect } from 'vitest';
import { appendOlder, mergeLatest, startsDay, type FeedItem } from '../lib/chatFeed';
import { extractLinks } from '../lib/sharedLinks';

const at = (id: string, minute: number, extra: Partial<FeedItem> = {}): FeedItem => ({
  id, createdAt: new Date(Date.UTC(2026, 0, 2, 12, minute)).toISOString(), ...extra,
});
const ids = (rows: FeedItem[]) => rows.map((r) => r.id);

describe('chat feed', () => {
  it('keeps older loaded pages when the newest page is refreshed', () => {
    const first = mergeLatest({ items: [], cursor: null }, [at('c', 3), at('b', 2)], 'b');
    const paged = appendOlder(first, [at('a', 1)], null);
    expect(ids(paged.items)).toEqual(['c', 'b', 'a']);

    const refreshed = mergeLatest(paged, [at('d', 4), at('c', 3)], 'c');
    expect(ids(refreshed.items)).toEqual(['d', 'c', 'b', 'a']);
    expect(refreshed.cursor).toBeNull();
  });

  it('drops a message deleted inside the refreshed window', () => {
    const prev = { items: [at('c', 3), at('b', 2), at('a', 1)], cursor: null };
    const next = mergeLatest(prev, [at('c', 3), at('a', 1)], null);
    expect(ids(next.items)).toEqual(['c', 'a']);
  });

  it('keeps an unsent message until the server returns it', () => {
    const pending = at('local', 5, { clientId: 'local', pending: true });
    const prev = { items: [pending, at('a', 1)], cursor: null };
    expect(ids(mergeLatest(prev, [at('a', 1)], null).items)).toEqual(['local', 'a']);
    const stored = at('server', 5, { clientId: 'local' });
    expect(ids(mergeLatest(prev, [stored, at('a', 1)], null).items)).toEqual(['server', 'a']);
  });

  it('never repeats a row when an older page overlaps', () => {
    const next = appendOlder({ items: [at('b', 2)], cursor: 'b' }, [at('b', 2), at('a', 1)], null);
    expect(ids(next.items)).toEqual(['b', 'a']);
  });

  it('puts one date separator above the first message of a day', () => {
    const items = [at('b', 2), at('a', 1)];
    expect(startsDay(items, 0, false)).toBe(false);
    expect(startsDay(items, 1, false)).toBe(true);
    // With more history still to load, the oldest row may not start the day.
    expect(startsDay(items, 1, true)).toBe(false);
  });
});

describe('links shared in messages', () => {
  it('returns only the addresses, telling pictures and videos apart', () => {
    expect(extractLinks('look https://example.com/a.gif, and (https://example.com/post).')).toEqual([
      { url: 'https://example.com/a.gif', kind: 'image' },
      { url: 'https://example.com/post', kind: 'link' },
    ]);
  });

  it('ignores other schemes and plain text', () => {
    expect(extractLinks('javascript:alert(1) no links here')).toEqual([]);
  });
});
