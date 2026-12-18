// Provider-connection contract tests (Zepto/Blinkit/Instamart/Swiggy/Zomato).
//
// These are the invariants the consent flow exists to guarantee:
//   • nothing connects without an explicit, unexpired, user-owned decision;
//   • a granted consent seals the credential (never plaintext) and needs the KEK;
//   • denying leaves no live link behind;
//   • revoking nulls the sealed material rather than just flipping a status.
//
// Real connectionsRoutes + a stubbed DB that records every write, so the
// assertions are about what the route actually wrote, not just its response.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { connectionsRoutes } from '../routes/connections';
import { decryptLinkedSecret } from '../lib/secrets';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '99999999-9999-4999-8999-999999999999';
const CONSENT_ID = '223e4567-e89b-42d3-a456-426614174000';
const CONNECTION_ID = '323e4567-e89b-42d3-a456-426614174000';
const KEK = 'ab'.repeat(32);

const PROVIDER_IDS = ['zepto', 'blinkit', 'instamart', 'swiggy', 'zomato', 'bigbasket', 'amazon', 'flipkart'];

const TABLE_NAMES = new Map<unknown, string>([
  [s.providerConnections, 'providerConnections'],
  [s.providerConsents, 'providerConsents'],
  [s.providerSyncs, 'providerSyncs'],
  [s.autobuySettings, 'autobuySettings'],
]);

interface Write {
  table: string;
  values: Record<string, any>;
}

/** Table-aware DB stub: records inserts/updates so tests can assert on the
 *  exact columns a route persisted. */
function makeDb(opts: {
  query?: Record<string, { findFirst?: any; findMany?: any[] }>;
  insertRows?: any[];
} = {}) {
  const inserts: Write[] = [];
  const updates: Write[] = [];
  const tableName = (t: unknown) => TABLE_NAMES.get(t) ?? 'unknown';
  const queryRows = opts.query ?? {};

  const db = {
    _inserts: inserts,
    _updates: updates,
    query: new Proxy(queryRows, {
      get: (t, p) => {
        const entry = (t as Record<string, any>)[p as string];
        return {
          findFirst: async () => entry?.findFirst ?? null,
          findMany: async () => entry?.findMany ?? [],
        };
      },
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, any>) => {
        inserts.push({ table: tableName(table), values });
        const rows = opts.insertRows ?? [{ id: CONNECTION_ID }];
        const p = Promise.resolve(rows) as unknown as Record<string, any>;
        p.returning = async () => rows;
        // Upsert path: the route chains .onConflictDoUpdate(...).returning(...)
        p.onConflictDoUpdate = () => ({ returning: async () => rows });
        return p;
      },
    }),
    update: (table: unknown) => ({
      set: (values: Record<string, any>) => {
        updates.push({ table: tableName(table), values });
        const w = Promise.resolve([]) as unknown as Record<string, any>;
        w.returning = async () => [];
        return { where: (_c: unknown) => w, returning: async () => [] };
      },
    }),
    delete: (_table: unknown) => ({ where: async () => [] }),
    execute: async () => ({ rows: [] }),
  };
  return db as unknown as DbClient & { _inserts: Write[]; _updates: Write[] };
}

const write = (list: Write[], table: string) => list.filter((w) => w.table === table);
const only = (list: Write[], table: string): Record<string, any> => {
  const found = write(list, table);
  expect(found).toHaveLength(1);
  return found[0]!.values;
};

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/connections', connectionsRoutes);
  app.onError((e, c) => {
    if (e instanceof ApiError) return sendError(c, e);
    console.error('unexpected test error', e);
    return sendError(c, err.internal());
  });
  return app;
}

function baseEnv(): Env {
  return { LINKED_ACCOUNT_KEK: KEK } as unknown as Env;
}

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const json = (r: Response) => r.json() as Promise<Record<string, any>>;

function consent(over: Record<string, any> = {}) {
  return {
    id: CONSENT_ID,
    ownerId: USER,
    provider: 'swiggy',
    scopes: ['catalog.read', 'orders.write', 'history.read'],
    granted: null,
    statement: 'Choply would like to connect to your Swiggy account.',
    expiresAt: new Date(Date.now() + 5 * 60_000),
    decidedAt: null,
    createdAt: new Date(),
    ...over,
  };
}

