// A4 — Vault migration, docs/10 §2.8 client-only flow (supersedes the old
// server-side bulk re-seal, which required sending the unwrapped DEK to the
// API/worker — see adr/0014).
//
// Flow:
//   1. buildMigrationPayload(umkB64) → ensures a DEK exists (SecureStore),
//      wraps it under the UMK, and (dek, wrappedDek) stay ON-DEVICE.
//   2. beginClientMigration(wrappedDek) → POST /me/vault/migrate with the
//      WRAPPED DEK ONLY. Server replies with the owned plaintext work list.
//   3. For each recipe: fetch plaintext, sealRecipeBody() locally, upload via
//      POST /recipes/:id/finalize-encryption (ciphertext + wrapped RCK only).
//   4. Re-running the loop is safe: finalized recipes drop off the work list,
//      and a recipe sealed meanwhile is an idempotent no-op on the server.
//
// The server NEVER receives: UMK, DEK plaintext, recovery phrase, or any raw
// key material. Callbacks let the Settings screen render progress + resumability.

import * as Crypto from './crypto';

export function vaultUmkStorageKey(accountId: string): string {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(accountId)) {
    throw new Error('Verified account ID required for vault storage');
  }
  return `choply.vault.${accountId}.umk`;
}

/** Load only the authenticated account's UMK. Never adopt legacy global keys. */
export async function loadMigrationPayload(deps?: {
  api: { get: <T>(path: string) => Promise<T> };
  secureStore: { getItemAsync(key: string): Promise<string | null> };
}): Promise<MigrationPayload | null> {
  const resolved = deps ?? { api: (await import('./client')).api, secureStore: await import('expo-secure-store') };
  const account = await resolved.api.get<{ id: string }>('/me');
  const umk = await resolved.secureStore.getItemAsync(vaultUmkStorageKey(account.id));
  if (!umk) return null;
  const key = await resolveAccountDek(umk, { api: resolved.api });
  return { dekB64: key.dekB64, wrappedDekB64: key.wrappedDekB64, algorithm: 'aes-256-gcm' };
}

/**
 * Fresh-device recovery (docs/10 §2.7): fetch the opaque backup (hex salt +
 * wrapped UMK + wrapped identity prikey) from GET /me/keys, derive the KEK and
 * HMAC proof locally, prove phrase knowledge via /me/keys/recovery-check,
 * unwrap the UMK locally and persist it ONLY under this account's scoped key.
 * The DEK is resolved from the stored envelope — never minted fresh, so any
 * already-sealed ciphertext stays decryptable. Only HMAC(KEK, …) crosses the
 * seam; the phrase, KEK and UMK never leave the device.
 */
export async function restoreVault(
  phrase: string[],
  deps?: {
    api: { get: <T>(path: string) => Promise<T>; post: <T>(path: string, body: unknown) => Promise<T> };
    secureStore: { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> };
  },
): Promise<MigrationPayload | null> {
  const resolved = deps ?? {
    api: (await import('./client')).api,
    secureStore: await import('expo-secure-store').catch(() => null),
  };
  const api = resolved.api;
  const secureStore = resolved.secureStore;
  if (!secureStore) throw new Error('Secure storage unavailable for vault recovery');

  const account = await api.get<{ id: string }>('/me');
  const backupMeta = await api.get<{ hasBackup: boolean; salt: string | null; dekWrappedB64: string | null }>('/me/keys');
  if (!backupMeta.hasBackup || !backupMeta.salt) throw new Error('No vault backup on this account to recover');

  // The API publishes bytea as ASCII HEX (apps/api/src/routes/me.ts `wireHex`).
  // `deriveKek` takes a BASE64 salt — passing hex directly silently derives a
  // wrong KEK, so the HMAC proof below never matches and recovery fails with a
  // misleading "phrase mismatch". Convert here (mirrors restoreFromPhrase).
  const hexToB64 = (hex: string): string => {
    if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
      throw new Error('Vault salt is not hex-encoded wire text');
    }
    const bytes = Uint8Array.from(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
    let bin = '';
    for (const byte of bytes) bin += String.fromCharCode(byte);
    return btoa(bin);
  };

  const kek = await Crypto.deriveKek(phrase.join(''), hexToB64(backupMeta.salt));
  const proof = Crypto.toHex(await Crypto.hmacSha256(kek, 'choply-recovery-check'));
  const backup = await api.post<{
    verified: boolean; salt: string; wrappedUmk: string; wrappedIdentityPrivkey: string; dekWrappedB64: string | null; version: number;
  }>('/me/keys/recovery-check', { proof });
  const restored = await Crypto.restoreFromPhrase(phrase, {
    salt: backup.salt, wrappedUmk: backup.wrappedUmk, wrappedIdentityPrivkey: backup.wrappedIdentityPrivkey, version: backup.version,
  });
  await secureStore.setItemAsync(vaultUmkStorageKey(account.id), restored.umkB64);
  const key = await resolveAccountDek(restored.umkB64, { api: { get: api.get }, secureStore });
  return { dekB64: key.dekB64, wrappedDekB64: key.wrappedDekB64, algorithm: 'aes-256-gcm' };
}

