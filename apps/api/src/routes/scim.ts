// SCIM v2 (RFC 7644 subset) — M6 enterprise provisioning.
//
// Choply exposes a SCIM 2.0 endpoint for IdPs (Okta, Entra ID, Google
// Workspace) to provision, update, and deprovision workspace members
// automatically. Auth uses a per-workspace shared secret (the same
// SSO_SECRET used for SAML HMAC) passed in the Authorization header.
//
// Endpoints (IdP-used surface):
//   GET    /scim/v2/Users             list (filter + pagination)
//   GET    /scim/v2/Users/:id         fetch one
//   POST   /scim/v2/Users             create (provision)
//   PATCH  /scim/v2/Users/:id         partial update (active / name / email / role)
//   DELETE /scim/v2/Users/:id         deactivate (remove from workspace_members;
//                                     the profile row is retained for audit)
//   GET    /scim/v2/Groups            list workspaces (filter + pagination)
//   GET    /scim/v2/Groups/:id        fetch one workspace + members
//   POST   /scim/v2/Groups            create a workspace (first member = owner)
//   PATCH  /scim/v2/Groups/:id        rename / add-remove members
//   DELETE /scim/v2/Groups/:id        soft-delete (sets deleted_at)
//
// Mapping: SCIM Users ↔ profiles (+ workspace_members for org binding);
// SCIM Groups ↔ workspaces (+ workspace_members for membership). No new
// tables — everything rides on the existing docs/05 schema.
//
// Filtering (RFC 7644 §3.4.2 subset — the operators Okta/Entra actually
// send): `userName eq "…"`, `emails.value eq "…"`, `emails eq "…"`,
// `active eq true|false`, `displayName eq "…"` (Groups). Pagination follows
// §3.4.2.4 (`startIndex` 1-based, `count`, `totalResults`, `itemsPerPage`).
// Filtering/pagination run in the route over the tenant candidate set: user
// directories per workspace are small (tens/hundreds of rows) so this stays
// a single indexed profiles scan; push the predicate into SQL if a tenant
// ever exceeds low-thousands of users.
//
// The shared secret in `ssoSecret` is provisioned out-of-band at IdP
// onboarding and matched via timing-safe comparison; SCIM traffic is bounded
// by a dedicated rate-limit bucket (below) and an optional per-IP allowlist
// (`SCIM_ALLOWED_IPS`) enforced in the auth middleware.

import { Hono } from 'hono';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { err } from '../middleware/errors';
import { rateLimit } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';
import { getPrivilegedDb } from '../db';

export const scimRoutes = new Hono<{ Bindings: Env }>();

// Dedicated bucket (60 rpm/IP) — IdP sync loops are chatty and must not
// crowd out the general API budget. Runs before auth so flooded IPs are
// shed before the DB sees them.
scimRoutes.use('*', rateLimit({ bucket: 'scim', perPlanRpm: { free: 60 } }));

// ── Auth: tenant-bound, opt-in, timing-safe ──────────────────────────────
// SCIM is NOT a global admin API. One deployment token maps to exactly one
// workspace (`SCIM_WORKSPACE_ID`); every handler below is forced to that
// workspace, and any request naming a different tenant is rejected. This
// replaces the old global-SSO_SECRET check that let one IdP credential read or
// mutate every workspace.
declare module 'hono' {
  interface ContextVariableMap {
    scimWorkspaceId: string;
  }
}

