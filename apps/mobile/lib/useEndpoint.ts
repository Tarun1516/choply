import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@/lib/api';
import { cachedRead, isOfflineError, readCache } from '@/lib/offline';

type Loadable<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  /** True when the current `data` came from the on-device cache (FR-1.8). */
  stale: boolean;
  /** Epoch ms of the cached snapshot when `stale`. */
  cachedAt: number | null;
  retry: () => void;
  setData: (v: T | null) => void;
};

/**
 * Minimal data hook for backend-driven screens. Keeps real errors visible —
 * screens no longer swallow failures into fake empty states. `load` must be
 * stable (useCallback) or pass a dependency key.
 */
export function useEndpoint<T>(load: () => Promise<T>, deps: unknown[] = []): Loadable<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.resolve()
      .then(load)
      .then((v) => { if (!cancelled && mounted.current) setData(v); })
      .catch((e) => {
        if (cancelled || !mounted.current) return;
        setError(e instanceof ApiClientError ? e.message : 'Could not load this data. Check your connection.');
      })
      .finally(() => { if (!cancelled && mounted.current) setLoading(false); });
    return () => { cancelled = true; };
    // load is deliberately not a dependency: callers pass a stable callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, ...deps]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { data, loading, error, retry, setData, stale: false, cachedAt: null };
}

/**
 * Offline-aware variant (FR-1.8). On a network failure it serves the last
 * successful snapshot from the on-device cache and flags it `stale`, so the
 * screen can render real data with an "Offline — showing saved copy" banner
 * instead of an empty error state. Auth/validation errors still surface.
 *
 * `key` namespaces the cache entry; it must include every filter that changes
 * the result (e.g. `library:${diet}:${sort}`) so a cached unfiltered list is
 * never shown under an active filter.
 */
export function useOfflineEndpoint<T>(
  key: string,
  load: () => Promise<T>,
  deps: unknown[] = [],
): Loadable<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Render the cached snapshot immediately (before the network resolves) so an
  // offline launch shows content instantly rather than a spinner.
  useEffect(() => {
    let cancelled = false;
    void readCache<T>(key).then((entry) => {
      if (cancelled || !mounted.current || !entry) return;
      setData((prev) => (prev === null ? entry.data : prev));
      setCachedAt(entry.at);
    });
    return () => { cancelled = true; };
  }, [key]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.resolve()
      .then(() => cachedRead(key, load))
      .then((res) => {
        if (cancelled || !mounted.current) return;
        setData(res.data);
        setStale(res.fromCache);
        setCachedAt(res.cachedAt ?? null);
      })
      .catch((e) => {
        if (cancelled || !mounted.current) return;
        if (isOfflineError(e)) {
          // No cache either: keep whatever we have and explain, rather than
          // claiming a hard error the user can't act on.
          setError('You are offline and there is no saved copy yet.');
        } else {
          setError(e instanceof ApiClientError ? e.message : 'Could not load this data. Check your connection.');
        }
      })
      .finally(() => { if (!cancelled && mounted.current) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce, ...deps]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { data, loading, error, retry, setData, stale, cachedAt };
}

// The phrasing of a failure lives in ./errorMessage (alias-free so it is
// testable); re-exported here because every screen already imports it from
// this hook module.
export { errorMessage } from './errorMessage';
