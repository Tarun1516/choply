// How a failure is phrased to the cook.
//
// Lives apart from useEndpoint.ts so it is testable without the React Native
// module graph (useEndpoint imports the API client through the `@/` alias,
// which the plain vitest project cannot resolve).
import { ApiClientError } from './api';
import { isOfflineError } from './offline';

export function errorMessage(e: unknown): string {
  if (e instanceof ApiClientError) return e.message;
  if (isOfflineError(e)) {
    // Name the backend when it is configured: "offline" is misleading when the
    // device has network but the app points at a port nothing serves (the
    // local stack defaults to :8790), which reads as "app not connected".
    const base = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
    return base
      ? `Can't reach the Choply backend at ${base}. Is the local stack running? Check your connection and try again.`
      : 'You are offline. Check your connection and try again.';
  }
  // A real Error already says what happened ("Chat quota reached", a timeout,
  // a storage failure). Collapsing every one of them into "Something went
  // wrong" hid the one line the cook needed to act on.
  if (e instanceof Error && e.message.trim()) return e.message;
  return 'Something went wrong. Please try again.';
}