scimRoutes.use('*', async (c, next) => {
  if (c.env.SCIM_ENABLED !== 'true') {
    throw err.provider('SCIM is disabled on this deployment');
  }
  const workspaceId = c.env.SCIM_WORKSPACE_ID ?? '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workspaceId)) {
    throw err.provider('SCIM_WORKSPACE_ID is not configured');
  }
  const allowedIps = (c.env.SCIM_ALLOWED_IPS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedIps.length > 0) {
    const sourceIp = c.req.header('CF-Connecting-IP') ?? '';
    if (!allowedIps.includes(sourceIp)) {
      throw err.forbidden('SCIM source IP not allowlisted');
    }
  }
  const expected = c.env.SCIM_TOKEN ?? '';
  if (!expected) {
    throw err.provider('SCIM is not configured (SCIM_TOKEN missing)');
  }
  const header = c.req.header('authorization') ?? '';
  const m = /^Bearer\s+([^\s]+)$/.exec(header);
  if (!m) throw err.authRequired('Missing or malformed Authorization header');
  const provided = m[1]!;
  // Both sides must be the same length for timingSafeEqual.
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw err.authInvalid('Invalid SCIM token');
  }
  const requested = c.req.query('workspaceId');
  if (requested && requested !== workspaceId) {
    throw err.forbidden('SCIM token is scoped to a different workspace');
  }
  c.set('scimWorkspaceId', workspaceId);
  // SCIM lists tenant members with their emails, so this request runs on the
  // SEPARATE privileged connection (DATABASE_URL_PRIVILEGED) instead of the
  // ordinary one. It is a distinct credential, not a role switch the ordinary
  // session could perform (see db.ts getPrivilegedDb).
  const privileged = getPrivilegedDb(c.env);
  if (privileged) c.set('db', privileged);
  await next();
});

// ── Schemas (subset of SCIM 2.0 user/group schema) ───────────────────────
const scimUserSchema = z.object({
  schemas: z.array(z.string()).optional(),
  userName: z.string().email(),
  name: z
    .object({
      givenName: z.string().optional(),
      familyName: z.string().optional(),
    })
    .optional(),
  emails: z
    .array(z.object({ value: z.string().email(), primary: z.boolean().optional() }))
    .optional(),
  active: z.boolean().optional(),
  // Choply extension: workspace id (the IdP must specify which Choply
  // workspace the user belongs to). This is non-standard but every IdP
  // we have seen supports passing extension attributes.
  'urn:choply:workspaceId': z.string().uuid().optional(),
});

const scimPatchSchema = z.object({
  schemas: z.array(z.string()).optional(),
  Operations: z.array(
    z.object({
      op: z.enum(['replace', 'add', 'remove']),
      path: z.string().optional(),
      value: z.unknown().optional(),
    }),
  ),
});

const scimGroupSchema = z.object({
  schemas: z.array(z.string()).optional(),
  displayName: z.string().min(1).max(80),
  members: z
    .array(z.object({ value: z.string().uuid(), display: z.string().optional() }))
    .optional(),
  // Choply extension: workspace type for newly provisioned groups.
  'urn:choply:type': z.enum(['home', 'cloud_kitchen', 'hotel', 'restaurant']).optional(),
});

const listQuerySchema = z.object({
  filter: z.string().optional(),
  startIndex: z.coerce.number().int().min(1).default(1),
  count: z.coerce.number().int().min(1).max(200).default(50),
});

// ── Pure helpers (RFC 7644 subset — unit-tested, no DB) ──────────────────
export interface ParsedUserFilter {
  kind: 'userName' | 'email' | 'active' | 'none' | 'unsupported';
  value: string;
}

/** Parse the IdP-sent `filter` query param into a structured predicate. */
export function parseUserFilter(filter: string | undefined): ParsedUserFilter {
  if (!filter || filter.trim() === '') return { kind: 'none', value: '' };
  let m = /^\s*userName\s+eq\s+"([^"]+)"\s*$/i.exec(filter);
  if (m) return { kind: 'userName', value: m[1]! };
  m = /^\s*emails\.value\s+eq\s+"([^"]+)"\s*$/i.exec(filter);
  if (m) return { kind: 'email', value: m[1]! };
  m = /^\s*emails\s+eq\s+"([^"]+)"\s*$/i.exec(filter);
  if (m) return { kind: 'email', value: m[1]! };
  m = /^\s*active\s+eq\s+(true|false)\s*$/i.exec(filter);
  if (m) return { kind: 'active', value: m[1]!.toLowerCase() };
  return { kind: 'unsupported', value: filter };
}

