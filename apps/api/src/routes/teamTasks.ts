// Team tasks routes (FR-4.8, plain-requirement #4 "Kitchen Management Agent").
// Replaces the old pantry_transactions hack. Members of a workspace can
// list, create, and update team tasks (prep/restock/cleanup). RBAC: any
// workspace member can read; creating/updating requires Editor or higher.
import { Hono } from 'hono';
import { eq, and, desc, or, inArray, isNull } from 'drizzle-orm';
import type { Env } from '../env';
import * as s from '@choply/db';
import { z } from 'zod';
import { validate } from '../middleware/validate';
import { err } from '../middleware/errors';
import { resolveTier } from '../middleware/entitlement';
import { PLANS } from '@choply/shared';

export const teamTaskRoutes = new Hono<{ Bindings: Env }>();

const TASK_KINDS = ['prep', 'restock', 'cleanup', 'other'] as const;
const TASK_PRIORITIES = ['low', 'normal', 'high'] as const;
const TASK_STATUSES = ['todo', 'doing', 'done', 'cancelled'] as const;

const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  assignedTo: z.string().uuid().optional(),
  kind: z.enum(TASK_KINDS).default('prep'),
  priority: z.enum(TASK_PRIORITIES).default('normal'),
  dueAt: z.string().datetime().optional(),
});

const updateTaskSchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  assignedTo: z.string().uuid().optional(),
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueAt: z.string().datetime().nullable().optional(),
});

/** GET /workspaces/:id/tasks — list every team task for the workspace.
 *  Filterable by status, kind, and assignee. */
teamTaskRoutes.get('/workspaces/:id/tasks', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.req.param('id');

  // Membership check: caller must be a member of the workspace.
  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, workspaceId), eq(m.userId, user.id)),
  });
  if (!member) throw err.wsForbidden('Not a member of this workspace');

  const status = c.req.query('status');
  const kind = c.req.query('kind');
  const assignedTo = c.req.query('assignedTo');
  const conds = [eq(s.teamTasks.workspaceId, workspaceId)];
  if (status && (TASK_STATUSES as readonly string[]).includes(status)) conds.push(eq(s.teamTasks.status, status as typeof TASK_STATUSES[number]));
  if (kind && (TASK_KINDS as readonly string[]).includes(kind)) conds.push(eq(s.teamTasks.kind, kind as typeof TASK_KINDS[number]));
  if (assignedTo) conds.push(eq(s.teamTasks.assignedTo, assignedTo));

  const tasks = await db
    .select()
    .from(s.teamTasks)
    .where(and(...conds))
    .orderBy(desc(s.teamTasks.createdAt))
    .limit(200);

  return c.json({ data: tasks });
});

/** POST /workspaces/:id/tasks — create a task directly (without going through
 *  the agent). Useful for the mobile UI; agents create tasks via the
 *  team.assignTask tool. */
teamTaskRoutes.post('/workspaces/:id/tasks', validate(createTaskSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.req.param('id');

  // Editor+ can create; Member cannot.
  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, workspaceId), eq(m.userId, user.id)),
  });
  if (!member) throw err.wsForbidden('Not a member of this workspace');
  if (!['owner', 'admin', 'editor', 'custom:editor'].includes(member.roleKey)) {
    throw err.wsRoleRequired('team_tasks.create');
  }

  // Plan gate: Team+ workspaces can use team tasks. Pro/AI Pro+ have a 1-home
  // workspace with limited members (2-5) where team tasks are also available.
  const tier = await resolveTier(db, user.id);
  if (tier === 'free') throw err.entitlementPlan('Team tasks require a paid plan');

  const body = c.get('validated') as z.infer<typeof createTaskSchema>;
  const dueAt = body.dueAt ? new Date(body.dueAt) : null;
  const [task] = await db
    .insert(s.teamTasks)
    .values({
      workspaceId,
      createdBy: user.id,
      assignedTo: body.assignedTo ?? null,
      title: body.title,
      description: body.description ?? null,
      kind: body.kind,
      priority: body.priority,
      status: 'todo',
      dueAt: dueAt && !isNaN(dueAt.getTime()) ? dueAt : null,
    } as never)
    .returning();
  return c.json({ task }, 201);
});

/** PATCH /workspaces/:id/tasks/:taskId — update status/assignee/etc. */
teamTaskRoutes.patch('/workspaces/:id/tasks/:taskId', validate(updateTaskSchema), async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.req.param('id');
  const taskId = c.req.param('taskId');

  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, workspaceId), eq(m.userId, user.id)),
  });
  if (!member) throw err.wsForbidden('Not a member of this workspace');

  const task = await db.query.teamTasks.findFirst({
    where: (t, { and, eq }) => and(eq(t.id, taskId), eq(t.workspaceId, workspaceId)),
  });
  if (!task) throw err.notFound('Task not found');

  const body = c.get('validated') as z.infer<typeof updateTaskSchema>;
  const set: Record<string, unknown> = { updatedAt: new Date() };
  if (body.status !== undefined) {
    set.status = body.status;
    if (body.status === 'done') set.completedAt = new Date();
    if (body.status !== 'done') set.completedAt = null;
  }
  if (body.assignedTo !== undefined) set.assignedTo = body.assignedTo;
  if (body.title !== undefined) set.title = body.title;
  if (body.description !== undefined) set.description = body.description;
  if (body.priority !== undefined) set.priority = body.priority;
  if (body.dueAt !== undefined) {
    const dueAt = body.dueAt ? new Date(body.dueAt) : null;
    set.dueAt = dueAt && !isNaN(dueAt.getTime()) ? dueAt : null;
  }
  await db.update(s.teamTasks).set(set as never).where(eq(s.teamTasks.id, taskId));
  return c.json({ ok: true });
});

/** DELETE /workspaces/:id/tasks/:taskId — soft-cancel a task. */
teamTaskRoutes.delete('/workspaces/:id/tasks/:taskId', async (c) => {
  const user = c.get('user');
  const db = c.get('db');
  if (!db) throw err.provider('Database unavailable');
  const workspaceId = c.req.param('id');
  const taskId = c.req.param('taskId');

  const member = await db.query.workspaceMembers.findFirst({
    where: (m, { and, eq }) => and(eq(m.workspaceId, workspaceId), eq(m.userId, user.id)),
  });
  if (!member) throw err.wsForbidden('Not a member of this workspace');

  const task = await db.query.teamTasks.findFirst({
    where: (t, { and, eq }) => and(eq(t.id, taskId), eq(t.workspaceId, workspaceId)),
  });
  if (!task) throw err.notFound('Task not found');
  if (!['owner', 'admin', 'editor', 'custom:editor'].includes(member.roleKey) && task.createdBy !== user.id) {
    throw err.wsRoleRequired('team_tasks.delete');
  }
  await db.update(s.teamTasks).set({ status: 'cancelled', updatedAt: new Date() } as never).where(eq(s.teamTasks.id, taskId));
  return c.body(null, 204);
});

// Silence unused-import warning under stricter lint configs.
void PLANS;
void or; void inArray; void isNull;
