// Sharing contract tests — share links, grants, vault seal, co-edit
// proposals, cook-together lifecycle, public link views (API spec §2.9,
// F6). Real sharingRoutes/publicRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createHash } from 'node:crypto';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { sharingRoutes, publicRoutes } from '../routes/sharing';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const OTHER = 'user-2';
const RECIPE_ID = '123e4567-e89b-42d3-a456-426614174000';
const SESSION_ID = '223e4567-e89b-42d3-a456-426614174000';
const CT_ID = '323e4567-e89b-42d3-a456-426614174000';
const LINK_TOKEN = 'link-token-abcdefghijklmnopqrstuvwxyz012345';
const RECIPIENT_ID = '423e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => {
      store.set(k, v);
    },
    delete: async (k: string) => {
      store.delete(k);
    },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
  } as unknown as KVNamespace;
}

 
function valuesResult(rows: any[] = [{ id: 'row-1' }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  (p as Record<string, unknown>).onConflictDoNothing = () => p;
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
     
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null, pub = false) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/', sharingRoutes);
  if (pub) app.route('/public', publicRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv() {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
  } as unknown as Env;
}

const json = (body: unknown, headers: Record<string, string> = {}) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }) as RequestInit;

const plainRecipe = { id: RECIPE_ID, ownerId: USER, vaultEncrypted: false, flaggedContent: false };

