// Vault READ path (docs/10 §2.2 / §2.8).
//
// A vault-enabled recipe arrives from the API with NULL plaintext columns plus
// three opaque blobs: the body ciphertext, the title ciphertext, and the
// caller's wrapped-RCK envelope. The server never holds an unwrapped key, so
// this module is the only place that can turn them back into a recipe.
//
// Before this existed, `POST /recipes/:id/finalize-archive` correctly wiped the
// plaintext and stored the ciphertext — and the app then rendered the recipe as
// an empty ingredient list, because nothing ever decrypted it (P0-7).
//
// Chain:  wrappedRck → (unwrap under collection DEK) → RCK → (open body) → JSON
//         DEK       ← wrapped under the on-device UMK, recovered from /me/keys

import * as Crypto from './crypto';
import { resolveAccountDek, vaultUmkStorageKey } from './vaultMigration';

/** Plaintext shape stored inside a sealed recipe body. */
export interface VaultRecipeBody {
  title?: string;
  description?: string;
  notes?: string;
  tags?: string[];
  dietTags?: string[];
  cuisine?: string;
  course?: string;
  servings?: number;
  prepMinutes?: number;
  cookMinutes?: number;
  ingredients?: Array<{ name: string; quantity?: number | null; unit?: string | null; group?: string | null; optional?: boolean }>;
  steps?: Array<{ position?: number; text: string; timerMinutes?: number | null; mediaUrl?: string | null }>;
  [k: string]: unknown;
}

export interface VaultDeps {
  api: { get: <T>(path: string) => Promise<T> };
  secureStore: { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> };
}

/** Why a vault recipe could not be rendered, so the UI can say something useful. */
export type VaultReadFailure =
  | 'vault_disabled' // vault turned off / nothing stored yet
  | 'no_umk' // keys not provisioned on this device → needs recovery phrase
  | 'no_envelope' // caller holds no RCK envelope for this recipe
  | 'corrupt'; // ciphertext failed AEAD authentication

export type VaultReadResult =
  | { ok: true; body: VaultRecipeBody; title?: string }
  | { ok: false; reason: VaultReadFailure; message?: string };

/**
 * Normalize a full-archive vault snapshot (the shape the shipping migration
 * stores — `GET /recipes/:id/migration-snapshot` → `{recipe, ingredients,
 * steps, versions}` with Postgres row casing) into the `VaultRecipeBody` the
 * screens render. The migration sealed the WHOLE snapshot with one archive
 * key, so the sealed blob of a migrated recipe is a snapshot, not a body —
 * without this mapping every migrated recipe decrypted to an empty shell.
 * A body that is already `VaultRecipeBody`-shaped (feature-flag paths) is
 * returned untouched.
 */
export function snapshotToBody(parsed: unknown): VaultRecipeBody | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as { recipe?: unknown; ingredients?: unknown; steps?: unknown; versions?: unknown };
  if (!p.recipe || typeof p.recipe !== 'object') return null;
  const r = p.recipe as Record<string, unknown>;
  const rawBody = r.body;
  const bodyObj = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? (rawBody as Record<string, unknown>)
    : {};
  const num = (v: unknown): number | null => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
  const tags = (v: unknown): string[] | undefined =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string')
      : typeof v === 'string' && v.length > 0
        ? (() => { try { const t: unknown = JSON.parse(v); return Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : undefined; } catch { return undefined; } })()
        : undefined;
  const ingredients = Array.isArray(p.ingredients)
    ? (p.ingredients as Record<string, unknown>[]).map((i) => ({
        name: i.name !== null && i.name !== undefined ? String(i.name) : '',
        quantity: num(i.quantity),
        unit: i.unit !== null && i.unit !== undefined ? String(i.unit) : null,
        group: i.group_header !== null && i.group_header !== undefined ? String(i.group_header) : null,
        optional: false,
      }))
    : undefined;
  const steps = Array.isArray(p.steps)
    ? (p.steps as Record<string, unknown>[]).map((st) => ({
        position: num(st.step_order) ?? 1,
        text: st.text !== null && st.text !== undefined ? String(st.text) : '',
        timerMinutes: st.timer_seconds ? (num(st.timer_seconds) ?? 0) / 60 : null,
        mediaUrl: null as string | null,
      }))
    : undefined;
  return {
    title: str(r.title),
    description: str(bodyObj.description) ?? str(r.description),
    notes: str(bodyObj.notes) ?? str(r.notes),
    tags: tags(bodyObj.tags) ?? tags(r.tags),
    dietTags: tags(bodyObj.dietTags) ?? tags(r.diet_tags),
    cuisine: str(r.cuisine),
    course: str(r.course),
    servings: num(r.servings) ?? undefined,
    prepMinutes: num(r.prep_minutes) ?? undefined,
    cookMinutes: num(r.cook_minutes) ?? undefined,
    ...(ingredients !== undefined ? { ingredients } : {}),
    ...(steps !== undefined ? { steps } : {}),
    // Preserved so the edit screen can carry recipe history forward on a
    // re-seal (the versions array rides inside the sealed archive).
    ...(Array.isArray(p.versions) ? { versions: p.versions } : {}),
  };
}

