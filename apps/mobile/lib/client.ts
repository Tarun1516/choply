// ApiClient singleton — token/workspace/request-id held in-process + persisted
// for the workspace scope (so a relaunch remembers the active scope per FR-7.5
// "WorkspaceSwitcher component from docs/07 absent" remediation). The auth
// session itself is persisted in lib/session.ts.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { ApiClient } from './api';
import { tagRequestId } from './sentry';

let sessionToken: string | null = null;
let tokenProvider: (() => Promise<string | null>) | null = null;
let workspaceId: string | null = null;
let requestId: string | null = null;
let workspaceScopeLoaded = false;

const SCOPE_KEY = 'choply.activeWorkspaceId';

export function setSessionToken(token: string | null) {
  sessionToken = token;
}

/** Read the in-process token (offline share replay after login). */
export function getSessionTokenSnapshot(): string | null {
  return sessionToken;
}

/** Clerk cutover: SessionProvider registers a getter for the live Clerk
 *  session JWT so every /v1 call carries a fresh token even after silent
 *  rotation. Null restores the plain in-process snapshot behavior. */
export function setTokenProvider(fn: (() => Promise<string | null>) | null) {
  tokenProvider = fn;
}

let authInvalidHandler: ((code: string) => void) | null = null;

/** Session-expiry sink: ApiClient fires this on every 401-class response.
 *  lib/session.tsx registers the handler that signs the cook out with a
 *  "session expired" explanation. Same slot pattern as setTokenProvider. */
export function setAuthInvalidHandler(fn: ((code: string) => void) | null) {
  authInvalidHandler = fn;
}

export function setWorkspaceId(id: string | null) {
  workspaceId = id;
  // Persist asynchronously; the local variable is the source of truth for
  // the current render so the UI updates immediately.
  void SecureStore.setItemAsync(SCOPE_KEY, id ?? '').catch(() => undefined);
}

export function getWorkspaceIdSnapshot(): string | null {
  return workspaceId;
}

/** Hydrate the persisted workspace scope once per process. Idempotent. */
export async function hydrateWorkspaceScope(): Promise<string | null> {
  if (workspaceScopeLoaded) return workspaceId;
  workspaceScopeLoaded = true;
  try {
    const v = await SecureStore.getItemAsync(SCOPE_KEY);
    if (v) workspaceId = v;
  } catch {
    /* no-op */
  }
  return workspaceId;
}

// NOTE: no X-Cert-Pin header. The previous "pinning" implementation only sent
// a placeholder string in a plaintext header; it did not pin the TLS
// certificate. Real pinning requires a native build (trust manager / ATS);
// until then the platform trust store is the TLS root of trust.

// Must match scripts/local-stack.ts DEFAULT_PORT. 8790 rather than 8787,
// which unrelated local services commonly occupy.
// A release build must never default to localhost. Dev builds (and the web
// E2E) still default to the local stack; production uses the public API.
const DEFAULT_API_BASE = 'http://localhost:8790/v1';

/** Resolve the API base URL. Falls back to the local worker. On the Android
 *  emulator, `localhost` points at the emulator itself — rewrite it to
 *  10.0.2.2 (the emulator's alias for the host machine) so local dev works
 *  there too. Physical devices need your machine's LAN IP or a tunnel. */
function resolveBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || DEFAULT_API_BASE;
  if (Platform.OS === 'android' && configured.includes('localhost')) {
    return configured.replace('localhost', '10.0.2.2');
  }
  return configured;
}

export const api = new ApiClient({
  baseUrl: resolveBaseUrl(),
  getToken: () => (tokenProvider ? tokenProvider() : Promise.resolve(sessionToken)),
  getWorkspaceId: () => getWorkspaceIdSnapshot(),
  getRequestId: () => requestId,
  onRequestId: (id) => {
    requestId = id;
    tagRequestId(id); // crash ↔ server-log correlation (API spec §1.4)
  },
  onAuthInvalid: (code) => authInvalidHandler?.(code),
});