export interface ScimUserRow {
  id: string;
  email: string;
  displayName: string | null;
  role: string;
  active: boolean;
}

/** Apply a parsed user filter to candidate rows (case-insensitive email). */
export function applyUserFilter(rows: ScimUserRow[], f: ParsedUserFilter): ScimUserRow[] {
  switch (f.kind) {
    case 'none':
    case 'unsupported':
      return rows;
    case 'userName':
    case 'email':
      return rows.filter((r) => r.email.toLowerCase() === f.value.toLowerCase());
    case 'active':
      return rows.filter((r) => (f.value === 'true' ? r.active : !r.active));
  }
}

/** RFC 7644 §3.4.2.4 pagination slice (1-based startIndex). */
export function paginate<T>(rows: T[], startIndex: number, count: number): T[] {
  return rows.slice(startIndex - 1, startIndex - 1 + count);
}

export function parseGroupFilter(filter: string | undefined): { displayName: string | null } {
  if (!filter) return { displayName: null };
  const m = /^\s*displayName\s+eq\s+"([^"]+)"\s*$/i.exec(filter);
  if (m) return { displayName: m[1]! };
  return { displayName: null };
}

// ── Serializers ──────────────────────────────────────────────────────────
function toScimUser(p: { id: string; email: string; displayName: string | null; role: string; active: boolean }) {
  const display = p.displayName ?? p.email;
  const [given, ...rest] = display.split(' ');
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
    id: p.id,
    userName: p.email,
    name: { givenName: given ?? '', familyName: rest.join(' ') || '' },
    emails: [{ value: p.email, primary: true }],
    active: p.active,
    roles: [{ value: p.role, primary: true }],
  };
}

function toScimGroup(g: {
  id: string;
  displayName: string;
  members: Array<{ value: string; display?: string }>;
}) {
  return {
    schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
    id: g.id,
    displayName: g.displayName,
    members: g.members,
  };
}

function listEnvelope(startIndex: number, count: number, total: number, resources: unknown[]) {
  return {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
    totalResults: total,
    itemsPerPage: count,
    startIndex,
    Resources: resources,
  };
}

type ProfileRow = { id: string; email: string | null; displayName: string | null };
type MemberRow = { workspaceId: string; userId: string; roleKey: string };
type WorkspaceRow = { id: string; name: string; ownerId?: string; deletedAt?: Date | string | null };

// ── Users ────────────────────────────────────────────────────────────────
/** Every handler must operate on the token's bound workspace. */
function boundWorkspace(c: { get: (k: 'scimWorkspaceId') => string }): string {
  return c.get('scimWorkspaceId');
}

async function memberRole(db: DbClient, workspaceId: string, userId: string): Promise<string | null> {
  const rows = (await db.query.workspaceMembers.findMany({
    where: (m, { and: a, eq: e }) => a(e(m.workspaceId, workspaceId), e(m.userId, userId)),
  }).catch(() => [])) as MemberRow[];
  return rows.find((m) => m.workspaceId === workspaceId && m.userId === userId)?.roleKey ?? null;
}

/** GET /scim/v2/Users — list users in the bound tenant. */
scimRoutes.get('/v2/Users', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const q = listQuerySchema.parse({
    filter: c.req.query('filter') ?? undefined,
    startIndex: c.req.query('startIndex') ?? '1',
    count: c.req.query('count') ?? '50',
  });
  const parsed = parseUserFilter(q.filter);

  const memberships = (await db.query.workspaceMembers.findMany({
    where: (m, { eq: e }) => e(m.workspaceId, workspaceId),
  }).catch(() => [])) as MemberRow[];
  const scoped = memberships.filter((m) => m.workspaceId === workspaceId);
  const memberUserIds = new Set(scoped.map((m) => m.userId));
  const roleByUser = new Map(scoped.map((m) => [m.userId, m.roleKey]));

  // The profile scan is still global at the stub DB layer, so filter to the
  // tenant's member ids before any row can reach the response.
  const profiles = (await db.query.profiles.findMany({}).catch(() => [])) as ProfileRow[];
  let rows: ScimUserRow[] = profiles
    .filter((p) => p.email && memberUserIds.has(p.id))
    .map((p) => ({
      id: p.id,
      email: p.email as string,
      displayName: p.displayName,
      role: roleByUser.get(p.id) ?? 'member',
      active: true,
    }));
  rows = applyUserFilter(rows, parsed);
  const total = rows.length;
  const page = paginate(rows, q.startIndex, q.count);
  return c.json(listEnvelope(q.startIndex, q.count, total, page.map(toScimUser)));
});