export interface MigrationPayload {
  dekB64: string;
  wrappedDekB64: string;
  algorithm: string;
}

export interface MigrateWorkItem {
  id: string;
  title: string | null;
}

export interface MigrateStartResponse {
  recipes: MigrateWorkItem[];
  algorithm: string;
}

export interface MigratorDeps {
  /** Authenticated fetch wrapper (ApiClient). */
  api: {
    post: <T>(path: string, body: unknown, idempotencyKey?: string) => Promise<T>;
    get: <T>(path: string) => Promise<T>;
  };
  /** Persisted DEK (already unwrapped — never leaves the device). */
  dekB64: string;
  /** DEK wrapped under the user's UMK (safe to upload — opaque ciphertext). */
  wrappedDekB64: string;
  /** Called after every recipe attempt for UI progress. */
  onProgress?: (progress: MigrationProgress) => void;
}

export interface MigrationProgress {
  total: number;
  sealed: number;
  failed: number;
  lastError?: string;
}

/**
 * Resolve the account DEK without global state. Pure DI — no module imports, so
 * the module graph stays free of native shims (vite/SSR cannot parse them).
 *  1. fetch the authenticated account's persisted envelope (fail on errors);
 *  2. unwrap and reuse its exact bytes, regardless of any cached device key;
 *  3. only mint a fresh DEK if the successful response has no envelope.
 * Local storage account scoping remains a separate unfinished requirement.
 * AES-GCM envelopes are non-deterministic, so a recovered DEK is never re-wrapped
 * into a "new" blob that could silently diverge from the stored one.
 */
export async function resolveAccountDek(
  umkB64: string,
  opts: {
    api: { get: <T>(path: string) => Promise<T> };
    secureStore?: { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> };
  },
): Promise<{ dekB64: string; wrappedDekB64: string; source: 'restored' | 'fresh' }> {
  // The authenticated backup is authoritative. Network/auth failure must not
  // be mistaken for an absent backup, and a cached key must never cause a new
  // non-deterministic envelope to replace the stored one on resume.
  const backup = await opts.api.get<{ dekWrappedB64: string | null }>('/me/keys');
  if (backup.dekWrappedB64) {
    const restored = await Crypto.unwrapDek(backup.dekWrappedB64, umkB64);
    return { dekB64: restored, wrappedDekB64: backup.dekWrappedB64, source: 'restored' };
  }
  const fresh = Crypto.generateDek();
  return { dekB64: fresh, wrappedDekB64: await Crypto.wrapDekWithUmk(fresh, umkB64), source: 'fresh' };
}

