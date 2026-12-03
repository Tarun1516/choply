// SCIM v2 contract tests (M6, RFC 7644 subset): shared-secret auth,
// Users/Groups CRUD against stubbed DB, plus pure filter/pagination units.
// No network, no live IdP.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { scimRoutes, parseUserFilter, applyUserFilter, paginate, parseGroupFilter } from '../routes/scim';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const SECRET = 'scim-shared-secret';
const W1_ID = '11111111-1111-4111-8111-111111111111';
const W9_ID = '99999999-9999-4999-8999-999999999999';

function buildApp(db: DbClient | null, secret: string | null = SECRET) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('db', db);
    await next();
  });
  app.route('/scim', scimRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  const env = {
    R2_PUBLIC_BASE: 'https://r2.example',
    ...(secret === null ? {} : { SCIM_TOKEN: secret }),
    SCIM_ENABLED: 'true',
    SCIM_WORKSPACE_ID: W1_ID,
  } as unknown as Env;
  return { app, env };
}

const auth = { Authorization: `Bearer ${SECRET}` };

 
function makeDb(over: Record<string, any> = {}): DbClient {
  const wrote: Array<{ table: string; values: unknown }> = [];
  const db = {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (t: any) => ({
       
      values: (v: any) => {
        wrote.push({ table: String(t?.name ?? t), values: v });
        const returning = async () => {
          if (Array.isArray(v)) return v.map((row) => ({ id: (row as { id?: string }).id ?? 'new-id' }));
          return [{ id: (v as { id?: string }).id ?? 'new-id' }];
        };
        return { returning };
      },
    }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: async (_w: any) => [] }) }),
     
    delete: (_t: any) => ({ where: async (_w: any) => [] }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
  (db as unknown as { __wrote: unknown }).__wrote = wrote;
  return db;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

const P1 = { id: 'u-1', email: 'chef@acme.example', displayName: 'Chef Acme' };
const P2 = { id: 'u-2', email: 'sous@acme.example', displayName: 'Sous Chef' };
const M1 = { workspaceId: W1_ID, userId: 'u-1', roleKey: 'owner' };
const M2 = { workspaceId: W1_ID, userId: 'u-2', roleKey: 'member' };
const W1 = { id: W1_ID, name: 'Acme Kitchen', deletedAt: null, ownerId: 'u-1' };

describe('SCIM auth (tenant-bound secret, fail-closed)', () => {
  it('missing Authorization header → 401', async () => {
    const { app, env } = buildApp(makeDb());
    const res = await app.request('/scim/v2/Users', {}, env);
    expect(res.status).toBe(401);
  });

  it('wrong token → 401', async () => {
    const { app, env } = buildApp(makeDb());
    const res = await app.request('/scim/v2/Users', { headers: { Authorization: 'Bearer wrong' } }, env);
    expect(res.status).toBe(401);
  });

  it('unconfigured SCIM_TOKEN fails closed', async () => {
    const { app, env } = buildApp(makeDb(), null);
    const res = await app.request('/scim/v2/Users', { headers: auth }, env);
    expect(res.status).toBe(502);
  });
});

  it('SCIM disabled is rejected even with a valid token', async () => {
    const { app, env } = buildApp(makeDb());
    (env as { SCIM_ENABLED?: string }).SCIM_ENABLED = 'false';
    const res = await app.request('/scim/v2/Users', { headers: auth }, env);
    expect(res.status).toBe(502);
  });

  it('an unknown token is rejected', async () => {
    const { app, env } = buildApp(makeDb());
    const res = await app.request('/scim/v2/Users', { headers: { Authorization: 'Bearer nope' } }, env);
    expect(res.status).toBe(401);
  });
describe('SCIM Users list (RFC 7644 filter + pagination)', () => {
  function usersDb() {
    return makeDb({ profiles: q(null, [P1, P2]), workspaceMembers: q(null, [M1, M2]) });
  }

  it('lists all users with totalResults envelope', async () => {
    const { app, env } = buildApp(usersDb());
    const res = await app.request('/scim/v2/Users', { headers: auth }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.totalResults).toBe(2);
    expect(body.Resources).toHaveLength(2);
    expect(body.schemas[0]).toContain('ListResponse');
  });

  it('filters userName eq (case-insensitive)', async () => {
    const { app, env } = buildApp(usersDb());
    const res = await app.request(
      '/scim/v2/Users?filter=' + encodeURIComponent('userName eq "CHEF@acme.example"'),
      { headers: auth },
      env,
    );
    const body = (await res.json()) as Record<string, any>;
    expect(body.totalResults).toBe(1);
    expect(body.Resources[0].userName).toBe('chef@acme.example');
  });

  it('paginates with startIndex/count (1-based)', async () => {
    const { app, env } = buildApp(usersDb());
    const res = await app.request('/scim/v2/Users?startIndex=2&count=1', { headers: auth }, env);
    const body = (await res.json()) as Record<string, any>;
    expect(body.totalResults).toBe(2);
    expect(body.startIndex).toBe(2);
    expect(body.Resources).toHaveLength(1);
    expect(body.Resources[0].id).toBe('u-2');
  });

  it('rejects a workspaceId outside the token binding', async () => {
    const { app, env } = buildApp(makeDb());
    const res = await app.request(`/scim/v2/Users?workspaceId=${W9_ID}`, { headers: auth }, env);
    expect(res.status).toBe(403);
  });

  it('GET one user resolves role from membership', async () => {
    const db = makeDb({ profiles: q(P1), workspaceMembers: q(null, [M1]) });
    const { app, env } = buildApp(db);
    const res = await app.request('/scim/v2/Users/u-1', { headers: auth }, env);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).roles[0].value).toBe('owner');
  });

  it('GET a user who is not a member of the bound workspace → 404', async () => {
    const db = makeDb({ profiles: q(P2), workspaceMembers: q(null, [M1]) });
    const { app, env } = buildApp(db);
    const res = await app.request('/scim/v2/Users/u-2', { headers: auth }, env);
    expect(res.status).toBe(404);
  });

  it('GET unknown user → 404', async () => {
    const { app, env } = buildApp(makeDb());
    const res = await app.request('/scim/v2/Users/nope', { headers: auth }, env);
    expect(res.status).toBe(404);
  });
});