/** GET /scim/v2/Users/:id — only members of the bound workspace. */
scimRoutes.get('/v2/Users/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const id = c.req.param('id');
  const role = await memberRole(db, workspaceId, id);
  if (role === null) throw err.notFound('User not found');
  const p = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, id) })) as ProfileRow | null;
  if (!p) throw err.notFound('User not found');
  return c.json(toScimUser({ id: p.id, email: p.email ?? '', displayName: p.displayName, role, active: true }));
});

/** POST /scim/v2/Users — provision into the bound tenant only. */
scimRoutes.post('/v2/Users', validate(scimUserSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const body = c.get('validated') as z.infer<typeof scimUserSchema>;
  if (body['urn:choply:workspaceId'] && body['urn:choply:workspaceId'] !== workspaceId) {
    throw err.forbidden('SCIM token is scoped to a different workspace');
  }

  // Idempotent upsert by email.
  const existing = (await db.query.profiles.findFirst({
    where: eq(s.profiles.email, body.userName),
  })) as ProfileRow | null;
  let userId = existing?.id;
  if (!userId) {
    const displayName = body.name
      ? `${body.name.givenName ?? ''} ${body.name.familyName ?? ''}`.trim() || body.userName
      : body.userName;
    const [created] = (await db
      .insert(s.profiles)
      .values({ id: crypto.randomUUID(), email: body.userName, displayName })
      .returning({ id: s.profiles.id })) as Array<{ id: string }>;
    userId = created?.id;
  }
  if (!userId) throw err.internal('Failed to provision user');

  if ((await memberRole(db, workspaceId, userId)) === null) {
    await db.insert(s.workspaceMembers).values({ workspaceId, userId, roleKey: 'member', joinedVia: 'scim' });
  }
  return c.json(
    toScimUser({ id: userId, email: body.userName, displayName: null, role: 'member', active: body.active ?? true }),
    201,
  );
});