describe('share links', () => {
  it('rejects bad permissions with 400', async () => {
    const app = buildApp(makeDb({ recipes: q(plainRecipe) }));
    const res = await app.request(`/recipes/${RECIPE_ID}/share-links`, json({ permission: 'admin' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('404s foreign recipes', async () => {
    const app = buildApp(makeDb({ recipes: q(null) }));
    const res = await app.request(`/recipes/${RECIPE_ID}/share-links`, json({ permission: 'view' }), baseEnv());
    expect(res.status).toBe(404);
  });

  it('vault recipes require a preview blob (400 per docs/06 §1.9)', async () => {
    const app = buildApp(
      makeDb({
        recipes: q({ ...plainRecipe, vaultEncrypted: true }),
        subscriptions: q({ planTier: 'pro', status: 'active' }),
      }),
    );
    const res = await app.request(`/recipes/${RECIPE_ID}/share-links`, json({ permission: 'view' }), baseEnv());
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VAULT_PREVIEW_REQUIRED');
  });

  it('creates links with 201 and lists them with 200', async () => {
    const maker = buildApp(
      makeDb(
        { recipes: q(plainRecipe), subscriptions: q(null), shareLinks: q(null, []) },
        { insert: [{ id: 'link-1' }] },
      ),
    );
    const res = await maker.request(`/recipes/${RECIPE_ID}/share-links`, json({ permission: 'view' }), baseEnv());
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(typeof body.token).toBe('string');
    expect(body.url).toContain(body.token);
    const lister = buildApp(
      makeDb({ recipes: q(plainRecipe), shareLinks: q(null, [{ id: 'link-1', permission: 'view', revokedAt: null, expiresAt: null, viewCount: 0, createdAt: new Date() }]) }),
    );
    const list = await lister.request(`/recipes/${RECIPE_ID}/share-links`, {}, baseEnv());
    expect(list.status).toBe(200);
    expect(((await list.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('revokes by token with 204 and 404s unknown tokens', async () => {
    const app = buildApp(makeDb({ shareLinks: q({ id: 'link-1', createdBy: USER }) }));
    const res = await app.request(`/share-links/${LINK_TOKEN}`, { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
    const missing = buildApp(makeDb({ shareLinks: q(null) }));
    const nf = await missing.request(`/share-links/${LINK_TOKEN}`, { method: 'DELETE' }, baseEnv());
    expect(nf.status).toBe(404);
  });

  it('grants validate, 404 missing links, require recipient keys, and store with 201', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request(
      `/recipes/${RECIPE_ID}/share-grants`,
      json({ linkToken: 'short', recipientUserId: RECIPIENT_ID, wrappedRckHex: 'ab'.repeat(32) }),
      baseEnv(),
    );
    expect(bad.status).toBe(400);
    const noLink = buildApp(makeDb({ shareLinks: q(null) }));
    const nf = await noLink.request(
      `/recipes/${RECIPE_ID}/share-grants`,
      json({ linkToken: LINK_TOKEN, recipientUserId: RECIPIENT_ID, wrappedRckHex: 'ab'.repeat(32) }),
      baseEnv(),
    );
    expect(nf.status).toBe(404);
    const noKey = buildApp(
      makeDb({ shareLinks: q({ id: 'link-1', recipeId: RECIPE_ID, createdBy: USER, revokedAt: null, expiresAt: null }), userPublicKeys: q(null) }),
    );
    const keyless = await noKey.request(
      `/recipes/${RECIPE_ID}/share-grants`,
      json({ linkToken: LINK_TOKEN, recipientUserId: RECIPIENT_ID, wrappedRckHex: 'ab'.repeat(32) }),
      baseEnv(),
    );
    expect(keyless.status).toBe(400);
    const ok = buildApp(
      makeDb({
        shareLinks: q({ id: 'link-1', recipeId: RECIPE_ID, createdBy: USER, revokedAt: null, expiresAt: null }),
        userPublicKeys: q({ userId: RECIPIENT_ID }),
      }),
    );
    const res = await ok.request(
      `/recipes/${RECIPE_ID}/share-grants`,
      json({ linkToken: LINK_TOKEN, recipientUserId: RECIPIENT_ID, wrappedRckHex: 'ab'.repeat(32) }),
      baseEnv(),
    );
    expect(res.status).toBe(201);
  });

  it('seal validates and seals with 200', async () => {
    const app = buildApp(
      makeDb({
        recipes: q(plainRecipe),
        subscriptions: q({ planTier: 'pro', status: 'active' }),
      }),
    );
    const bad = await app.request(`/recipes/${RECIPE_ID}/seal`, json({ bodyCiphertextB64: 'x' }), baseEnv());
    expect(bad.status).toBe(400);
    const res = await app.request(
      `/recipes/${RECIPE_ID}/seal`,
      json({ bodyCiphertextB64: 'Y2lwaGVy', wrappedRckB64: 'd3JhcHBlZA==', dekWrappedB64: 'ZGVr' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).sealed).toBe(true);
  });

  it('seal is plan-gated: Free gets 402 ENTITLEMENT_PLAN_REQUIRED (PRD §9.6)', async () => {
    const app = buildApp(makeDb({ recipes: q(plainRecipe) }));
    const res = await app.request(
      `/recipes/${RECIPE_ID}/seal`,
      json({ bodyCiphertextB64: 'Y2lwaGVy', wrappedRckB64: 'd3JhcHBlZA==', dekWrappedB64: 'ZGVr' }),
      baseEnv(),
    );
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });
});

describe('co-edit proposals', () => {
  it('requires a share token (404) and co-edit permission (403)', async () => {
    const noToken = buildApp(makeDb());
    const nf = await noToken.request(`/recipes/${RECIPE_ID}/co-edit-proposals`, json({ proposalBody: { a: 1 } }), baseEnv());
    expect(nf.status).toBe(404);
    const viewOnly = buildApp(
      makeDb({ shareLinks: q({ id: 'l1', recipeId: RECIPE_ID, permission: 'view', revokedAt: null, expiresAt: null }) }),
    );
    const denied = await viewOnly.request(
      `/recipes/${RECIPE_ID}/co-edit-proposals`,
      json({ proposalBody: { a: 1 } }, { 'X-Share-Token': LINK_TOKEN }),
      baseEnv(),
    );
    expect(denied.status).toBe(403);
  });

  it('refuses a cook_together link (live-session capability, not write access)', async () => {
    // createShareLinkSchema only mints view|cook_together, so before this pin a
    // cook_together link could push arbitrary proposals into the owner's
    // recipe history.
    const link = { id: 'l1', recipeId: RECIPE_ID, permission: 'cook_together', revokedAt: null, expiresAt: null };
    const app = buildApp(makeDb({ shareLinks: q(link) }));
    const res = await app.request(
      `/recipes/${RECIPE_ID}/co-edit-proposals`,
      json({ proposalBody: { a: 1 } }, { 'X-Share-Token': LINK_TOKEN }),
      baseEnv(),
    );
    expect(res.status).toBe(403);
  });

  it('proposes with 201 and resolves apply/reject with 200', async () => {
    const link = { id: 'l1', recipeId: RECIPE_ID, permission: 'co_edit', revokedAt: null, expiresAt: null, createdBy: OTHER };
    const proposer = buildApp(makeDb({ shareLinks: q(link) }), );
    const created = await proposer.request(
      `/recipes/${RECIPE_ID}/co-edit-proposals`,
      json({ proposalBody: { steps: ['new'] } }, { 'X-Share-Token': LINK_TOKEN }),
      baseEnv(),
    );
    expect(created.status).toBe(201);
    const proposal = { id: 'prop-1', recipeId: RECIPE_ID, proposedBy: OTHER, proposalBody: { steps: ['new'] }, note: null, status: 'pending' };
    const stranger = buildApp(makeDb({ coEditProposals: q(proposal), recipes: q(null) }));
    const forbidden = await stranger.request('/co-edit-proposals/prop-1/resolve', json({ action: 'apply' }), baseEnv());
    expect(forbidden.status).toBe(403);
    const owner = buildApp(
      makeDb(
        { coEditProposals: q(proposal), recipes: q({ id: RECIPE_ID, ownerId: USER }), recipeVersions: q({ version: 2 }) },
        { insert: [{ id: 'v3' }] },
      ),
    );
    const applied = await owner.request('/co-edit-proposals/prop-1/resolve', json({ action: 'apply' }), baseEnv());
    expect(applied.status).toBe(200);
    expect(((await applied.json()) as Record<string, any>).status).toBe('applied');
  });
});

describe('cook-together lifecycle', () => {
  const ctRow = { id: CT_ID, hostUserId: USER, recipeId: RECIPE_ID, partnerSessionId: SESSION_ID, state: 'lobby', joinCode: 'abc123' };

  it('creates from an owned partner session with 201', async () => {
    // `cookTogether` is false on Free, so the entitlement gate runs before the
    // session lookup and answers 402 for a Free caller (which also avoids
    // leaking whether the session exists). Pro is the cheapest tier that has it.
    const free = buildApp(makeDb({ partnerSessions: q(null), subscriptions: q(null) }));
    const nf = await free.request('/cook-together', json({ sessionId: SESSION_ID }), baseEnv());
    expect(nf.status).toBe(402);
    const foreign = buildApp(
      makeDb({ partnerSessions: q(null), subscriptions: q({ planTier: 'pro', status: 'active' }) }),
    );
    const nf2 = await foreign.request('/cook-together', json({ sessionId: SESSION_ID }), baseEnv());
    expect(nf2.status).toBe(404);
    const ok = buildApp(
      makeDb(
        {
          partnerSessions: q({ id: SESSION_ID, ownerId: USER, recipeId: RECIPE_ID }),
          subscriptions: q({ planTier: 'pro', status: 'active' }),
        },
        { insert: [{ id: CT_ID, joinCode: 'abc123' }] },
      ),
    );
    const res = await ok.request('/cook-together', json({ sessionId: SESSION_ID }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe(CT_ID);
  });

  it('join rejects bad codes (404) and admits with 200', async () => {
    const app = buildApp(makeDb({ cookTogetherSessions: q(null) }));
    const nf = await app.request(`/cook-together/${CT_ID}/join`, json({ joinCode: 'nope' }), baseEnv());
    expect(nf.status).toBe(404);
    const ok = buildApp(
      makeDb({
        cookTogetherSessions: q(ctRow),
        cookTogetherParticipants: q(null, []),
        sessionTasks: q(null, []),
        sessionTimers: q(null, []),
      }),
    );
    const res = await ok.request(`/cook-together/${CT_ID}/join`, json({ joinCode: 'abc123' }), baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).realtimeChannel).toBe(`cook:${CT_ID}`);
  });

  it('end is host-only (403) and ends with 200', async () => {
    const guest = buildApp(makeDb({ cookTogetherSessions: q({ ...ctRow, hostUserId: OTHER }) }));
    const denied = await guest.request(`/cook-together/${CT_ID}/end`, { method: 'POST' }, baseEnv());
    expect(denied.status).toBe(403);
    const host = buildApp(makeDb({ cookTogetherSessions: q(ctRow) }));
    const res = await host.request(`/cook-together/${CT_ID}/end`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
  });

  it('message post validates and appends with 201', async () => {
    const app = buildApp(
      makeDb(
        { cookTogetherSessions: q(ctRow), cookTogetherParticipants: q(null, []), profiles: q({ displayName: 'Host' }) },
        { insert: [{ id: 'm1', createdAt: new Date() }] },
      ),
    );
    const bad = await app.request(`/cook-together/${CT_ID}/messages`, json({ body: '' }), baseEnv());
    expect(bad.status).toBe(400);
    const res = await app.request(`/cook-together/${CT_ID}/messages`, json({ body: 'hello all' }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).senderName).toBe('Host');
  });
});

describe('public link views', () => {
  // The viewer routes read through the get_shared_recipe() SECURITY DEFINER
  // (0031) — direct table queries are RLS-blocked for anonymous callers. The
  // fake below answers db.execute() in call order: first call = definer row,
  // later calls (record_share_view) = empty.
  function definerDb(row: Record<string, unknown> | null): DbClient {
    // Every execute() answers with the definer row (or none): both public
    // routes issue exactly one meaningful query, and record_share_view's
    // result is ignored, so echoing the row is harmless there.
    return {
      query: new Proxy({}, { get: () => ({ findFirst: async () => null, findMany: async () => [] }) }),
      insert: (_t: unknown) => ({ values: (_v: unknown) => valuesResult([{ id: 'row-1' }]) }),
      update: (_t: unknown) => ({ set: (_v: unknown) => ({ where: (_w: unknown) => whereResult([]) }) }),
      delete: (_t: unknown) => ({ where: (_w: unknown) => whereResult([]) }),
      execute: async () => ({ rows: row ? [row] : [] }),
    } as unknown as DbClient;
  }

  const definerRow = (over: Record<string, unknown> = {}) => ({
    link_id: 'link-1', recipe_id: RECIPE_ID, title: 'Dal', thumbnail_url: null, cuisine: 'Indian',
    permission: 'view', vault_encrypted: false, body: { servings: '2', ingredients: [], steps: [] },
    wrapped_rck: null, preview_blob: null, preview_key_salt: null, state: 'active', ...over,
  });

  it('404s unknown tokens and 410s revoked ones', async () => {
    const missing = buildApp(definerDb(null), true);
    const nf = await missing.request(`/public/r/${LINK_TOKEN}`, {}, baseEnv());
    expect(nf.status).toBe(404);
    const revoked = buildApp(definerDb(definerRow({ state: 'revoked' })), true);
    const gone = await revoked.request(`/public/r/${LINK_TOKEN}`, {}, baseEnv());
    expect(gone.status).toBe(410);
    expect(((await gone.json()) as Record<string, any>).error.code).toBe('LINK_REVOKED');
  });

  it('renders plain recipes with 200 JSON and HTML', async () => {
    const app = buildApp(definerDb(definerRow()), true);
    const res = await app.request(`/public/r/${LINK_TOKEN}`, {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).recipe.title).toBe('Dal');
    const view = await app.request(`/public/r/${LINK_TOKEN}/view`, {}, baseEnv());
    expect(view.status).toBe(200);
    expect(view.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });
});
