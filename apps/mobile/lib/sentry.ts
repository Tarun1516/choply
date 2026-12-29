// Crash reporting (T010, API spec §1.4 request-id correlation). With
// EXPO_PUBLIC_SENTRY_DSN set, JavaScript errors, unhandled rejections and
// native crashes are reported, each tagged with the API's X-Request-Id so a
// mobile stack trace joins to the server log line. Without a DSN the SDK is
// never loaded and every export does nothing.
import type { ComponentType } from 'react';
import { scrubEvent } from '@uneats/shared';

type SentryLike = {
  init(options: Record<string, unknown>): void;
  wrap(component: ComponentType<any>): ComponentType<any>;
  setTag(key: string, value: string): void;
  setUser(user: { id: string } | null): void;
  captureException(err: unknown): void;
};

let sentry: SentryLike | null = null;
let lastRequestId: string | null = null;

/** Call before the first render, so a crash during startup is caught. */
export function initSentry(): void {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN?.trim();
  if (!dsn || sentry) return;
  try {
    // Required here, not imported at the top, so nothing loads without a DSN.
    const sdk = require('@sentry/react-native') as SentryLike;
    sdk.init({
      dsn,
      environment: process.env.EXPO_PUBLIC_ENV || (__DEV__ ? 'development' : 'production'),
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend: scrubEvent,
      beforeSendTransaction: scrubEvent,
      beforeBreadcrumb: scrubEvent,
    });
    if (lastRequestId) sdk.setTag('request_id', lastRequestId);
    sentry = sdk;
  } catch {
    sentry = null; // SDK unavailable in this build: run without reporting
  }
}

/** The root component, instrumented for app-start and touch breadcrumbs. */
export function withSentry<P extends object>(Root: ComponentType<P>): ComponentType<P> {
  return sentry ? (sentry.wrap(Root) as ComponentType<P>) : Root;
}

/** Correlate crashes with API calls: call after every response read. */
export function tagRequestId(id: string | null) {
  lastRequestId = id;
  sentry?.setTag('request_id', id ?? 'none');
}

/** Which account hit the error. The id only: no name or email leaves the app. */
export function setSentryUser(id: string | null) {
  sentry?.setUser(id ? { id } : null);
}

export function captureException(err: unknown) {
  sentry?.captureException(err);
}
