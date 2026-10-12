// ApiClient singleton — token/workspace/request-id held in-process + persisted
// for the workspace scope (so a relaunch remembers the active scope per FR-7.5
// "WorkspaceSwitcher component from docs/07 absent" remediation). The auth
// session itself is persisted in lib/session.ts.
import * as SecureStore from 'expo-secure-store';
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

export const api = new ApiClient({
  baseUrl: process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1',
  getToken: () => (tokenProvider ? tokenProvider() : Promise.resolve(sessionToken)),
  getWorkspaceId: () => getWorkspaceIdSnapshot(),
  getRequestId: () => requestId,
  onRequestId: (id) => {
    requestId = id;
    tagRequestId(id); // crash ↔ server-log correlation (API spec §1.4)
  },
});