/** PATCH /scim/v2/Users/:id — partial update inside the bound tenant. */
scimRoutes.patch('/v2/Users/:id', validate(scimPatchSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const id = c.req.param('id');
  const currentRole = await memberRole(db, workspaceId, id);
  if (currentRole === null) throw err.notFound('User not found');
  const body = c.get('validated') as z.infer<typeof scimPatchSchema>;
  let active: boolean | null = null;
  let role: string | null = null;
  let displayName: string | null = null;
  let email: string | null = null;
  for (const op of body.Operations) {
    const path = op.path ?? '';
    if (op.op === 'remove' && /^active$/i.test(path)) active = false;
    if (op.op === 'remove') continue;
    if (/^active$/i.test(path) && typeof op.value === 'boolean') active = op.value;
    else if (/^roles(\[.*\])?(\.value)?$/i.test(path) && typeof op.value === 'string') role = op.value;
    else if ((op.op === 'replace' || op.op === 'add') && typeof op.value === 'object' && op.value !== null) {
      const v = op.value as Record<string, unknown>;
      if (typeof v['active'] === 'boolean') active = v['active'];
      if (typeof v['userName'] === 'string') email = v['userName'];
      if (typeof v['displayName'] === 'string') displayName = v['displayName'];
    }
    if (/^userName$/i.test(path) && typeof op.value === 'string') email = op.value;
    if (/^displayName$/i.test(path) && typeof op.value === 'string') displayName = op.value;
    if (/^name\.(givenName|familyName)$/i.test(path) && typeof op.value === 'string') {
      const cur = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, id) })) as ProfileRow | null;
      const parts = (cur?.displayName ?? '').split(' ');
      displayName = /givenName$/i.test(path)
        ? `${op.value} ${parts.slice(1).join(' ')}`.trim()
        : `${parts[0] ?? ''} ${op.value}`.trim();
    }
  }
  // userName is the IdP's login identifier for this tenant, but profiles.email
  // is the GLOBAL identity that invite acceptance and account deletion compare
  // against. A tenant-scoped SCIM token must not rewrite it: doing so lets one
  // workspace's IdP redirect another user's invites or disrupt their account
  // deletion. The tenant sees the IdP value in its SCIM response only; the
  // global profile email is left untouched.
  if (email) {
    console.warn('[scim] userName change ignored (tenant token cannot rewrite the global login email)', { userId: id });
  }
  if (displayName) await db.update(s.profiles).set({ displayName }).where(eq(s.profiles.id, id));
  if (role) {
    await db.update(s.workspaceMembers).set({ roleKey: role }).where(
      and(eq(s.workspaceMembers.workspaceId, workspaceId), eq(s.workspaceMembers.userId, id)),
    );
  }
  if (active === false) {
    // Deactivate this tenant membership only; the profile is retained for audit.
    await db.delete(s.workspaceMembers).where(
      and(eq(s.workspaceMembers.workspaceId, workspaceId), eq(s.workspaceMembers.userId, id)),
    );
  }
  const p = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, id) })) as ProfileRow | null;
  if (!p) throw err.notFound('User not found');
  return c.json(
    toScimUser({
      id: p.id,
      email: p.email ?? '',
      displayName: p.displayName ?? displayName,
      role: role ?? currentRole,
      active: active ?? true,
    }),
  );
});

/** DELETE /scim/v2/Users/:id — remove from the bound tenant only. */
scimRoutes.delete('/v2/Users/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const id = c.req.param('id');
  if ((await memberRole(db, workspaceId, id)) === null) throw err.notFound('User not found');
  await db.delete(s.workspaceMembers).where(
    and(eq(s.workspaceMembers.workspaceId, workspaceId), eq(s.workspaceMembers.userId, id)),
  );
  return c.body(null, 204);
});

// ── Groups (the one bound workspace) ─────────────────────────────────────
/** GET /scim/v2/Groups — the bound workspace only. */
scimRoutes.get('/v2/Groups', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const q = listQuerySchema.parse({
    filter: c.req.query('filter') ?? undefined,
    startIndex: c.req.query('startIndex') ?? '1',
    count: c.req.query('count') ?? '50',
  });
  const { displayName } = parseGroupFilter(q.filter);
  const w = (await db.query.workspaces.findFirst({ where: eq(s.workspaces.id, workspaceId) })) as WorkspaceRow | null;
  if (!w || w.deletedAt) throw err.notFound('Group not found');
  if (displayName && w.name.toLowerCase() !== displayName.toLowerCase()) {
    return c.json(listEnvelope(q.startIndex, q.count, 0, []));
  }
  const memberships = (await db.query.workspaceMembers.findMany({
    where: (m, { eq: e }) => e(m.workspaceId, workspaceId),
  }).catch(() => [])) as MemberRow[];
  const group = toScimGroup({
    id: w.id,
    displayName: w.name,
    members: memberships.filter((m) => m.workspaceId === workspaceId).map((m) => ({ value: m.userId })),
  });
  return c.json(listEnvelope(q.startIndex, q.count, 1, [group]));
});

