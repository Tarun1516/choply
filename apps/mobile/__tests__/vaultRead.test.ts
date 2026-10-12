// Vault READ path (P0-7 / FR-6.3).
//
// `POST /recipes/:id/finalize-archive` correctly wipes the plaintext columns
// and stores the ciphertext + a wrapped-RCK envelope. Before lib/vaultRead.ts
// existed nothing in the app ever decrypted those blobs, so a migrated recipe
// rendered as an empty ingredient list — the vault "protected" the recipe by
// making it unreadable to its owner.
//
// These tests drive the real crypto primitives (no module mocks) and assert
// that a sealed recipe round-trips back to its plaintext body on-device.
import { describe, it, expect, vi } from 'vitest';
import { sealRecipeBody, generateDek, wrapDekWithUmk } from '../lib/crypto';
import { readVaultRecipe, withVaultDecrypted, isVaultEncrypted, type VaultDeps } from '../lib/vaultRead';

const ACCOUNT_ID = '11111111-2222-3333-4444-555555555555';

const BODY = {
  title: 'Palak Paneer',
  description: 'Spinach and paneer in a warm gravy.',
  tags: ['north-indian', 'quick'],
  dietTags: ['vegetarian'],
  cuisine: 'Indian',
  course: 'dinner',
  servings: 4,
  ingredients: [
    { name: 'Paneer', quantity: 200, unit: 'g' },
    { name: 'Spinach', quantity: 300, unit: 'g' },
  ],
  steps: [
    { position: 1, text: 'Blend the spinach.' },
    { position: 2, text: 'Fry the paneer until golden.' },
  ],
};

/** Seal a body under a DEK, exactly as the migration job does on-device. */
async function sealUnder(dekB64: string) {
  return sealRecipeBody(JSON.stringify(BODY), dekB64);
}

/** In-memory SecureStore + ApiClient stand-ins. */
function makeDeps(opts: { umk?: string | null; dekWrappedB64?: string | null } = {}): VaultDeps {
  const store = new Map<string, string>();
  if (opts.umk) store.set(`choply.vault.${ACCOUNT_ID}.umk`, opts.umk);
  return {
    api: {
      get: (async (path: string) => {
        if (path === '/me') return { id: ACCOUNT_ID };
        if (path === '/me/keys') return { dekWrappedB64: opts.dekWrappedB64 ?? null };
        throw new Error(`unexpected GET ${path}`);
      }) as VaultDeps['api']['get'],
    },
    secureStore: {
      getItemAsync: async (k: string) => store.get(k) ?? null,
      setItemAsync: async (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };
}

describe('seal → read round-trip (the vault must not destroy the recipe)', () => {
  it('decrypts a sealed body back to its exact plaintext on-device', async () => {
    const dek = generateDek();
    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(dek);

    const res = await readVaultRecipe(
      { id: 'r1', bodyCiphertextB64, wrappedRckB64 },
      makeDeps(),
      dek,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.title).toBe('Palak Paneer');
    expect(res.body.ingredients).toHaveLength(2);
    expect(res.body.steps).toHaveLength(2);
    expect(res.body.tags).toEqual(['north-indian', 'quick']);
    expect(res.body.cuisine).toBe('Indian');
  });

  it('withVaultDecrypted merges plaintext back onto the API read model', async () => {
    const dek = generateDek();
    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(dek);

    const { recipe, vault } = await withVaultDecrypted(
      {
        id: 'r1',
        title: '',
        ingredients: [],
        steps: [],
        dietTags: [] as string[],
        tags: [] as string[],
        bodyCiphertextB64,
        wrappedRckB64,
        vaultEncrypted: true,
      },
      makeDeps(),
      dek,
    );

    expect(vault?.ok).toBe(true);
    expect(recipe.title).toBe('Palak Paneer');
    expect(recipe.ingredients).toHaveLength(2);
    expect(recipe.steps).toHaveLength(2);
    expect(recipe.dietTags).toEqual(['vegetarian']);
  });

  it('leaves a non-vault recipe untouched and skips decryption entirely', async () => {
    const get = vi.fn();
    const deps = { api: { get } as never, secureStore: { getItemAsync: async () => null, setItemAsync: async () => {} } };
    const recipe = { id: 'r1', title: 'Plain', ingredients: [], steps: [], vaultEncrypted: false };
    const out = await withVaultDecrypted(recipe, deps);
    expect(out.vault).toBeNull();
    expect(out.recipe).toBe(recipe);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('vault read failure modes are explicit, never a silent blank recipe', () => {
  it('reports no_umk when the device holds no key material', async () => {
    const dek = generateDek();
    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(dek);
    const res = await readVaultRecipe({ id: 'r1', bodyCiphertextB64, wrappedRckB64 }, makeDeps({ umk: null }));
    expect(res).toEqual({ ok: false, reason: 'no_umk' });
  });

  it('reports no_envelope when the caller holds no wrapped RCK', async () => {
    const res = await readVaultRecipe({ id: 'r1', bodyCiphertextB64: 'AAAA' }, makeDeps());
    expect(res).toEqual({ ok: false, reason: 'no_envelope' });
  });

  it('reports vault_disabled when there is no ciphertext at all', async () => {
    const res = await readVaultRecipe({ id: 'r1' }, makeDeps());
    expect(res).toEqual({ ok: false, reason: 'vault_disabled' });
  });

  it('reports corrupt (not a throw) when the ciphertext fails AEAD auth', async () => {
    const dek = generateDek();
    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(dek);
    const tampered = bodyCiphertextB64.slice(0, -6) + 'AAAAAA';
    const res = await readVaultRecipe({ id: 'r1', bodyCiphertextB64: tampered, wrappedRckB64 }, makeDeps(), dek);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe('corrupt');
  });

  it('reports corrupt when the DEK does not match the sealed body', async () => {
    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(generateDek());
    const wrongDek = generateDek();
    const res = await readVaultRecipe({ id: 'r1', bodyCiphertextB64, wrappedRckB64 }, makeDeps(), wrongDek);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe('corrupt');
  });
});

describe('DEK resolution from the on-device UMK', () => {
  it('unwraps the stored DEK envelope rather than minting a fresh one', async () => {
    const dek = generateDek();
    const umk = generateDek();
    const wrappedDek = await wrapDekWithUmk(dek, umk);

    const { bodyCiphertextB64, wrappedRckB64 } = await sealUnder(dek);
    const deps = makeDeps({ umk, dekWrappedB64: wrappedDek });

    // No DEK passed in — it must be resolved from UMK + /me/keys.
    const res = await readVaultRecipe({ id: 'r1', bodyCiphertextB64, wrappedRckB64 }, deps);
    expect(res.ok).toBe(true);
  });
});

describe('isVaultEncrypted', () => {
  it('detects a sealed recipe by flag or by ciphertext presence', () => {
    expect(isVaultEncrypted({ vaultEncrypted: true })).toBe(true);
    expect(isVaultEncrypted({ bodyCiphertextB64: 'AAAA' })).toBe(true);
    expect(isVaultEncrypted({ vaultEncrypted: false })).toBe(false);
    expect(isVaultEncrypted({})).toBe(false);
  });
});