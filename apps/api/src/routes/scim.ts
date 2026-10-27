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
import { eq } from 'drizzle-orm';
import { err } from '../middleware/errors';
import { rateLimit } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

export const scimRoutes = new Hono<{ Bindings: Env }>();

// Dedicated bucket (60 rpm/IP) — IdP sync loops are chatty and must not
// crowd out the general API budget. Runs before auth so flooded IPs are
// shed before the DB sees them.
scimRoutes.use('*', rateLimit({ bucket: 'scim', perPlanRpm: { free: 60 } }));

// ── Auth: timing-safe shared-secret check ────────────────────────────────
scimRoutes.use('*', async (c, next) => {
  const allowedIps = ((c.env as unknown as Record<string, string | undefined>).SCIM_ALLOWED_IPS ?? process.env.SCIM_ALLOWED_IPS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowedIps.length > 0) {
    const sourceIp = c.req.header('CF-Connecting-IP') ?? '';
    if (!allowedIps.includes(sourceIp)) {
      throw err.forbidden('SCIM source IP not allowlisted');
    }
  }
  const expected = (c.env.SSO_SECRET as string | undefined) ?? process.env.SSO_SECRET;
  if (!expected) {
    throw err.provider('SCIM is not configured (SSO_SECRET missing)');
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
type WorkspaceRow = { id: string; name: string; deletedAt?: Date | string | null };

// ── Users ────────────────────────────────────────────────────────────────
/** GET /scim/v2/Users — list users in the tenant. */
scimRoutes.get('/v2/Users', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const q = listQuerySchema.parse({
    filter: c.req.query('filter') ?? undefined,
    startIndex: c.req.query('startIndex') ?? '1',
    count: c.req.query('count') ?? '50',
  });
  const workspaceId = c.req.query('workspaceId') ?? undefined;
  const parsed = parseUserFilter(q.filter);

  const profiles = (await db.query.profiles.findMany({}).catch(() => [])) as ProfileRow[];
  // Scope the membership read to the resolved tenant in SQL when the IdP names
  // a workspace — this stops SCIM pulling every tenant's members into memory
  // (the JS filters below still apply as defense-in-depth).
  const memberships = workspaceId
    ? ((await db.query.workspaceMembers.findMany({ where: (m, { eq: eqW }) => eqW(m.workspaceId, workspaceId) }).catch(() => [])) as MemberRow[])
    : ((await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[]);
  const memberUserIds = workspaceId ? new Set(memberships.filter((m) => m.workspaceId === workspaceId).map((m) => m.userId)) : null;
  const roleByUser = new Map(memberships.map((m) => [m.userId, m.roleKey]));

  let rows: ScimUserRow[] = profiles
    .filter((p) => p.email)
    .filter((p) => (memberUserIds ? memberUserIds.has(p.id) : true))
    .map((p) => ({
      id: p.id,
      email: p.email as string,
      displayName: p.displayName,
      role: roleByUser.get(p.id) ?? 'member',
      active: memberUserIds ? memberUserIds.has(p.id) : memberships.some((m) => m.userId === p.id) || memberships.length === 0,
    }));
  rows = applyUserFilter(rows, parsed);
  const total = rows.length;
  const page = paginate(rows, q.startIndex, q.count);
  return c.json(listEnvelope(q.startIndex, q.count, total, page.map(toScimUser)));
});

/** GET /scim/v2/Users/:id */
scimRoutes.get('/v2/Users/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const p = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, id) })) as ProfileRow | null;
  if (!p) throw err.notFound('User not found');
  const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
  const mine = memberships.filter((m) => m.userId === id);
  return c.json(
    toScimUser({
      id: p.id,
      email: p.email ?? '',
      displayName: p.displayName,
      role: mine[0]?.roleKey ?? 'member',
      active: mine.length > 0 || memberships.length === 0,
    }),
  );
});

/** POST /scim/v2/Users — provision a new user. */
scimRoutes.post('/v2/Users', validate(scimUserSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof scimUserSchema>;
  const workspaceId = body['urn:choply:workspaceId'];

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

  // Add to workspace when the IdP names one and the user is not yet a member.
  if (workspaceId) {
    const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
    const has = memberships.some((m) => m.workspaceId === workspaceId && m.userId === userId);
    if (!has) {
      await db.insert(s.workspaceMembers).values({ workspaceId, userId, roleKey: 'member', joinedVia: 'scim' });
    }
  }

  return c.json(
    toScimUser({ id: userId, email: body.userName, displayName: null, role: 'member', active: body.active ?? true }),
    201,
  );
});

/** PATCH /scim/v2/Users/:id — partial update (active / name / email / role). */
scimRoutes.patch('/v2/Users/:id', validate(scimPatchSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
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
  if (email) {
    await db.update(s.profiles).set({ email }).where(eq(s.profiles.id, id));
  }
  if (displayName) {
    await db.update(s.profiles).set({ displayName }).where(eq(s.profiles.id, id));
  }
  if (role) {
    await db.update(s.workspaceMembers).set({ roleKey: role }).where(eq(s.workspaceMembers.userId, id));
  }
  if (active === false) {
    // Deactivate: drop from all workspaces. The profile row is retained so
    // audit history keeps its actor reference (RFC 7644 §3.6 soft-delete).
    await db.delete(s.workspaceMembers).where(eq(s.workspaceMembers.userId, id));
  }
  const p = (await db.query.profiles.findFirst({ where: eq(s.profiles.id, id) })) as ProfileRow | null;
  if (!p) throw err.notFound('User not found');
  return c.json(
    toScimUser({
      id: p.id,
      email: p.email ?? email ?? '',
      displayName: p.displayName ?? displayName,
      role: role ?? 'member',
      active: active ?? true,
    }),
  );
});

/** DELETE /scim/v2/Users/:id — deactivate (soft). */
scimRoutes.delete('/v2/Users/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  await db.delete(s.workspaceMembers).where(eq(s.workspaceMembers.userId, id));
  return c.body(null, 204);
});

// ── Groups (workspaces) ──────────────────────────────────────────────────
/** GET /scim/v2/Groups — list workspaces. */
scimRoutes.get('/v2/Groups', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const q = listQuerySchema.parse({
    filter: c.req.query('filter') ?? undefined,
    startIndex: c.req.query('startIndex') ?? '1',
    count: c.req.query('count') ?? '50',
  });
  const { displayName } = parseGroupFilter(q.filter);
  const spaces = (await db.query.workspaces.findMany({}).catch(() => [])) as WorkspaceRow[];
  const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
  const live = spaces.filter((w) => !w.deletedAt);
  const filtered = displayName ? live.filter((w) => w.name.toLowerCase() === displayName.toLowerCase()) : live;
  const total = filtered.length;
  const page = paginate(filtered, q.startIndex, q.count);
  return c.json(
    listEnvelope(
      q.startIndex,
      q.count,
      total,
      page.map((w) =>
        toScimGroup({
          id: w.id,
          displayName: w.name,
          members: memberships
            .filter((m) => m.workspaceId === w.id)
            .map((m) => ({ value: m.userId })),
        }),
      ),
    ),
  );
});

