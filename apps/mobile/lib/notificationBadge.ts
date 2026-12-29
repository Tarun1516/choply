// The unread badge behind the bell in the top bar.
//
// One module-level store, because the bell is rendered by UneatsTopBar on
// every screen: a count read once per screen would go stale the moment a
// notification is read on another one. Screens that change read state call
// notifyBadgeChanged(); every mounted bell re-fetches the count and re-renders.
//
// The count is best-effort: signed out, offline, or a failing API all collapse
// to "no badge" (0) rather than an error toast on a chrome element.
import { useEffect, useState } from 'react';
import { getUnreadNotificationCount } from './endpoints';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Announce that unread state changed; mounted bells refetch. Call it after
 *  the write has settled, never on the tap: a refetch fired while the mark-read
 *  request is still in flight reads the OLD count and latches the badge onto
 *  it (found by driving the real app: the badge stayed at 4 after mark-all). */
export function notifyBadgeChanged(): void {
  for (const l of listeners) l();
}

/** The unread count for the bell, or 0 while unknown. Refetches when a read
 *  action is announced through notifyBadgeChanged(), when the screen changes
 *  (`focusTick`), and on a slow poll so a notification that arrives while the
 *  app is open still reaches the badge. */
export function useUnreadNotificationCount(focusTick: unknown = null): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Responses can arrive out of order (a poll racing a refetch): only the
    // newest request may write, or a stale answer overwrites a fresh one.
    let latest = 0;
    const fetchCount = () => {
      latest += 1;
      const id = latest;
      void getUnreadNotificationCount()
        .then((res) => { if (!cancelled && id === latest) setCount(Math.max(0, res.unread ?? 0)); })
        .catch(() => { if (!cancelled && id === latest) setCount(0); });
    };
    const listener: Listener = fetchCount;
    listeners.add(listener);
    fetchCount();
    const poll = setInterval(fetchCount, BADGE_POLL_MS);
    return () => { cancelled = true; listeners.delete(listener); clearInterval(poll); };
  }, [focusTick]);

  return count;
}

/** A badge is not live data; a minute-old count is fine and costs one small
 *  request per open screen per minute. */
const BADGE_POLL_MS = 60_000;