/** True when the recipe needs the vault read path at all. */
export function isVaultEncrypted(recipe: { vaultEncrypted?: boolean; bodyCiphertextB64?: string | null }): boolean {
  return Boolean(recipe.vaultEncrypted) || Boolean(recipe.bodyCiphertextB64);
}

/**
 * Resolve the account DEK from the on-device UMK. Returns null when the device
 * holds no key material (fresh install / post-recovery), which the caller
 * surfaces as a "restore your recovery phrase" state rather than an error.
 */
export async function loadAccountDek(deps: VaultDeps): Promise<string | null> {
  const account = await deps.api.get<{ id: string }>('/me');
  const umk = await deps.secureStore.getItemAsync(vaultUmkStorageKey(account.id));
  if (!umk) return null;
  const key = await resolveAccountDek(umk, { api: deps.api, secureStore: deps.secureStore });
  return key.dekB64;
}

/**
 * Decrypt a vault recipe body into plaintext on-device.
 *
 * Never throws for expected conditions — every failure mode maps to a
 * `VaultReadFailure` so the screen can render an actionable state instead of
 * an empty recipe.
 */
export async function readVaultRecipe(
  recipe: {
    id: string;
    bodyCiphertextB64?: string | null;
    titleCiphertextB64?: string | null;
    wrappedRckB64?: string | null;
  },
  deps: VaultDeps,
  dekB64?: string | null,
): Promise<VaultReadResult> {
  if (!recipe.bodyCiphertextB64) return { ok: false, reason: 'vault_disabled' };
  if (!recipe.wrappedRckB64) return { ok: false, reason: 'no_envelope' };

  try {
    const dek = dekB64 ?? (await loadAccountDek(deps));
    if (!dek) return { ok: false, reason: 'no_umk' };

    const json = await Crypto.openRecipeBody(recipe.bodyCiphertextB64, recipe.wrappedRckB64, dek);
    // A migrated recipe seals the full snapshot (see snapshotToBody); a plain
    // recipe body seals the body only. Normalize whichever shape arrives.
    const body = snapshotToBody(JSON.parse(json)) ?? (JSON.parse(json) as VaultRecipeBody);

    // Title may be stored separately so push/calendar rows stay readable
    // without the key (docs/10 §2.9). Prefer the decrypted body, fall back to
    // decrypting the title blob.
    let title = typeof body.title === 'string' ? body.title : undefined;
    if (!title && recipe.titleCiphertextB64) {
      const rck = await Crypto.unwrapRck(recipe.wrappedRckB64, dek);
      title = await Crypto.decryptWithRck(recipe.titleCiphertextB64, rck).catch(() => undefined);
    }
    return { ok: true, body, title };
  } catch (e) {
    return { ok: false, reason: 'corrupt', message: e instanceof Error ? e.message : 'Decryption failed' };
  }
}

/**
 * Convenience for screens: decrypt when needed and merge over the plaintext
 * fields the API already returned, so callers can render one shape.
 */
export async function withVaultDecrypted<
  T extends {
    bodyCiphertextB64?: string | null;
    titleCiphertextB64?: string | null;
    wrappedRckB64?: string | null;
    vaultEncrypted?: boolean;
  },
>(recipe: T, deps: VaultDeps, dekB64?: string | null): Promise<{ recipe: T; vault: VaultReadResult | null }> {
  if (!isVaultEncrypted(recipe)) return { recipe, vault: null };
  const vault = await readVaultRecipe({ id: 'recipe', ...recipe }, deps, dekB64);
  if (!vault.ok) return { recipe, vault };
  const b = vault.body;
  return {
    recipe: {
      ...recipe,
      ...(vault.title !== undefined ? { title: vault.title } : {}),
      ...(b.description !== undefined ? { description: b.description } : {}),
      ...(b.notes !== undefined ? { notes: b.notes } : {}),
      ...(b.tags !== undefined ? { tags: b.tags } : {}),
      ...(b.dietTags !== undefined ? { dietTags: b.dietTags } : {}),
      ...(b.cuisine !== undefined ? { cuisine: b.cuisine } : {}),
      ...(b.course !== undefined ? { course: b.course } : {}),
      ...(b.servings !== undefined ? { servings: b.servings } : {}),
      ...(b.prepMinutes !== undefined ? { prepMinutes: b.prepMinutes } : {}),
      ...(b.cookMinutes !== undefined ? { cookMinutes: b.cookMinutes } : {}),
      ...(b.ingredients !== undefined ? { ingredients: b.ingredients } : {}),
      ...(b.steps !== undefined ? { steps: b.steps } : {}),
    } as T,
    vault,
  };
}