describe('SCIM Users provision/update/deprovision', () => {
  it('POST provisions idempotently (existing email reused, 201)', async () => {
    const db = makeDb({ profiles: q(P1), workspaceMembers: q(null, [M1]) });
    const { app, env } = buildApp(db);
    const res = await app.request(
      '/scim/v2/Users',
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: 'chef@acme.example', active: true }),
      },
      env,
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe('u-1');
  });

  it('POST creates a profile + membership for a new email', async () => {
    const db = makeDb({ profiles: q(null, []), workspaceMembers: q(null, []) });
    const { app, env } = buildApp(db);
    const res = await app.request(
      '/scim/v2/Users',
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userName: 'new@acme.example',
          name: { givenName: 'New', familyName: 'Cook' },
          'urn:choply:workspaceId': W1_ID,
        }),
      },
      env,
    );
    expect(res.status).toBe(201);
    const wrote = (db as unknown as { __wrote: Array<{ table: string }> }).__wrote;
    expect(wrote.length).toBeGreaterThanOrEqual(2);
  });

  it('PATCH active=false deactivates (204-path returns active=false)', async () => {
    const db = makeDb({ profiles: q(P1), workspaceMembers: q(null, [M1]) });
    const { app, env } = buildApp(db);
    const res = await app.request(
      '/scim/v2/Users/u-1',
      {
        method: 'PATCH',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ Operations: [{ op: 'replace', path: 'active', value: false }] }),
      },
      env,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).active).toBe(false);
  });

  it('PATCH displayName updates the profile', async () => {
    const db = makeDb({ profiles: q(P1), workspaceMembers: q(null, [M1]) });
    const { app, env } = buildApp(db);
    const res = await app.request(
      '/scim/v2/Users/u-1',
      {
        method: 'PATCH',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ Operations: [{ op: 'replace', path: 'displayName', value: 'Head Chef' }] }),
      },
      env,
    );
    expect(res.status).toBe(200);
  });

  it('DELETE deprovisions → 204', async () => {
    const { app, env } = buildApp(makeDb({ profiles: q(P1), workspaceMembers: q(null, [M1]) }));
    const res = await app.request('/scim/v2/Users/u-1', { method: 'DELETE', headers: auth }, env);
    expect(res.status).toBe(204);
  });
});

