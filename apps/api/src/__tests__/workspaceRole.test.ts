// Member-cannot-write at the API enforcement layer (T007, F7 acceptance).
// RLS is the final boundary; this proves workspaceRole.ts rejects a Member
// before any handler/DB write executes — using the same per-route wiring as
// apps/api/src/routes/workspaces.ts (workspaceRole({ permission })). No live
// DB: membership comes from a stubbed DbClient shaped as the middleware reads.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { workspaceRole, BUILTIN_ROLE_PERMISSIONS } from '../middleware/workspaceRole';
import { sendError, ApiError, err } from '../middleware/errors';

const WS_ID = '123e4567-e89b-42d3-a456-426614174000';

function makeDb(member: { roleKey: string } | null): DbClient {
  return {
    query: {
      workspaceMembers: {
        // Middleware passes drizzle callbacks; the stub only needs to return
        // the configured row for whatever and(eq(wm.workspaceId), eq(wm.userId)).
        findFirst: async () => member,
      },
    },
  } as unknown as DbClient;
}

function buildApp(db: DbClient | null, userId = 'user-1') {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', { id: userId, email: `${userId}@choply.app`, role: 'authenticated' });
    await next();
  });
  const ws = new Hono<{ Bindings: Env }>();
  // Mirrors workspaces.ts:133/:/:256 — shared-data mutations declare their permission.
  ws.post('/members', workspaceRole({ permission: 'members.manage' }), (c) => c.json({ ok: true }));
  ws.post('/invites', workspaceRole({ permission: 'members.invite' }), (c) => c.json({ ok: true }));
  ws.post('/join-requests/decline', workspaceRole({ permission: 'members.approve' }), (c) =>
    c.json({ ok: true }),
  );
  ws.get('/audit-log', workspaceRole({ membershipOnly: true }), (c) => c.json({ ok: true }));
  app.route('/ws', ws);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

const post = (app: ReturnType<typeof buildApp>, path: string) =>
  app.request(`/ws${path}`, { method: 'POST', headers: { 'X-Workspace-Id': WS_ID } });

