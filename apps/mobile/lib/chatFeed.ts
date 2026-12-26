// Ordering rules for a chat feed, kept pure so they can be tested without a
// renderer.
//
// The list is held NEWEST FIRST and drawn in an inverted list, so on screen the
// oldest message is at the top and the newest at the bottom, the way WhatsApp
// and Telegram read. Older pages are appended to the end of the array.

export interface FeedItem {
  id: string;
  createdAt: string;
  clientId?: string | null;
  /** Local only: an optimistic row that has not reached the server yet. */
  pending?: boolean;
}

export interface FeedState<T> {
  items: T[];
  /** Id to pass as `?before=` for the next older page; null at the beginning. */
  cursor: string | null;
}

const time = (item: FeedItem) => new Date(item.createdAt).getTime();

/** Fold a freshly fetched newest page into what is already on screen.
 *
 *  Older pages the reader scrolled back to are kept. A message that vanished
 *  from inside the fetched window was deleted, so it goes. */
export function mergeLatest<T extends FeedItem>(prev: FeedState<T>, page: T[], pageCursor: string | null): FeedState<T> {
  const sent = new Set(page.map((p) => p.clientId).filter(Boolean));
  const ids = new Set(page.map((p) => p.id));
  const stillPending = prev.items.filter((p) => p.pending && !sent.has(p.clientId));
  // The page reaches the first message: it is the whole conversation.
  if (pageCursor === null) return { items: [...stillPending, ...page], cursor: null };

  const overlaps = prev.items.some((p) => ids.has(p.id));
  // Nothing in common: more arrived than one page holds. Keeping the old rows
  // would leave a silent hole in the middle, so start again from this page.
  if (!overlaps) return { items: [...stillPending, ...page], cursor: pageCursor };

  const oldest = time(page[page.length - 1]!);
  const tail = prev.items.filter((p) => !p.pending && !ids.has(p.id) && time(p) < oldest);
  return { items: [...stillPending, ...page, ...tail], cursor: tail.length ? prev.cursor : pageCursor };
}

/** Append an older page under what is loaded, skipping rows already there. */
export function appendOlder<T extends FeedItem>(prev: FeedState<T>, page: T[], pageCursor: string | null): FeedState<T> {
  const have = new Set(prev.items.map((p) => p.id));
  return { items: [...prev.items, ...page.filter((p) => !have.has(p.id))], cursor: pageCursor };
}

const day = (item: FeedItem) => new Date(item.createdAt).toDateString();

/** True when a date rule belongs ABOVE this message on screen: the next older
 *  message is from another day, or this is the first message of the chat. */
export function startsDay<T extends FeedItem>(items: T[], index: number, hasOlder: boolean): boolean {
  const older = items[index + 1];
  if (!older) return !hasOlder;
  return day(items[index]!) !== day(older);
}

/** True for the oldest unread message: the "new messages" rule sits above it. */
export function startsUnread<T extends FeedItem>(items: T[], index: number, seenUntil: string | null): boolean {
  if (!seenUntil) return false;
  const seen = new Date(seenUntil).getTime();
  const older = items[index + 1];
  if (!older) return false;
  return time(items[index]!) > seen && time(older) <= seen;
}
