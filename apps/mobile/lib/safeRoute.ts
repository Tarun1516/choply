// Push payloads are attacker-influenced (anyone holding the Expo push token,
// or a compromised sender, controls `data`). Navigation must never accept an
// arbitrary scheme, an external URL, or a scheme-relative `//host` path.
const SAFE_ROUTE =
  /^\/(recipe|calendar|pantry|shopping|inbox|agents|settings|library|community|partner|workspaces)(\/[A-Za-z0-9_-]+)*$/;

/** Return the route only when it is a same-app, allowlisted path. */
export function safeNotificationRoute(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 200) return null;
  return SAFE_ROUTE.test(value) ? value : null;
}