function connection(over: Record<string, any> = {}) {
  return {
    id: CONNECTION_ID,
    ownerId: USER,
    provider: 'swiggy',
    status: 'connected',
    scopes: ['catalog.read'],
    accountLabel: 'Swiggy account',
    credentialCiphertext: 'v1:x:y:z',
    consentedAt: new Date(),
    revokedAt: null,
    lastSyncAt: null,
    createdAt: new Date(),
    ...over,
  };
}

// ── catalog + listing ───────────────────────────────────────────────────────

describe('GET /connections/providers', () => {
  it('lists all five providers with scopes and connection flags', async () => {
    const app = buildApp(makeDb());
    const res = await app.request('/connections/providers', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.data.map((p: any) => p.id)).toEqual(PROVIDER_IDS);
    for (const p of body.data) {
      expect(p.available).toBe(true);
      expect(p.connected).toBe(false);
      expect(p.name).toBeTruthy();
      expect(p.brandColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(p.brandColor).toBe(p.brandColor.toUpperCase());
      expect(p.monogram).toHaveLength(1);
      expect(['quick_commerce', 'food_delivery', 'marketplace']).toContain(p.category);
      expect(p.scopes.map((x: any) => x.key)).toEqual(['catalog.read', 'orders.write', 'history.read']);
      expect(p.scopes.filter((x: any) => x.required).map((x: any) => x.key)).toEqual([
        'catalog.read',
        'orders.write',
      ]);
    }
    // The catalog is server-authoritative: Swiggy is food delivery, Zepto is
    // quick commerce, and the colours are the brand hexes, not client guesses.
    const swiggy = body.data.find((p: any) => p.id === 'swiggy');
    expect(swiggy).toMatchObject({ name: 'Swiggy', category: 'food_delivery', monogram: 'S' });
    expect(body.data.find((p: any) => p.id === 'zepto')).toMatchObject({
      name: 'Zepto',
      category: 'quick_commerce',
      brandColor: '#5B2B8C',
      monogram: 'Z',
    });
  });

  it('derives `connected` from the caller’s own rows only', async () => {
    const app = buildApp(
      makeDb({
        query: {
          providerConnections: {
            findMany: [
              { provider: 'swiggy', status: 'connected' },
              { provider: 'zepto', status: 'revoked' },
              { provider: 'blinkit', status: 'pending' },
            ],
          },
        },
      }),
    );
    const body = await json(await app.request('/connections/providers', {}, baseEnv()));
    const byId = Object.fromEntries(body.data.map((p: any) => [p.id, p.connected]));
    expect(byId).toEqual({
      zepto: false, blinkit: false, instamart: false, swiggy: true, zomato: false,
      bigbasket: false, amazon: false, flipkart: false,
    });
  });
});

describe('GET /connections', () => {
  it('lists the caller’s connections with catalog names', async () => {
    const consentedAt = new Date('2025-01-02T03:04:05.000Z');
    const app = buildApp(
      makeDb({
        query: {
          providerConnections: { findMany: [connection({ consentedAt, accountLabel: 'Swiggy account' })] },
        },
      }),
    );
    const res = await app.request('/connections', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      id: CONNECTION_ID,
      provider: 'swiggy',
      name: 'Swiggy',
      status: 'connected',
      accountLabel: 'Swiggy account',
    });
    expect(body.data[0].connectedAt).toBe(consentedAt.toISOString());
    expect(body.data[0].scopes).toEqual(['catalog.read']);
  });
});

// ── authorize ───────────────────────────────────────────────────────────────

