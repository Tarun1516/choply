// FR-1.8 offline reads (P1-16).
//
// The PRD requires "cached recipes (metadata + images) are viewable offline",
// but only the library LIST had a cache fallback. Opening a recipe always hit
// the network, so the most important screen was the one that failed offline.
//
// Also pins that `PowerSyncClient.connect()` is actually called: it existed,
// was implemented for both the real and stub clients, and had zero callers in
// the app, so the sync database was created and then never populated.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8');

const rootLayout = read('apps/mobile/app/_layout.tsx');
const recipeDetail = read('apps/mobile/app/recipe/[id].tsx');
const powersync = read('apps/mobile/lib/powersync.ts');
const session = read('apps/mobile/lib/session.tsx');

describe('PowerSync is connected at app boot', () => {
  it('_layout calls connect()', () => {
    expect(rootLayout).toMatch(/getPowerSync\(\)/);
    expect(rootLayout).toMatch(/await ps\.connect\(\)/);
  });

  it('the boot connect is best-effort — a driver failure cannot block the app', () => {
    // getPowerSync() degrades to the SecureStore stub, and the call is wrapped
    // so an offline-sync failure never takes down the root layout.
    expect(rootLayout).toMatch(/catch\s*\{[\s\S]{0,200}offline sync is best-effort/);
  });
});

describe('recipe detail has an offline fallback', () => {
  it('caches the plaintext detail on a successful load', () => {
    expect(recipeDetail).toMatch(/cacheRecipeDetail\(id, fetched\)/);
  });

  it('does not cache a vaulted recipe (it would persist plaintext in SecureStore)', () => {
    // The cache write must be guarded by the vault check.
    const idx = recipeDetail.indexOf('cacheRecipeDetail(id, fetched)');
    const guard = recipeDetail.slice(Math.max(0, idx - 260), idx);
    expect(guard).toMatch(/!isVaultEncrypted\(fetched\)/);
  });

  it('falls back to the cached copy when the network fails', () => {
    expect(recipeDetail).toMatch(/getCachedRecipeDetail<RecipeDetail>\(id\)/);
    expect(recipeDetail).toMatch(/setError\(t\('recipe\.offlineCached'\)\)/);
  });

  it('the fallback lives in the catch block, not the happy path', () => {
    const catchIdx = recipeDetail.indexOf('} catch (e) {');
    const fallbackIdx = recipeDetail.indexOf('getCachedRecipeDetail<RecipeDetail>(id)');
    expect(catchIdx).toBeGreaterThan(-1);
    expect(fallbackIdx).toBeGreaterThan(catchIdx);
  });
});

describe('the cache helpers are per-recipe and bounded', () => {
  it('keys the detail cache by recipe id', () => {
    expect(powersync).toMatch(/const RECIPE_DETAIL_KEY = \(id: string\) =>/);
  });

  it('refuses to cache a payload larger than the bound', () => {
    expect(powersync).toMatch(/if \(json\.length > RECIPE_DETAIL_MAX_BYTES\) return;/);
  });

  it('exports the helpers the screens import', () => {
    expect(powersync).toMatch(/export async function cacheRecipeDetail/);
    expect(powersync).toMatch(/export async function getCachedRecipeDetail/);
    expect(powersync).toMatch(/export async function purgeRecipeCaches/);
  });
});

describe('offline caches are cleared on sign-out', () => {
  it('signOut calls purgeRecipeCaches', () => {
    expect(session).toMatch(/purgeRecipeCaches\(\)/);
  });

  it('purge removes the list snapshot and every per-recipe snapshot', () => {
    const idx = powersync.indexOf('export async function purgeRecipeCaches');
    const body = powersync.slice(idx);
    expect(body).toMatch(/deleteItemAsync\(RECIPE_CACHE_KEY\)/);
    expect(body).toMatch(/startsWith\('choply\.offline\.recipe\.'\)/);
  });
});