/** GET /scim/v2/Groups/:id — one workspace + members with display names. */
scimRoutes.get('/v2/Groups/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const w = (await db.query.workspaces.findFirst({ where: eq(s.workspaces.id, id) })) as WorkspaceRow | null;
  if (!w || w.deletedAt) throw err.notFound('Group not found');
  const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
  const profiles = (await db.query.profiles.findMany({}).catch(() => [])) as ProfileRow[];
  const nameById = new Map(profiles.map((p) => [p.id, p.displayName ?? p.email ?? p.id]));
  return c.json(
    toScimGroup({
      id: w.id,
      displayName: w.name,
      members: memberships
        .filter((m) => m.workspaceId === id)
        .map((m) => ({ value: m.userId, display: nameById.get(m.userId) ?? m.userId })),
    }),
  );
});

/** POST /scim/v2/Groups — provision a workspace (first member = owner). */
scimRoutes.post('/v2/Groups', validate(scimGroupSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const body = c.get('validated') as z.infer<typeof scimGroupSchema>;
  const memberIds = body.members?.map((m) => m.value) ?? [];
  if (memberIds.length === 0) throw err.validation('members must name at least one user (the first becomes owner)');
  // Every member must already be provisioned (POST /Users first).
  const profiles = (await db.query.profiles.findMany({}).catch(() => [])) as ProfileRow[];
  const known = new Set(profiles.map((p) => p.id));
  const missing = memberIds.filter((id) => !known.has(id));
  if (missing.length > 0) throw err.validation(`unknown member ids: ${missing.join(', ')} (provision Users first)`);
  const [created] = (await db
    .insert(s.workspaces)
    .values({
      id: crypto.randomUUID(),
      name: body.displayName,
      type: body['urn:choply:type'] ?? 'home',
      ownerId: memberIds[0]!,
    })
    .returning({ id: s.workspaces.id })) as Array<{ id: string }>;
  const workspaceId = created?.id;
  if (!workspaceId) throw err.internal('Failed to provision group');
  for (const [i, userId] of memberIds.entries()) {
    await db
      .insert(s.workspaceMembers)
      .values({ workspaceId, userId, roleKey: i === 0 ? 'owner' : 'member', joinedVia: 'scim' });
  }
  return c.json(
    toScimGroup({ id: workspaceId, displayName: body.displayName, members: memberIds.map((v) => ({ value: v })) }),
    201,
  );
});

/** PATCH /scim/v2/Groups/:id — rename / add-remove members. */
scimRoutes.patch('/v2/Groups/:id', validate(scimPatchSchema), async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  const body = c.get('validated') as z.infer<typeof scimPatchSchema>;
  const w = (await db.query.workspaces.findFirst({ where: eq(s.workspaces.id, id) })) as WorkspaceRow | null;
  if (!w || w.deletedAt) throw err.notFound('Group not found');
  let displayName = w.name;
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
        const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
        if (!memberships.some((m) => m.workspaceId === id && m.userId === userId)) {
          await db.insert(s.workspaceMembers).values({ workspaceId: id, userId, roleKey: 'member', joinedVia: 'scim' });
        }
      }
    }
    if (op.op === 'remove' && /^members(\[.*\])?$/i.test(path)) {
      const m = /value eq "([^"]+)"/i.exec(path);
      if (m?.[1]) {
        await db
          .delete(s.workspaceMembers)
          .where(eq(s.workspaceMembers.userId, m[1]));
      }
    }
  }
  const memberships = (await db.query.workspaceMembers.findMany({}).catch(() => [])) as MemberRow[];
  return c.json(
    toScimGroup({
      id,
      displayName,
      members: memberships.filter((m) => m.workspaceId === id).map((m) => ({ value: m.userId })),
    }),
  );
});

/** DELETE /scim/v2/Groups/:id — soft-delete (sets deleted_at, keeps history). */
scimRoutes.delete('/v2/Groups/:id', async (c) => {
  const db = c.get('db') as DbClient | null;
  if (!db) throw err.provider('Database unavailable');
  const id = c.req.param('id');
  await db.update(s.workspaces).set({ deletedAt: new Date() }).where(eq(s.workspaces.id, id));
  return c.body(null, 204);
});
