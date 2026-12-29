// Cross-platform key/value persistence (F9 offline + web E2E).
// Native: expo-secure-store (Keychain/Keystore). Web: expo-secure-store
// ships an empty stub (ExpoSecureStore.web.js = {}), so getItemAsync would
// throw and every caller would silently fall back to in-memory — meaning
// nothing (locale, voice toggle) survives a reload on web. localStorage
// fills that gap. All operations degrade to in-memory-never-throw.
// Web detection without importing react-native (a static RN import breaks
// the vitest SSR transform — RN source contains Flow `import typeof`
// syntax. Hermes/JSC have no `document`; browsers always do.
function isWeb(): boolean {
  try {
    return typeof document !== 'undefined' && typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
}

const mem = new Map<string, string>();

function webStore(): Storage | null {
  try {
    if (!isWeb()) return null;
    // Probe: throws in some privacy modes.
    localStorage.getItem('__uneats_probe__');
    return localStorage;
  } catch {
    return null;
  }
}

async function nativeStore(): Promise<{
  getItemAsync(k: string): Promise<string | null>;
  setItemAsync(k: string, v: string): Promise<void>;
  deleteItemAsync(k: string): Promise<void>;
} | null> {
  try {
    const SS = (await import('expo-secure-store').catch(() => null)) as {
      getItemAsync?: (k: string) => Promise<string | null>;
      setItemAsync?: (k: string, v: string) => Promise<void>;
      deleteItemAsync?: (k: string) => Promise<void>;
    } | null;
    if (SS?.getItemAsync && SS?.setItemAsync && SS?.deleteItemAsync) return SS as {
      getItemAsync(k: string): Promise<string | null>;
      setItemAsync(k: string, v: string): Promise<void>;
      deleteItemAsync(k: string): Promise<void>;
    };
    return null;
  } catch {
    return null;
  }
}

export async function storageGet(key: string): Promise<string | null> {
  const web = webStore();
  if (web) {
    try {
      return web.getItem(key);
    } catch {
      return mem.get(key) ?? null;
    }
  }
  const native = await nativeStore();
  if (native) {
    try {
      return await native.getItemAsync(key);
    } catch {
      return mem.get(key) ?? null;
    }
  }
  return mem.get(key) ?? null;
}

export async function storageSet(key: string, value: string): Promise<void> {
  mem.set(key, value);
  const web = webStore();
  if (web) {
    try {
      web.setItem(key, value);
    } catch {
      /* private mode — mem fallback already set */
    }
    return;
  }
  const native = await nativeStore();
  if (native) {
    try {
      await native.setItemAsync(key, value);
    } catch {
      /* mem fallback already set */
    }
  }
}

export async function storageDelete(key: string): Promise<void> {
  mem.delete(key);
  const web = webStore();
  if (web) {
    try {
      web.removeItem(key);
    } catch {
      /* ignore */
    }
    return;
  }
  const native = await nativeStore();
  if (native) {
    try {
      await native.deleteItemAsync(key);
    } catch {
      /* ignore */
    }
  }
}

/** Every known key with this prefix. Native uses SecureStore's key listing;
 *  web uses localStorage; the in-memory fallback is always included so tests
 *  and degraded environments see a consistent view. */
export async function storageKeysWithPrefix(prefix: string): Promise<string[]> {
  const out = new Set<string>();
  for (const k of mem.keys()) if (k.startsWith(prefix)) out.add(k);
  const web = webStore();
  if (web) {
    try {
      for (let i = 0; i < web.length; i++) {
        const k = web.key(i);
        if (k && k.startsWith(prefix)) out.add(k);
      }
    } catch {
      /* private mode */
    }
    return [...out];
  }
  const native = await nativeStore();
  const list = (native as unknown as { getAllKeysAsync?: () => Promise<string[]> } | null)?.getAllKeysAsync;
  if (native && typeof list === 'function') {
    try {
      for (const k of await list.call(native)) if (k.startsWith(prefix)) out.add(k);
    } catch {
      /* key listing unavailable */
    }
  }
  return [...out];
}

/** Remove every account-scoped cache and queued mutation. Locale, theme and
 *  onboarding flags are deliberately NOT in this list — they are device
 *  preferences, not account data. */
export async function clearAccountScopedStorage(): Promise<void> {
  const exact = [
    'uneats.offline.writes',
    'uneats.offline.shares',
    'uneats.offline.recipes',
    'uneats.lww.queue',
    'uneats.analytics.queue',
    'uneats.activeWorkspaceId',
    'uneats.lastActiveAt',
  ];
  for (const k of exact) await storageDelete(k);
  for (const prefix of ['uneats.offlineCache.', 'uneats.offline.recipe.', 'uneats.cache.', 'uneats.lww.']) {
    for (const k of await storageKeysWithPrefix(prefix)) await storageDelete(k);
  }
}
