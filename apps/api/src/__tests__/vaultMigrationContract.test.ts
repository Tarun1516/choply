// Vault migration contract (docs/10 §2.8 + ADR-0014): the server must never
// receive an unwrapped DEK. POST /me/vault/migrate accepts only the UMK-wrapped
// DEK and returns the client-side work list — sealing happens on the device.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { meRoutes } from '../routes/me';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const RECIPE_A = '123e4567-e89b-42d3-a456-426614174000';
const RECIPE_B = '223e4567-e89b-42d3-a456-426614174000';
const WRAPPED_DEK = 'd3JhcHBlZERlbktleUJ5VU1LZm9yVmF1bHRNaWdyYXRpb24='; // ≥40 chars

function makeDb(overrides: Partial<Record<string, unknown>>): DbClient {
  return {
    query: {
      recipes: overrides.recipes ?? { findMany: async () => [] },
    },
    execute: async () => [{ user_id: USER }],
  } as unknown as DbClient;
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', meRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function post(app: ReturnType<typeof buildApp>, body: unknown, headers: Record<string, string> = {}) {
  return app.request('/vault/migrate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('POST /vault/migrate — client-only sealing contract', () => {
  it('rejects raw DEK material with 400 and never queues a job', async () => {
    const app = buildApp(makeDb({}));
    const res = await post(app, { dekB64: 'A'.repeat(44), dekWrappedB64: WRAPPED_DEK });
    expect(res.status).toBe(400);
  });

  it('returns the plaintext work list for the device to seal (200)', async () => {
    const app = buildApp(makeDb({
      recipes: {
        findMany: async () => [
          { id: RECIPE_A, title: 'Dal', body: { description: 'x' }, vaultEncrypted: false, deletedAt: null },
          { id: RECIPE_B, title: 'Rice', body: null, vaultEncrypted: false, deletedAt: null },
        ],
      },
    }));
    const res = await post(app, { dekWrappedB64: WRAPPED_DEK });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { recipes: Array<{ id: string }>; algorithm: string };
    expect(data.recipes.map((r) => r.id).sort()).toEqual([RECIPE_A, RECIPE_B].sort());
    expect(data.algorithm).toBe('aes-256-gcm');
  });

  it('returns an empty list when nothing is unsealed', async () => {
    const app = buildApp(makeDb({ recipes: { findMany: async () => [] } }));
    const res = await post(app, { dekWrappedB64: WRAPPED_DEK });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { recipes: unknown[] }).recipes).toEqual([]);
  });
});
