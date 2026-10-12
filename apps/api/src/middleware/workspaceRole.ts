// Middleware 4 — workspaceRole (spec §1.3): validates X-Workspace-Id
// membership + required permission before handlers run. Omitting the header
// means personal scope and this middleware passes through.
import type { MiddlewareHandler } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { err } from './errors';

declare module 'hono' {
  interface ContextVariableMap {
    workspaceId?: string;
    workspaceRole?: string;
    workspacePermissions?: string[];
  }
}

/**
 * Permission vocabulary — API spec §2.10 (workspaces /roles). Mirrored by the
 * workspace_roles.permissions JSONB column and packages/db/rls/workspaces.sql.
 */
export const PERMISSIONS = {
  recipes: ['recipes.read', 'recipes.write', 'recipes.delete'],
  pantry: ['pantry.read', 'pantry.write'],
  calendar: ['calendar.read', 'calendar.write'],
  members: ['members.invite', 'members.approve', 'members.manage'],
  agents: ['agents.run', 'agents.confirm'],
  billing: ['billing.manage'],
  audit: ['audit.read'],
  team: ['team.manage'],
} as const;

/** Built-in role → permission map (owner/admin/editor/member), per the
 *  docs/10 §3.2 matrix. Admin == owner EXCEPT the money/surface-destroying
 *  permissions that are owner-only: `billing.manage` (and workspace delete +
 *  ownership transfer, which additionally gate on ws.ownerId at the route). */
const OWNER_ONLY: readonly string[] = ['billing.manage'];
const ALL_PERMS = Object.values(PERMISSIONS).flat();
export const BUILTIN_ROLE_PERMISSIONS: Record<string, readonly string[]> = {
  owner: ALL_PERMS,
  admin: ALL_PERMS.filter((p) => !OWNER_ONLY.includes(p)),
  editor: ['recipes.read', 'recipes.write', 'pantry.read', 'pantry.write', 'calendar.read', 'calendar.write', 'agents.run', 'team.manage'],
  member: ['recipes.read', 'pantry.read', 'calendar.read', 'agents.run'],
};

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS][number];

/**
 * The four built-in role keys seeded into `workspace_roles` at workspace
 * creation. RLS resolves permissions through that table, so a workspace with
 * no role rows is a workspace where every policy denies.
 */
export const BUILTIN_ROLE_PERMISSIONS_KEYS = ['owner', 'admin', 'editor', 'member'] as const;

export interface WorkspaceRoleMiddlewareOptions {
  /** Permission required for this route (e.g. 'recipes.write'). */
  permission?: Permission;
  /** Routes that mutate shared data but only require membership. */
  membershipOnly?: boolean;
  /**
   * Name of the path param carrying the workspace id (e.g. 'id' for
   * `/workspaces/:id/members`). When set, the middleware authorizes against
   * THAT workspace even if the `X-Workspace-Id` header is absent.
   *
   * This is load-bearing: F7's acceptance criterion requires a Member-role
   * user to be blocked SERVER-SIDE. Resolving only from the header meant every
   * `/workspaces/:id/...` route was unguarded unless the mobile client
   * happened to set the header (it only did so on a long-press).
   */
  param?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function workspaceRole(opts: WorkspaceRoleMiddlewareOptions = {}): MiddlewareHandler<{ Bindings: Env }> {
  return async (c, next) => {
    const user = c.get('user');
    const db = c.get('db') as DbClient | null;

    // Header wins (explicit scope switch); otherwise fall back to the path
    // param so `/workspaces/:id/*` routes are never silently unscoped.
    const headerWs = c.req.header('X-Workspace-Id');
    const paramWs = opts.param ? c.req.param(opts.param) : undefined;
    const wsId = headerWs ?? paramWs;

    // No workspace in scope at all → personal scope, nothing to authorize.
    if (!wsId) return next();

    if (!UUID_RE.test(wsId)) {
      throw err.wsForbidden('Invalid workspace id');
    }

    c.set('workspaceId', wsId);
    // Least privilege until the real role resolves below.
    c.set('workspaceRole', 'member');
    c.set('workspacePermissions', ['recipes.read', 'pantry.read', 'calendar.read']);

    if (!db) return next();

    const member = await db.query.workspaceMembers.findFirst({
      where: (wm, { and, eq }) => and(eq(wm.workspaceId, wsId), eq(wm.userId, user.id)),
    });
    if (!member) throw err.wsForbidden();

    const role = member.roleKey;
    c.set('workspaceRole', role);
    // Built-ins resolve from the static map; custom roles (Team+, FR-7.5)
    // resolve their stored permission bundle from workspace_roles.
    let perms = BUILTIN_ROLE_PERMISSIONS[role] as readonly string[] | undefined;
    if (!perms) {
      const custom = await db.query.workspaceRoles.findFirst({
        where: (r, { and, eq }) => and(eq(r.workspaceId, wsId), eq(r.key, role)),
      });
      perms = custom ? ((custom.permissions as string[]) ?? []) : ['recipes.read', 'pantry.read', 'calendar.read'];
    }
    c.set('workspacePermissions', [...perms]);

    if (!opts.membershipOnly && opts.permission && !perms.includes(opts.permission)) {
      throw err.wsRoleRequired(opts.permission);
    }
    return next();
  };
}
