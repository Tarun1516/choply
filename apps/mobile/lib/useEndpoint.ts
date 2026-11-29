import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@/lib/api';

type Loadable<T> = { data: T | null; loading: boolean; error: string | null; retry: () => void; setData: (v: T | null) => void };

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
  return { data, loading, error, retry, setData };
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiClientError) return e.message;
  return 'Something went wrong. Please try again.';
}