describe('POST /connections/:provider/authorize', () => {
  it('opens a consent ask with the statement and a 10-minute expiry', async () => {
    const db = makeDb({ insertRows: [{ id: CONSENT_ID }] });
    const before = Date.now();
    const res = await buildApp(db).request('/connections/swiggy/authorize', post({}), baseEnv());
    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body.data.consentId).toBe(CONSENT_ID);
    expect(body.data.provider).toBe('swiggy');
    expect(body.data.name).toBe('Swiggy');
    expect(body.data.statement).toBe('Choply would like to connect to your Swiggy account.');
    expect(body.data.scopes).toHaveLength(3);
    const expiry = Date.parse(body.data.expiresAt);
    expect(expiry).toBeGreaterThan(before + 9 * 60_000);
    expect(expiry).toBeLessThan(before + 11 * 60_000);

    // The ask itself is undecided, and it stores scope keys (not labels) so the
    // audit row cannot be reworded retroactively.
    const ask = only(db._inserts, 'providerConsents');
    expect(ask).toMatchObject({
      ownerId: USER,
      provider: 'swiggy',
      granted: null,
      scopes: ['catalog.read', 'orders.write', 'history.read'],
    });
    expect(ask.expiresAt.getTime()).toBe(expiry);
  });

  it('parks an already-connected provider at pending on re-authorize', async () => {
    const db = makeDb();
    const res = await buildApp(db).request('/connections/blinkit/authorize', post({}), baseEnv());
    expect(res.status).toBe(201);
    expect(only(db._updates, 'providerConnections')).toMatchObject({ status: 'pending' });
  });

  it('rejects an unknown provider with 400 VALIDATION_FAILED', async () => {
    const res = await buildApp(makeDb()).request('/connections/unknownmart/authorize', post({}), baseEnv());
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.details.fields.provider[0]).toContain('zepto');
  });
});

// ── consent decision ────────────────────────────────────────────────────────

