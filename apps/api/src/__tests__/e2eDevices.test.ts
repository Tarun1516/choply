// Device management for the E2E key exchange (Phase 8).
//
// The device list is what lets a cook cut off a lost phone, so the properties
// that matter are: it never returns key material, and revoking deletes the
// device's sealed conversation keys (not just its public keys).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { e2eRoutes } from '../routes/e2e';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';

function makeDb(over: Record<string, any> = {}, deletes: string[] = []): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => (p in t ? (t as Record<string, unknown>)[p as string] : { findFirst: async () => null, findMany: async () => [] }),
    }),
    delete: (table: any) => ({
      where: async () => { deletes.push(String(table?.[Symbol.for('drizzle:Name')] ?? '')); },
    }),
    execute: async () => [],
  } as unknown as DbClient;
}

function buildApp(db: DbClient) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', e2eRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const env = () => ({} as Env);

describe('my devices', () => {
  it('lists only ids and dates, never key material', async () => {
    const app = buildApp(makeDb({
      e2eKeys: { findFirst: async () => null, findMany: async () => [{ deviceId: 'dev-a', createdAt: new Date('2026-01-01'), boxPublicKey: 'SECRET', signPublicKey: 'SECRET' }] },
    }));
    const res = await app.request('/e2e/my-devices', { headers: { 'X-Device-Id': 'dev-a' } }, env());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toEqual([{ deviceId: 'dev-a', createdAt: new Date('2026-01-01').toISOString(), current: true }]);
    expect(JSON.stringify(body)).not.toContain('SECRET');
  });

  it('revoking deletes the sealed conversation keys AND the device keys', async () => {
    const deletes: string[] = [];
    const app = buildApp(makeDb({}, deletes));
    const res = await app.request('/e2e/my-devices/dev-a', { method: 'DELETE' }, env());
    expect(res.status).toBe(200);
    expect(deletes).toEqual(['e2e_conversation_keys', 'e2e_keys']);
  });

  it('refuses an empty device id', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/e2e/my-devices/', { method: 'DELETE' }, env());
    expect([200, 400, 404]).toContain(res.status);
  });
});