/**
 * Build the wrapped-DEK payload. The UNWRAPPED dekB64 returned here stays in
 * memory / SecureStore only — callers must never POST it (the server schema
 * rejects it with 400). Injection keeps the native-secure-store graph out of
 * this module; callers (endpoints.ts / settings screens) supply the real ones.
 */
export async function buildMigrationPayload(
  umkB64: string,
  opts?: {
    api: { get: <T>(path: string) => Promise<T> };
    secureStore: { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> };
  },
): Promise<MigrationPayload | null> {
  if (!umkB64) return null;
  if (opts) {
    const resolved = await resolveAccountDek(umkB64, opts);
    return { dekB64: resolved.dekB64, wrappedDekB64: resolved.wrappedDekB64, algorithm: 'aes-256-gcm' };
  }
  // Runtime path (device): resolve the real ApiClient + SecureStore lazily so
  // this module keeps no static native-shim imports (vite/SSR cannot parse them).
  const [{ api }, SecureStore] = await Promise.all([
    import('./client'),
    import('expo-secure-store').catch(() => null),
  ]);
  if (!SecureStore) return null;
  const resolved = await resolveAccountDek(umkB64, { api, secureStore: SecureStore });
  return { dekB64: resolved.dekB64, wrappedDekB64: resolved.wrappedDekB64, algorithm: 'aes-256-gcm' };
}

/**
 * Run the client-side migration loop. Returns the final progress. Throws only
 * when the work list itself can't be fetched (auth/plan errors surface to the
 * caller); per-recipe failures are counted and the loop continues, so the run
 * is resumable — the next call refetches the remaining work list.
 */
export async function runVaultMigration(
  deps: MigratorDeps,
  onProgress?: (progress: MigrationProgress) => void,
): Promise<MigrationProgress> {
  const start = await deps.api.post<MigrateStartResponse>(
    '/me/vault/migrate',
    { dekWrappedB64: deps.wrappedDekB64, algorithm: 'aes-256-gcm' },
    `vault-migrate-${Date.now()}`,
  );
  const progress: MigrationProgress = { total: start.recipes.length, sealed: 0, failed: 0 };
  for (const item of start.recipes) {
    try {
      // Full-archive migration (docs/10 §2.8 step 2): fetch the read-only
      // snapshot (body + children + every historical version) plus its
      // concurrency token, seal the WHOLE snapshot into one ciphertext archive
      // with a fresh recipe key, and commit via /finalize-archive. The server
      // rejects 409 if the plaintext changed since the snapshot was taken.
      const snapshot = await deps.api.get<Record<string, unknown>>(`/recipes/${item.id}/migration-snapshot`);
      const token = String(snapshot.token ?? '');
      const { bodyCiphertextB64, rckB64, wrappedRckB64 } = await Crypto.sealRecipeBody(JSON.stringify(snapshot), deps.dekB64);
      // changes.md §8 — the title gets its own sealed copy so a finalized
      // recipe keeps a decryptable title after the plaintext column is wiped.
      // The raw RCK stays in memory; only ciphertext leaves the device.
      const snapshotTitle = (snapshot.recipe as { title?: unknown } | null | undefined)?.title;
      const titleCiphertextB64 =
        typeof snapshotTitle === 'string' && snapshotTitle.length > 0
          ? await Crypto.encryptWithRck(snapshotTitle, rckB64)
          : undefined;
      await deps.api.post(`/recipes/${item.id}/finalize-archive`, {
        archiveCiphertextB64: bodyCiphertextB64,
        wrappedArchiveKeyB64: wrappedRckB64,
        // Wrapped DEK accompanies the envelope so a new install can recover.
        dekWrappedB64: deps.wrappedDekB64,
        token,
        ...(titleCiphertextB64 ? { titleCiphertextB64 } : {}),
      });
      progress.sealed += 1;
    } catch (e) {
      progress.failed += 1;
      progress.lastError = e instanceof Error ? e.message : String(e);
    }
    onProgress?.({ ...progress });
  }
  return progress;
}