describe('SCIM Groups (workspaces)', () => {
  function groupsDb() {
    return makeDb({
      workspaces: q(W1, [W1]),
      workspaceMembers: q(null, [M1, M2]),
      profiles: q(null, [P1, P2]),
    });
  }

  it('lists groups with members', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request('/scim/v2/Groups', { headers: auth }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.totalResults).toBe(1);
    expect(body.Resources[0].displayName).toBe('Acme Kitchen');
    expect(body.Resources[0].members).toHaveLength(2);
  });

  it('filters displayName eq', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(
      '/scim/v2/Groups?filter=' + encodeURIComponent('displayName eq "Acme Kitchen"'),
      { headers: auth },
      env,
    );
    expect(((await res.json()) as Record<string, any>).totalResults).toBe(1);
  });

  it('GET a different workspace is forbidden', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(`/scim/v2/Groups/${W9_ID}`, { headers: auth }, env);
    expect(res.status).toBe(403);
  });

  it('GET one group resolves member display names', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(`/scim/v2/Groups/${W1_ID}`, { headers: auth }, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.members[0].display).toBe('Chef Acme');
  });

  it('POST workspace creation is denied even without members', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(
      '/scim/v2/Groups',
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'New Outlet' }),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it('POST workspace creation is denied before member lookup', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(
      '/scim/v2/Groups',
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'New Outlet', members: [{ value: '123e4567-e89b-42d3-a456-426614174000' }] }),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it('POST workspace creation is rejected for a tenant token', async () => {
    const ownerId = '123e4567-e89b-42d3-a456-426614174000';
    const memberId = '223e4567-e89b-42d3-a456-426614174000';
    const db = makeDb({
      workspaces: q(W1, [W1]),
      workspaceMembers: q(null, [M1, M2]),
      profiles: q(null, [
        { id: ownerId, email: 'owner@acme.example', displayName: 'Owner' },
        { id: memberId, email: 'member@acme.example', displayName: 'Member' },
      ]),
    });
    const { app, env } = buildApp(db);
    const res = await app.request(
      '/scim/v2/Groups',
      {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: 'Outlet 2', members: [{ value: ownerId }, { value: memberId }] }),
      },
      env,
    );
    expect(res.status).toBe(403);
  });

  it('DELETE is rejected for a tenant token', async () => {
    const { app, env } = buildApp(groupsDb());
    const res = await app.request(`/scim/v2/Groups/${W1_ID}`, { method: 'DELETE', headers: auth }, env);
    expect(res.status).toBe(403);
  });
});

describe('SCIM pure helpers', () => {
  it('parseUserFilter understands the IdP subset', () => {
    expect(parseUserFilter(undefined)).toEqual({ kind: 'none', value: '' });
    expect(parseUserFilter('userName eq "a@b.co"')).toEqual({ kind: 'userName', value: 'a@b.co' });
    expect(parseUserFilter('emails.value eq "a@b.co"')).toEqual({ kind: 'email', value: 'a@b.co' });
    expect(parseUserFilter('active eq true')).toEqual({ kind: 'active', value: 'true' });
    expect(parseUserFilter('nickName eq "x"').kind).toBe('unsupported');
  });

  it('applyUserFilter matches emails case-insensitively', () => {
    const rows = [
      { id: '1', email: 'A@b.co', displayName: null, role: 'member', active: true },
      { id: '2', email: 'c@d.co', displayName: null, role: 'member', active: false },
    ];
    expect(applyUserFilter(rows, { kind: 'userName', value: 'a@B.co' })).toHaveLength(1);
    expect(applyUserFilter(rows, { kind: 'active', value: 'false' }).map((r) => r.id)).toEqual(['2']);
  });

  it('paginate is 1-based per RFC 7644 §3.4.2.4', () => {
    expect(paginate([1, 2, 3], 2, 1)).toEqual([2]);
    expect(paginate([1, 2, 3], 1, 50)).toEqual([1, 2, 3]);
  });

  it('parseGroupFilter understands displayName eq', () => {
    expect(parseGroupFilter(undefined)).toEqual({ displayName: null });
    expect(parseGroupFilter('displayName eq "Acme"')).toEqual({ displayName: 'Acme' });
  });
});