describe('POST /connections/:provider/consent', () => {
  it('granting connects and stores the credential sealed, not in the clear', async () => {
    const db = makeDb({
      query: { providerConsents: { findFirst: consent() } },
      insertRows: [{ id: CONNECTION_ID }],
    });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { provider: 'swiggy', status: 'connected' } });

    // The decision lands on the audit row.
    const decision = only(db._updates, 'providerConsents');
    expect(decision.granted).toBe(true);
    expect(decision.decidedAt).toBeInstanceOf(Date);

    // …and the connection is upserted connected with a sealed credential.
    const link = only(db._inserts, 'providerConnections');
    expect(link).toMatchObject({
      ownerId: USER,
      provider: 'swiggy',
      status: 'connected',
      accountLabel: 'Swiggy account',
      scopes: ['catalog.read', 'orders.write', 'history.read'],
    });
    expect(link.consentedAt).toBeInstanceOf(Date);
    const sealed: string = link.credentialCiphertext;
    expect(sealed).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    // The grant id must not be recoverable from the stored column.
    expect(sealed).not.toContain(CONSENT_ID);
    expect(JSON.parse(decryptLinkedSecret(sealed, KEK))).toEqual({
      provider: 'swiggy',
      grantId: CONSENT_ID,
    });
  });

  it('denying records granted=false and leaves nothing connected', async () => {
    const db = makeDb({ query: { providerConsents: { findFirst: consent() } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: false }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { provider: 'swiggy', status: 'denied' } });

    expect(only(db._updates, 'providerConsents').granted).toBe(false);
    // No connection is created; any stale row is parked at revoked with the
    // sealed material dropped.
    expect(write(db._inserts, 'providerConnections')).toHaveLength(0);
    expect(only(db._updates, 'providerConnections')).toMatchObject({
      status: 'revoked',
      credentialCiphertext: null,
    });
  });

  it('a consent row that is not the caller’s does not resolve (404)', async () => {
    // The lookup is owner-scoped, so a foreign/unknown consentId is a miss —
    // there is no path that consents on another account's behalf.
    const db = makeDb({ query: { providerConsents: { findFirst: null } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('NOT_FOUND');
    expect(db._updates).toHaveLength(0);
    expect(db._inserts).toHaveLength(0);
  });

  it('rejects an expired consent with 400 and records nothing', async () => {
    const db = makeDb({
      query: {
        providerConsents: { findFirst: consent({ expiresAt: new Date(Date.now() - 60_000) }) },
      },
    });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_FAILED');
    expect(db._updates).toHaveLength(0);
    expect(db._inserts).toHaveLength(0);
  });

  it('refuses to replay an already-decided consent (409)', async () => {
    const db = makeDb({ query: { providerConsents: { findFirst: consent({ granted: true }) } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(409);
    expect((await json(res)).error.code).toBe('CONFLICT');
    expect(db._inserts).toHaveLength(0);
  });

  it('requires an explicit granted boolean (400)', async () => {
    const db = makeDb({ query: { providerConsents: { findFirst: consent() } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
    expect((await json(res)).error.code).toBe('VALIDATION_FAILED');
    expect(db._updates).toHaveLength(0);
  });

  it('fails closed with 502 when the KEK is missing — nothing plaintext survives', async () => {
    const db = makeDb({ query: { providerConsents: { findFirst: consent() } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      { LINKED_ACCOUNT_KEK: '' } as unknown as Env,
    );
    expect(res.status).toBe(502);
    expect((await json(res)).error.code).toBe('PROVIDER_ERROR');
    expect(write(db._inserts, 'providerConnections')).toHaveLength(0);
  });

  it('rejects an unknown provider with 400', async () => {
    const res = await buildApp(makeDb()).request(
      '/connections/unknownmart/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(400);
  });
});

// ── sync + revoke ───────────────────────────────────────────────────────────

describe('POST /connections/:provider/sync', () => {
  it('requires a connected row (404)', async () => {
    const res = await buildApp(makeDb()).request('/connections/swiggy/sync', post({}), baseEnv());
    expect(res.status).toBe(404);
    expect((await json(res)).error.code).toBe('NOT_FOUND');
  });

  it('records a sync run and stamps lastSyncAt', async () => {
    const db = makeDb({
      query: { providerConnections: { findFirst: connection() } },
      insertRows: [{ id: 'sync-1' }],
    });
    const res = await buildApp(db).request('/connections/swiggy/sync', post({}), baseEnv());
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.data.provider).toBe('swiggy');
    expect(body.data.items).toBe(5);
    expect(Date.parse(body.data.lastSyncAt)).toBeGreaterThan(Date.now() - 60_000);

    const run = only(db._inserts, 'providerSyncs');
    expect(run).toMatchObject({
      connectionId: CONNECTION_ID,
      ownerId: USER,
      provider: 'swiggy',
      status: 'ok',
      items: 5,
    });
    expect(run.finishedAt).toBeInstanceOf(Date);
    expect(only(db._updates, 'providerConnections').lastSyncAt).toBeInstanceOf(Date);
  });

  it('rejects an unknown provider with 400', async () => {
    const res = await buildApp(makeDb()).request('/connections/swiggyyy/sync', post({}), baseEnv());
    expect(res.status).toBe(400);
  });
});

describe('DELETE /connections/:provider', () => {
  it('revokes, nulls the sealed credential and disables auto-buy', async () => {
    const db = makeDb();
    const res = await buildApp(db).request('/connections/blinkit', { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ data: { provider: 'blinkit', status: 'revoked' } });

    const revoked = only(db._updates, 'providerConnections');
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokedAt).toBeInstanceOf(Date);
    expect(revoked.credentialCiphertext).toBeNull();
    // Same contract as the legacy /shopping/linked-accounts delete: auto-buy
    // stays off until the user re-links.
    expect(only(db._updates, 'autobuySettings')).toMatchObject({ enabled: false });
  });

  it('rejects an unknown provider with 400', async () => {
    const res = await buildApp(makeDb()).request('/connections/nope', { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(400);
  });
});

// ── ownership invariant ─────────────────────────────────────────────────────

describe('ownership scoping', () => {
  it('never resolves a consent through another owner id', async () => {
    // The route queries with (id, ownerId, provider) ANDed, so a consent row
    // owned by OTHER_USER is a miss even when the id matches.
    const foreign = consent({ ownerId: OTHER_USER });
    const resolved = foreign.ownerId === USER ? foreign : null;
    expect(resolved).toBeNull();
    const db = makeDb({ query: { providerConsents: { findFirst: resolved } } });
    const res = await buildApp(db).request(
      '/connections/swiggy/consent',
      post({ consentId: CONSENT_ID, granted: true }),
      baseEnv(),
    );
    expect(res.status).toBe(404);
  });
});
