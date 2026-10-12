// POST /recipes/:id/finalize-encryption — docs/10 §2.8 step 2/3: the DEVICE
// uploads ciphertext + wrapped RCK; the server transactionally clears the
// plaintext columns. Resumable, idempotent, and conditional on the recipe
// still being unsealed (never clobbers a concurrently edited recipe).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { sharingRoutes } from '../routes/sharing';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const RECIPE_ID = '123e4567-e89b-42d3-a456-426614174000';
const CIPHERTEXT = 'Y2lwaGVydGV4dGJhc2U2NA==';
const WRAPPED_RCK = 'd3JhcHBlZFJja0J5RGVrZm9yVmF1bHQ=';
const basePayload = { bodyCiphertextB64: CIPHERTEXT, wrappedRckB64: WRAPPED_RCK, dekWrappedB64: WRAPPED_RCK };

interface TestDb extends DbClient {
  __updated: Array<Record<string, unknown>>;
  __inserts: Array<Record<string, unknown>>;
}

function makeDb(recipe: Record<string, unknown> | null, planTier: string | null = 'pro'): TestDb {
  const updated: Array<Record<string, unknown>> = [];
  const inserts: Array<Record<string, unknown>> = [];
  return {
    query: {
      recipes: { findFirst: async () => recipe },
      ...(planTier === null ? {} : { subscriptions: { findFirst: async () => ({ planTier, status: 'active' }) } }),
    },
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          // Mirrors Drizzle's real chain shape: update().set().where().returning().
          // The conditional WHERE only matches a still-plaintext row — replay
          // on an already-sealed recipe returns [] (envelope insert skipped).
          returning: async () => {
            // Only a still-plaintext row is patched — the replay case records
            // no update and no insert (the WHERE clause matched nothing).
            if (recipe && recipe.vaultEncrypted === false) {
              updated.push(patch);
              return [{ id: recipe.id }];
            }
            return [];
          },
        }),
      }),
    }),
    insert: () => ({
      values: async (v: Record<string, unknown>) => {
        inserts.push(v);
        return [];
      },
    }),
    execute: async () => ({ rows: [] }),
    __updated: updated,
    __inserts: inserts,
  } as unknown as TestDb;
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', sharingRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const post = (app: ReturnType<typeof buildApp>, body: unknown) =>
  app.request(`/recipes/${RECIPE_ID}/finalize-encryption`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /recipes/:id/finalize-encryption (§2.8 client-only finalization)', () => {
  it('404s when the recipe does not exist or is not owned', async () => {
    const app = buildApp(makeDb(null));
    const res = await post(app, basePayload);
    expect(res.status).toBe(404);
  });

  it('rejects raw key material with 400 (plaintext RCK/DEK never accepted)', async () => {
    const app = buildApp(makeDb({ id: RECIPE_ID, ownerId: USER, vaultEncrypted: false }));
    const res = await post(app, { ...basePayload, rckB64: 'raw-rck-material' });
    expect(res.status).toBe(400);
  });

  it('refuses finalization without a verified complete snapshot instead of destroying history', async () => {
    const db = makeDb({ id: RECIPE_ID, ownerId: USER, vaultEncrypted: false });
    const res = await post(buildApp(db), basePayload);
    expect(res.status).toBe(409);
    expect(db.__updated).toHaveLength(0);
    expect(db.__inserts).toHaveLength(0);
  });

  it('does not claim an already sealed recipe proves successful finalization', async () => {
    const db = makeDb({ id: RECIPE_ID, ownerId: USER, vaultEncrypted: true });
    const app = buildApp(db);
    const res = await post(app, basePayload);
    expect(res.status).toBe(409);
    expect(db.__updated).toHaveLength(0);
    expect(db.__inserts).toHaveLength(0);
  });

  it('is plan-gated: Free gets 402 ENTITLEMENT_PLAN_REQUIRED (PRD §9.6)', async () => {
    const app = buildApp(makeDb({ id: RECIPE_ID, ownerId: USER, vaultEncrypted: false }, 'free'));
    const res = await post(app, basePayload);
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });
});
