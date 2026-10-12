// Crash reporting (T010, API spec §1.4 request-id correlation). Sentry is an
// optional native dependency: when @sentry/react-native is present we init it
// with EXPO_PUBLIC_SENTRY_DSN and tag every crash/report with the API's
// X-Request-Id so a mobile stack trace joins to the server log line.
type SentryLike = {
  init(options: { dsn: string; tracesSampleRate?: number; environment?: string }): boolean;
  setTag(key: string, value: string): void;
  captureException(err: unknown): void;
};

let sentry: SentryLike | null = null;
let lastRequestId: string | null = null;

export function initSentry(): void {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn) return; // no DSN configured — stay a no-op (dev builds)
  import('@sentry/react-native' as string)
    .then((mod) => {
      const S = (mod.default ?? mod) as unknown as SentryLike;
      S.init({
        dsn,
        tracesSampleRate: 0.1,
        environment: process.env.EXPO_PUBLIC_ENV ?? 'development',
      });
      sentry = S;
      if (lastRequestId) sentry.setTag('request_id', lastRequestId);
    })
    .catch(() => {
      sentry = null; // native module missing (Expo Go) — degrade quietly
    });
}

/** Correlate crashes with API calls: call after every response read. */
export function tagRequestId(id: string | null) {
  lastRequestId = id;
  sentry?.setTag('request_id', id ?? 'none');
}

export function captureException(err: unknown) {
  if (sentry) sentry.captureException(err);
}
