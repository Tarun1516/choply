import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { recipeRoutes } from '../routes/recipes';
import { sendError, ApiError, err } from '../middleware/errors';

// FR-6.3 / docs/10 §2.3 + §2.8 — the vault edit path.
//
// A sealed recipe has its plaintext columns wiped. Two invariants are tested
// here:
//   1. A plaintext PATCH is REJECTED (VAULT_RECIPE_LOCKED) — otherwise an
//      edit would silently re-introduce plaintext the vault exists to remove.
//   2. The re-seal flow (POST /recipes/:id/reseal) swaps the archive + key
//      envelope only when the client's concurrency token matches the CURRENT
//      sealed ciphertext — a stale editor gets 409 and loses nothing.

const USER = '00000000-0000-0000-0000-000000000001';

function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function makeApp(overrides: {
  recipe?: Record<string, unknown>;
  archive?: { archiveCiphertext: string } | null;
  envelope?: { wrappedRck: string; algorithm: string } | null;
  tier?: string;
}) {
  const recipe = {
    id: '11111111-1111-1111-1111-111111111111',
    ownerId: USER,
    workspaceId: null,
    deletedAt: null,
    title: null,
    body: null,
    bodyCiphertext: 'OLD-CIPHERTEXT',
    titleCiphertext: null,
    vaultEncrypted: true,
    ...(overrides.recipe ?? {}),
  };

  const updates: Record<string, unknown>[] = [];
  const inserts: Record<string, unknown>[] = [];
  const deletes: string[] = [];

  const db = {
    query: {
      recipes: {
        findFirst: async () => recipe,
        findMany: async () => [recipe],
      },
      recipeVaultArchives: {
        findFirst: async () => overrides.archive ?? { archiveCiphertext: 'OLD-CIPHERTEXT' },
      },
      recipeKeyEnvelopes: {
        findFirst: async () => overrides.envelope ?? { wrappedRck: 'OLD-WRAPPED', algorithm: 'aes-256-gcm' },
      },
      recipeVersions: { findFirst: async () => null, findMany: async () => [] },
      subscriptions: {
        findFirst: async () => ({
          planTier: 'pro',
          status: 'active',
          createdAt: new Date(),
        }),
      },
      profiles: { findFirst: async () => ({ id: USER, planTier: 'pro' }) },
      recipeIngredients: { findMany: async () => [] },
      recipeSteps: { findMany: async () => [] },
      userSettings: { findFirst: async () => null },
      ingredientNames: { findMany: async () => [] },
    },
    update: () => ({
      set: (v: Record<string, unknown>) => ({
        where: () => ({ returning: async () => { updates.push(v); return [{ id: recipe.id }]; } }),
      }),
    }),
    insert: () => ({
      values: async (v: Record<string, unknown>) => { inserts.push(v); },
    }),
    delete: () => ({
      where: async () => { deletes.push('delete'); },
    }),
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    execute: async () => [{ snapshot: {} }],
  };

  const app = new Hono<{ Bindings: Env }>();
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'a@b.c', emailVerified: true });
    c.set('db', db as unknown as DbClient);
    await next();
  });
  app.route('/recipes', recipeRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return { app, db, updates, inserts, deletes, recipe };
}

const ENV = {
  RATE_LIMIT_KV: { get: async () => null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }), getWithMetadata: async () => ({ value: null, cacheStatus: null }) } as unknown as KVNamespace,
  IDEMPOTENCY_KV: { get: async () => null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true, cacheStatus: null }), getWithMetadata: async () => ({ value: null, cacheStatus: null }) } as unknown as KVNamespace,
  MEDIA_BUCKET: {} as R2Bucket,
} as unknown as Env;

describe('vault: editing a sealed recipe', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('rejects a plaintext PATCH with VAULT_RECIPE_LOCKED', async () => {
    const { app } = makeApp({});
    const res = await app.request('/recipes/11111111-1111-1111-1111-111111111111', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Plaintext title' }),
    }, ENV);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VAULT_RECIPE_LOCKED');
  });

  it('rejects a re-seal whose concurrency token does not match the current ciphertext', async () => {
    const { app } = makeApp({});
    const res = await app.request('/recipes/11111111-1111-1111-1111-111111111111/reseal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archiveCiphertextB64: 'NEW-CIPHERTEXT',
        wrappedArchiveKeyB64: 'NEW-WRAPPED',
        token: sha256Hex('WRONG\nWRONG'),
      }),
    }, ENV);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('CONFLICT');
  });

  it('accepts a re-seal whose token matches the current ciphertext', async () => {
    const { app, updates, inserts, deletes } = makeApp({});
    const token = sha256Hex('OLD-CIPHERTEXT\nOLD-WRAPPED');
    const res = await app.request('/recipes/11111111-1111-1111-1111-111111111111/reseal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archiveCiphertextB64: 'NEW-CIPHERTEXT',
        wrappedArchiveKeyB64: 'NEW-WRAPPED',
        token,
      }),
    }, ENV);
    expect(res.status).toBe(200);
    // The plaintext title column must stay null — the title rides inside the
    // sealed archive, so an edit must never write it back in the clear.
    expect(updates[0]).toMatchObject({ title: null, bodyCiphertext: 'NEW-CIPHERTEXT' });
    expect(inserts.some((i) => i.archiveCiphertext === 'NEW-CIPHERTEXT')).toBe(true);
    expect(inserts.some((i) => i.wrappedRck === 'NEW-WRAPPED')).toBe(true);
    // Old archive + old envelope are removed in the same transaction.
    expect(deletes.length).toBeGreaterThanOrEqual(2);
  });

  it('treats an identical replay as a no-op 200 without rewriting', async () => {
    const { app, updates } = makeApp({});
    const token = sha256Hex('OLD-CIPHERTEXT\nOLD-WRAPPED');
    const res = await app.request('/recipes/11111111-1111-1111-1111-111111111111/reseal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        archiveCiphertextB64: 'OLD-CIPHERTEXT',
        wrappedArchiveKeyB64: 'OLD-WRAPPED',
        token,
      }),
    }, ENV);
    expect(res.status).toBe(200);
    expect(updates.length).toBe(0);
  });
});