/** GET /scim/v2/Groups/:id — only the bound workspace. */
scimRoutes.get('/v2/Groups/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const id = c.req.param('id');
  if (id !== workspaceId) throw err.forbidden('SCIM token is scoped to a different workspace');
  const w = (await db.query.workspaces.findFirst({ where: eq(s.workspaces.id, id) })) as WorkspaceRow | null;
  if (!w || w.deletedAt) throw err.notFound('Group not found');
  const memberships = (await db.query.workspaceMembers.findMany({
    where: (m, { eq: e }) => e(m.workspaceId, id),
  }).catch(() => [])) as MemberRow[];
  const userIds = memberships.filter((m) => m.workspaceId === id).map((m) => m.userId);
  const profiles = (await db.query.profiles.findMany({}).catch(() => [])) as ProfileRow[];
  const nameById = new Map(profiles.map((p) => [p.id, p.displayName ?? p.email ?? p.id]));
  return c.json(toScimGroup({
    id: w.id,
    displayName: w.name,
    members: userIds.map((userId) => ({ value: userId, display: nameById.get(userId) ?? userId })),
  }));
});

/** POST /scim/v2/Groups — rejected: a tenant token cannot create tenancy. */
scimRoutes.post('/v2/Groups', validate(scimGroupSchema), async () => {
  throw err.forbidden('SCIM tenant tokens cannot create workspaces; provision the workspace in Choply first');
});

/** PATCH /scim/v2/Groups/:id — rename / add-remove members of the bound workspace. */
scimRoutes.patch('/v2/Groups/:id', validate(scimPatchSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = boundWorkspace(c);
  const id = c.req.param('id');
  if (id !== workspaceId) throw err.forbidden('SCIM token is scoped to a different workspace');
  const w = (await db.query.workspaces.findFirst({ where: eq(s.workspaces.id, id) })) as WorkspaceRow | null;
  if (!w || w.deletedAt) throw err.notFound('Group not found');
  let displayName = w.name;
  const body = c.get('validated') as z.infer<typeof scimPatchSchema>;
  for (const op of body.Operations) {
    const path = op.path ?? '';
    if ((op.op === 'replace' || op.op === 'add') && /^displayName$/i.test(path) && typeof op.value === 'string') {
      displayName = op.value;
      await db.update(s.workspaces).set({ name: displayName }).where(eq(s.workspaces.id, id));
    }
    if (op.op === 'add' && /^members$/i.test(path) && typeof op.value === 'object' && op.value !== null) {
      const vals = Array.isArray(op.value) ? op.value : [op.value];
      for (const v of vals) {
        const userId = (v as { value?: unknown }).value;
        if (typeof userId !== 'string') continue;
        const profile = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, userId) })) as ProfileRow | null;
        if (!profile) throw err.validation(`unknown member id: ${userId} (provision Users first)`);
        if ((await memberRole(db, workspaceId, userId)) === null) {
          await db.insert(s.workspaceMembers).values({ workspaceId, userId, roleKey: 'member', joinedVia: 'scim' });
        }
      }
    }
    if (op.op === 'remove' && /^members(\[.*\])?$/i.test(path)) {
      const m = /value eq "([^"]+)"/i.exec(path);
      if (m?.[1]) {
        const userId = m[1];
        if (userId === w.ownerId) throw err.forbidden('Cannot remove the workspace owner through SCIM');
        await db.delete(s.workspaceMembers).where(
          and(eq(s.workspaceMembers.workspaceId, workspaceId), eq(s.workspaceMembers.userId, userId)),
        );
      }
    }
  }
  const memberships = (await db.query.workspaceMembers.findMany({
    where: (m, { eq: e }) => e(m.workspaceId, workspaceId),
  }).catch(() => [])) as MemberRow[];
  return c.json(toScimGroup({
    id,
    displayName,
    members: memberships.filter((m) => m.workspaceId === workspaceId).map((m) => ({ value: m.userId })),
  }));
});

/** DELETE /scim/v2/Groups/:id — rejected: IdP cannot delete its tenant. */
scimRoutes.delete('/v2/Groups/:id', async () => {
  throw err.forbidden('SCIM tenant tokens cannot delete workspaces');
});