describe('workspaceRole middleware — member cannot write', () => {
  it('Member hits WS_ROLE_REQUIRED on members.manage / invite / approve routes', async () => {
    const app = buildApp(makeDb({ roleKey: 'member' }));
    for (const [path, perm] of [
      ['/members', 'members.manage'],
      ['/invites', 'members.invite'],
      ['/join-requests/decline', 'members.approve'],
    ] as const) {
      const res = await post(app, path);
      expect(res.status).toBe(403);
      const body = (await res.json()) as Record<string, any>;
      expect(body.error.code).toBe('WS_ROLE_REQUIRED');
      expect(body.error.details.requiredPermission).toBe(perm);
    }
  });

  it('Editor cannot manage members but Owner/Admin can', async () => {
    const editor = await post(buildApp(makeDb({ roleKey: 'editor' })), '/members');
    expect(editor.status).toBe(403);
    for (const role of ['owner', 'admin']) {
      const res = await post(buildApp(makeDb({ roleKey: role })), '/members');
      expect(res.status).toBe(200);
    }
  });

  it('non-members are rejected outright (WS_FORBIDDEN)', async () => {
    const res = await post(buildApp(makeDb(null)), '/members');
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('WS_FORBIDDEN');
  });

  it('membership-only routes pass any member (audit log read)', async () => {
    const res = await buildApp(makeDb({ roleKey: 'member' })).request('/ws/audit-log', {
      headers: { 'X-Workspace-Id': WS_ID },
    });
    expect(res.status).toBe(200);
  });

  it('no X-Workspace-Id header → personal scope passthrough', async () => {
    const app = buildApp(null);
    const res = await app.request('/ws/members', { method: 'POST' });
    expect(res.status).toBe(200);
  });

  it('built-in roles never grant members.manage below Admin (defense in depth vs RLS)', () => {
    expect(BUILTIN_ROLE_PERMISSIONS.member).not.toContain('members.manage');
    expect(BUILTIN_ROLE_PERMISSIONS.editor).not.toContain('members.manage');
    expect(BUILTIN_ROLE_PERMISSIONS.admin).toContain('members.manage');
    expect(BUILTIN_ROLE_PERMISSIONS.owner).toContain('billing.manage');
  });

  // docs/10 §3.2 — billing.manage (and the money/destroy surface) is OWNER-only.
  it('Admin ≠ Owner: billing.manage is owner-only, every other perm shared', () => {
    const owner = BUILTIN_ROLE_PERMISSIONS.owner ?? [];
    const admin = BUILTIN_ROLE_PERMISSIONS.admin ?? [];
    expect(owner).toContain('billing.manage');
    expect(admin).not.toContain('billing.manage');
    // Admin keeps the full non-billing surface of the owner role.
    for (const p of owner.filter((x) => x !== 'billing.manage')) expect(admin).toContain(p);
  });

  it('malformed X-Workspace-Id → WS_FORBIDDEN, never a DB roundtrip', async () => {
    const app = buildApp(null);
    const bad = await app.request('/ws/members', {
      method: 'POST',
      headers: { 'X-Workspace-Id': "'; DROP TABLE workspace_members; --" },
    });
    expect(bad.status).toBe(403);
    expect(((await bad.json()) as Record<string, any>).error.code).toBe('WS_FORBIDDEN');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// P0-3 regression: authorization must NOT depend on the client sending
// X-Workspace-Id. Every `/workspaces/:id/...` route declares
// `workspaceRole({ ..., param: 'id' })`, so the workspace is resolved from the
// PATH even when the header is absent. Previously these routes were completely
// unguarded — any authenticated user could add members, change roles, read the
// audit log, or rotate workspace keys just by omitting a header.
// ─────────────────────────────────────────────────────────────────────────────
describe('workspaceRole middleware — path-param scope without the header (P0-3)', () => {
  function buildScopedApp(db: DbClient | null, userId = 'user-1') {
    const app = new Hono<{ Bindings: Env }>();
    app.use('*', async (c, next) => {
      c.set('db', db);
      c.set('user', { id: userId, email: `${userId}@choply.app`, role: 'authenticated' });
      await next();
    });
    const ws = new Hono<{ Bindings: Env }>();
    ws.post('/:id/members', workspaceRole({ permission: 'members.manage', param: 'id' }), (c) => c.json({ ok: true }));
    ws.patch('/:id/members/:userId/role', workspaceRole({ permission: 'members.manage', param: 'id' }), (c) => c.json({ ok: true }));
    ws.post('/:id/invites', workspaceRole({ permission: 'members.invite', param: 'id' }), (c) => c.json({ ok: true }));
    ws.get('/:id/audit-log', workspaceRole({ membershipOnly: true, param: 'id' }), (c) => c.json({ ok: true }));
    ws.post('/:id/rotate-key', workspaceRole({ permission: 'members.manage', param: 'id' }), (c) => c.json({ ok: true }));
    ws.delete('/:id', workspaceRole({ permission: 'billing.manage', param: 'id' }), (c) => c.json({ ok: true }));
    app.route('/workspaces', ws);
    app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
    return app;
  }

  const MUTATIONS = [
    { path: `/workspaces/${WS_ID}/members`, method: 'POST', perm: 'members.manage' },
    { path: `/workspaces/${WS_ID}/members/some-user/role`, method: 'PATCH', perm: 'members.manage' },
    { path: `/workspaces/${WS_ID}/invites`, method: 'POST', perm: 'members.invite' },
    { path: `/workspaces/${WS_ID}/rotate-key`, method: 'POST', perm: 'members.manage' },
  ] as const;

  it('Member is REJECTED with no X-Workspace-Id header at all', async () => {
    const app = buildScopedApp(makeDb({ roleKey: 'member' }));
    for (const { path, method, perm } of MUTATIONS) {
      const res = await app.request(path, { method }); // NOTE: no header
      expect(res.status, `${method} ${path}`).toBe(403);
      const body = (await res.json()) as Record<string, any>;
      expect(body.error.code).toBe('WS_ROLE_REQUIRED');
      expect(body.error.details.requiredPermission).toBe(perm);
    }
  });

  it('non-members are rejected on path-scoped routes without the header', async () => {
    const app = buildScopedApp(makeDb(null));
    const res = await app.request(`/workspaces/${WS_ID}/members`, { method: 'POST' });
    expect(res.status).toBe(403);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('WS_FORBIDDEN');
  });

  it('workspace deletion stays OWNER-only (billing.manage) without the header', async () => {
    const admin = await buildScopedApp(makeDb({ roleKey: 'admin' })).request(`/workspaces/${WS_ID}`, { method: 'DELETE' });
    expect(admin.status).toBe(403);
    const owner = await buildScopedApp(makeDb({ roleKey: 'owner' })).request(`/workspaces/${WS_ID}`, { method: 'DELETE' });
    expect(owner.status).toBe(200);
  });

  it('authorized roles still pass on path-scoped routes without the header', async () => {
    for (const role of ['owner', 'admin']) {
      const app = buildScopedApp(makeDb({ roleKey: role }));
      for (const { path, method } of MUTATIONS) {
        const res = await app.request(path, { method });
        expect(res.status, `${role} ${method} ${path}`).toBe(200);
      }
    }
  });

  it('membership-only path routes admit any member, reject non-members', async () => {
    const member = await buildScopedApp(makeDb({ roleKey: 'member' })).request(`/workspaces/${WS_ID}/audit-log`);
    expect(member.status).toBe(200);
    const outsider = await buildScopedApp(makeDb(null)).request(`/workspaces/${WS_ID}/audit-log`);
    expect(outsider.status).toBe(403);
  });

  it('the resolved workspace id lands in context for downstream handlers', async () => {
    const seen: Array<string | undefined> = [];
    const app = new Hono<{ Bindings: Env }>();
    app.use('*', async (c, next) => {
      c.set('db', makeDb({ roleKey: 'member' }));
      c.set('user', { id: 'u1', email: 'u1@choply.app', role: 'authenticated' });
      await next();
    });
    app.get('/:id/roles', workspaceRole({ membershipOnly: true, param: 'id' }), (c) => {
      seen.push(c.get('workspaceId'));
      return c.json({ ok: true });
    });
    await app.request(`/${WS_ID}/roles`);
    expect(seen).toEqual([WS_ID]);
  });

  it('a non-uuid path param is rejected before any DB lookup', async () => {
    const app = buildScopedApp(makeDb({ roleKey: 'owner' }));
    const res = await app.request('/workspaces/not-a-uuid/members', { method: 'POST' });
    expect(res.status).toBe(403);
  });
});

// P0-10: FR-7.7 audit trail must require `audit.read` (Owner/Admin only),
// not mere membership. It was `membershipOnly`, so any Member role could read
// the full B2B dispute trail.
describe('audit log requires audit.read (FR-7.7)', () => {
  it('a plain Member is rejected on the audit-log route', async () => {
    const app = new Hono<{ Bindings: Env }>();
    app.use('*', async (c, next) => {
      c.set('db', makeDb({ roleKey: 'member' }));
      c.set('user', { id: 'u1', email: 'u1@choply.app', role: 'authenticated' });
      await next();
    });
    app.get(
      '/:id/audit-log',
      workspaceRole({ permission: 'audit.read', param: 'id' }),
      (c) => c.json({ ok: true }),
    );
    app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
    const res = await app.request(`/${WS_ID}/audit-log`);
    expect(res.status).toBe(403);
  });

  it('audit.read is granted to Owner and Admin but not Editor or Member', () => {
    expect(BUILTIN_ROLE_PERMISSIONS.owner).toContain('audit.read');
    expect(BUILTIN_ROLE_PERMISSIONS.admin).toContain('audit.read');
    expect(BUILTIN_ROLE_PERMISSIONS.editor).not.toContain('audit.read');
    expect(BUILTIN_ROLE_PERMISSIONS.member).not.toContain('audit.read');
  });
});
