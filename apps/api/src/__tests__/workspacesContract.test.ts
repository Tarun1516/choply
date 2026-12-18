// Workspace contract tests — creation gate, invites lifecycle, role
// changes, join requests, audit log, custom roles, removal, ownership
// transfer, delete/restore (API spec §2.10, F7). Real workspaceRoutes +
// stubbed DB (workspaceRole middleware runs for real).
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { workspaceRoutes } from '../routes/workspaces';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const OTHER = 'user-2';
const WS_ID = '123e4567-e89b-42d3-a456-426614174000';
const INVITE_ID = '223e4567-e89b-42d3-a456-426614174000';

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
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

function selectChain(rows: unknown[] = []) {
   
  const chain: any = {
    from: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    offset: () => chain,
    then: (resolve: (v: unknown[]) => void) => resolve(rows),
  };
  return chain;
}

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}): DbClient {
  const db = {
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
    select: () => selectChain([]),
  } as unknown as DbClient;
   
  (db as any).transaction = async (cb: any) => cb(db);
  return db;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/workspaces', workspaceRoutes);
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

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

const ownerDb = (over: Record<string, never> | Record<string, unknown> = {}) =>
  makeDb({ workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'owner' }), ...(over as Record<string, unknown>) });

describe('workspace creation + listing', () => {
  it('free tier cannot create workspaces (402)', async () => {
    const app = buildApp(makeDb({ subscriptions: q(null) }));
    const res = await app.request('/workspaces', json({ name: 'Home', type: 'home' }), baseEnv());
    expect(res.status).toBe(402);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('ENTITLEMENT_PLAN_REQUIRED');
  });

  it('rejects bad workspace types with 400', async () => {
    const app = buildApp(makeDb({ subscriptions: q({ planTier: 'pro', status: 'active' }) }));
    const res = await app.request('/workspaces', json({ name: 'H', type: 'igloo' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('creates with 201 and lists memberships with 200', async () => {
    const created = buildApp(
      makeDb(
        { subscriptions: q({ planTier: 'pro', status: 'active' }) },
        { insert: [{ id: WS_ID, name: 'Home', type: 'home', planTier: 'pro', seatsIncluded: 2 }] },
      ),
    );
    const res = await created.request('/workspaces', json({ name: 'Home', type: 'home' }), baseEnv());
    expect(res.status).toBe(201);
    const listed = buildApp(
      makeDb({
        workspaceMembers: q(null, [{ workspaceId: WS_ID, userId: USER, roleKey: 'owner' }]),
        workspaces: q({ id: WS_ID, name: 'Home', type: 'home', planTier: 'pro', seatsIncluded: 2, deletedAt: null }),
      }),
    );
    const list = await listed.request('/workspaces', {}, baseEnv());
    expect(list.status).toBe(200);
    expect(((await list.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('detail requires membership (403 for outsiders)', async () => {
    const outsider = buildApp(makeDb({ workspaceMembers: q(null) }));
    const denied = await outsider.request(`/workspaces/${WS_ID}`, { headers: { 'X-Workspace-Id': WS_ID } }, baseEnv());
    expect(denied.status).toBe(403);
    const member = buildApp(
      makeDb({
        workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'member' }),
        workspaces: q({ id: WS_ID, name: 'H', type: 'home', planTier: 'pro', seatsIncluded: 2, deletedAt: null }),
      }),
    );
    const res = await member.request(`/workspaces/${WS_ID}`, { headers: { 'X-Workspace-Id': WS_ID } }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).me.role).toBe('member');
  });
});

describe('invites lifecycle', () => {
  const wsHeaders = { 'X-Workspace-Id': WS_ID };

  it('invite validates email with 400 and sends with 201', async () => {
    const bad = buildApp(ownerDb());
    const invalid = await bad.request(
      `/workspaces/${WS_ID}/invites`,
      { ...json({ email: 'not-an-email', role: 'member' }), headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(invalid.status).toBe(400);
    const senderApp = buildApp(
      makeDb(
        {
          workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'owner' }),
          workspaces: q({ id: WS_ID, ownerId: USER }),
        },
        { insert: [{ id: INVITE_ID, expiresAt: new Date() }] },
      ),
    );
    const res = await senderApp.request(
      `/workspaces/${WS_ID}/invites`,
      { ...json({ email: 'friend@x.com', role: 'member' }), headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).inviteId).toBe(INVITE_ID);
  });

  it('an admin cannot invite an owner (403 privilege escalation)', async () => {
    const db = makeDb({
      workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'admin' }),
      workspaces: q({ id: WS_ID, ownerId: OTHER }),
    });
    const app = buildApp(db);
    const res = await app.request(
      `/workspaces/${WS_ID}/invites`,
      { ...json({ email: 'friend@x.com', role: 'owner' }), headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(res.status).toBe(403);
  });

  it('non-members cannot invite (403)', async () => {
    const app = buildApp(makeDb({ workspaceMembers: q(null) }));
    const res = await app.request(
      `/workspaces/${WS_ID}/invites`,
      { ...json({ email: 'f@x.com', role: 'member' }), headers: { 'X-Workspace-Id': WS_ID, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(res.status).toBe(403);
  });

  it('accept 404s missing invites and 410s expired ones', async () => {
    const missing = buildApp(makeDb({ workspaceInvites: q(null) }));
    const nf = await missing.request(`/workspaces/invites/${INVITE_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(nf.status).toBe(404);
    const expired = buildApp(
      makeDb({ workspaceInvites: q({ id: INVITE_ID, workspaceId: WS_ID, email: 'u1@x', status: 'pending', expiresAt: new Date(Date.now() - 1000) }) }),
    );
    const gone = await expired.request(`/workspaces/invites/${INVITE_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(gone.status).toBe(410);
    expect(((await gone.json()) as Record<string, any>).error.code).toBe('INVITE_EXPIRED');
  });

  it('accept joins with 200 and decline resolves with 204', async () => {
    const invite = { id: INVITE_ID, workspaceId: WS_ID, email: 'u1@x', status: 'pending', roleKey: 'member', invitedBy: OTHER, expiresAt: new Date(Date.now() + 86_400_000) };
    const joiner = buildApp(
      makeDb({
        workspaceInvites: q(invite),
        profiles: q({ id: USER }),
        workspaces: q({ seatsIncluded: 5 }),
        workspaceMembers: q(null, []),
      }),
    );
    const res = await joiner.request(`/workspaces/invites/${INVITE_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    const decliner = buildApp(makeDb({ workspaceInvites: q(invite) }));
    const gone = await decliner.request(`/workspaces/invites/${INVITE_ID}/decline`, { method: 'POST' }, baseEnv());
    expect(gone.status).toBe(204);
  });

  it('resend/revoke require membership in the invite workspace', async () => {
    const invite = { id: INVITE_ID, workspaceId: WS_ID, email: 'f@x.com', status: 'pending' };
    const stranger = buildApp(makeDb({ workspaceInvites: q(invite), workspaceMembers: q(null) }));
    const resend = await stranger.request(`/workspaces/invites/${INVITE_ID}/resend`, { method: 'POST' }, baseEnv());
    expect(resend.status).toBe(403);
    const revoke = await stranger.request(`/workspaces/invites/${INVITE_ID}`, { method: 'DELETE' }, baseEnv());
    expect(revoke.status).toBe(403);
  });

  it('revoke resolves pending invites with 204 and 409s resolved ones', async () => {
    const pending = buildApp(
      ownerDb({ workspaceInvites: q({ id: INVITE_ID, workspaceId: WS_ID, email: 'f@x.com', status: 'pending' }) } as Record<string, unknown>),
    );
    const res = await pending.request(`/workspaces/invites/${INVITE_ID}`, { method: 'DELETE', headers: { 'X-Workspace-Id': WS_ID } }, baseEnv());
    expect(res.status).toBe(204);
    const done = buildApp(
      ownerDb({ workspaceInvites: q({ id: INVITE_ID, workspaceId: WS_ID, email: 'f@x.com', status: 'accepted' }) } as Record<string, unknown>),
    );
    const conflict = await done.request(`/workspaces/invites/${INVITE_ID}`, { method: 'DELETE', headers: { 'X-Workspace-Id': WS_ID } }, baseEnv());
    expect(conflict.status).toBe(409);
  });
});

describe('join requests', () => {
  const REQ_ID = '323e4567-e89b-42d3-a456-426614174000';

  it('decline requires members.approve in the request workspace', async () => {
    const req = { id: REQ_ID, workspaceId: WS_ID, requesterId: OTHER, status: 'pending' };
    const stranger = buildApp(makeDb({ workspaceJoinRequests: q(req), workspaceMembers: q(null) }));
    const denied = await stranger.request(`/workspaces/join-requests/${REQ_ID}/decline`, { method: 'POST' }, baseEnv());
    expect(denied.status).toBe(403);

    const owner = buildApp(makeDb({
      workspaceJoinRequests: q(req),
      workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'owner' }),
      workspaceRoles: q(null),
    }));
    const ok = await owner.request(`/workspaces/join-requests/${REQ_ID}/decline`, { method: 'POST' }, baseEnv());
    expect(ok.status).toBe(204);
  });
});

describe('roles / audit / removal / ownership', () => {
  const wsHeaders = { 'X-Workspace-Id': WS_ID };

  it('role change refuses owner demotion (403) and applies with 200', async () => {
    const ws = { id: WS_ID, ownerId: USER, deletedAt: null };
    const demote = buildApp(
      ownerDb({
        workspaces: q(ws),
        workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'owner' }),
      } as Record<string, unknown>),
    );
    const denied = await demote.request(
      `/workspaces/${WS_ID}/members/${USER}/role`,
      { ...json({ role: 'member' }), method: 'PATCH', headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(denied.status).toBe(403);
    const memberRow = { workspaceId: WS_ID, userId: OTHER, roleKey: 'member' };
    const memberQueue = [
      { workspaceId: WS_ID, userId: USER, roleKey: 'owner' },
      memberRow,
    ];
    const apply = buildApp(
      makeDb({
        workspaces: q({ ...ws, ownerId: USER }),
        workspaceMembers: {
          findFirst: async () => memberQueue.shift() ?? null,
          findMany: async () => [memberRow],
        },
      }),
    );
    const res = await apply.request(
      `/workspaces/${WS_ID}/members/${OTHER}/role`,
      { ...json({ role: 'admin' }), method: 'PATCH', headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(res.status).toBe(200);
  });

  it('custom roles require Team (402 for pro)', async () => {
    const app = buildApp(
      ownerDb({ subscriptions: q({ planTier: 'pro', status: 'active' }) } as Record<string, unknown>),
    );
    const res = await app.request(
      `/workspaces/${WS_ID}/roles`,
      { ...json({ name: 'Sous', permissions: ['recipes.read'] }), headers: { ...wsHeaders, 'Content-Type': 'application/json' } },
      baseEnv(),
    );
    expect(res.status).toBe(402);
  });

  it('audit log lists with 200', async () => {
    const app = buildApp(
      ownerDb({
        workspaces: q({ planTier: 'team' }),
        subscriptions: q({ planTier: 'team', status: 'active', currentPeriodEnd: new Date(Date.now() + 86_400_000), gracePeriodEndsAt: null }),
        workspaceAuditLog: q(null, [{ id: 'a1', actorId: USER, action: 'ws.created', target: null, createdAt: new Date() }]),
      } as Record<string, unknown>),
    );
    const res = await app.request(`/workspaces/${WS_ID}/audit-log`, { headers: wsHeaders }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('self-leave removes with 204; owners cannot be removed by others (403)', async () => {
    const leave = buildApp(
      makeDb({
        workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'member' }),
        workspaces: q({ id: WS_ID, ownerId: OTHER, deletedAt: null }),
      }),
    );
    const res = await leave.request(`/workspaces/${WS_ID}/members/${USER}`, { method: 'DELETE' }, baseEnv());
    expect(res.status).toBe(204);
    const evict = buildApp(
      makeDb({
        workspaceMembers: q({ workspaceId: WS_ID, userId: USER, roleKey: 'admin' }),
        workspaces: q({ id: WS_ID, ownerId: OTHER, deletedAt: null }),
      }),
    );
    const denied = await evict.request(`/workspaces/${WS_ID}/members/${OTHER}`, { method: 'DELETE' }, baseEnv());
    expect(denied.status).toBe(403);
  });

  it('transfer requires password re-auth (400 without)', async () => {
    const app = buildApp(
      makeDb({ workspaces: q({ id: WS_ID, ownerId: USER, deletedAt: null }) }),
    );
    const res = await app.request(`/workspaces/${WS_ID}/members/${OTHER}/transfer-owner`, json({}), baseEnv());
    expect(res.status).toBe(400);
  });

  it('delete requires ownership (403) and restores with 200', async () => {
    const stranger = buildApp(
      ownerDb({ workspaces: q({ id: WS_ID, ownerId: OTHER, deletedAt: null }) } as Record<string, unknown>),
    );
    const denied = await stranger.request(`/workspaces/${WS_ID}`, { method: 'DELETE', headers: wsHeaders }, baseEnv());
    expect(denied.status).toBe(403);
    const owner = buildApp(makeDb({ workspaces: q({ id: WS_ID, ownerId: USER, deletedAt: new Date() }) }));
    const res = await owner.request(`/workspaces/${WS_ID}/restore`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).restored).toBe(true);
  });
});

// FR-7.1 settings.update — PATCH /workspaces/:id (rename / avatar / joinability).
describe('workspace settings (PATCH /:id)', () => {
  const ws = { id: WS_ID, ownerId: USER, name: 'Home', type: 'home', planTier: 'pro', searchable: true, avatarUrl: null, deletedAt: null };
  const updated = { id: WS_ID, name: 'Renamed', avatarUrl: null, searchable: true, type: 'home', planTier: 'pro' };
  const patch = (role: string | null, body: unknown, ownerId = USER) => {
    const db = makeDb(
      {
        workspaces: q({ ...ws, ownerId }),
        workspaceMembers: role ? q({ workspaceId: WS_ID, userId: USER, roleKey: role }) : q(null),
      },
      { update: [updated] },
    );
    return buildApp(db).request(
      `/workspaces/${WS_ID}`,
      { ...json(body), method: 'PATCH', headers: { 'Content-Type': 'application/json' } },
      baseEnv(),
    );
  };

  it('owner renames with 200 and echoes the new name', async () => {
    const res = await patch('owner', { name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).name).toBe('Renamed');
  });

  it('admin can rename (has members.manage) with 200', async () => {
    expect((await patch('admin', { name: 'Renamed' })).status).toBe(200);
  });

  it('editor is refused (403 WS_ROLE_REQUIRED) — settings.update is owner+admin', async () => {
    const res = await patch('editor', { name: 'Renamed' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('WS_ROLE_REQUIRED');
  });

  it('non-member is refused (403 WS_FORBIDDEN)', async () => {
    const res = await patch(null, { name: 'Renamed' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('WS_FORBIDDEN');
  });

  it('joinability (searchable) is owner-only — admin gets 403', async () => {
    expect((await patch('admin', { searchable: false }, OTHER)).status).toBe(403);
    expect((await patch('owner', { searchable: false }, USER)).status).toBe(200);
  });

  it('empty body is a validation error (400)', async () => {
    expect((await patch('owner', {})).status).toBe(400);
  });
});
