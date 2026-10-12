import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, boolean, jsonb, timestamp, integer, varchar, customType } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// citext — case-insensitive text (email lookups, FR-7.3)
export const citext = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'citext';
  },
});

// ── workspaces · FR-7.1 (05-Data-Model §12) ──
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: varchar('type', { length: 20 }).notNull(),
  avatarUrl: text('avatar_url'),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  seatsIncluded: integer('seats_included').notNull().default(2),
  planTier: varchar('plan_tier', { length: 20 }).notNull().default('free'),
  searchable: boolean('searchable').notNull().default(true),
  // FR-6.4/7.6 vault key epoch — bumped on member removal; clients fetch the
  // new epoch and re-wrap envelopes they hold for this workspace.
  vaultKeyEpoch: integer('vault_key_epoch').notNull().default(1),
  // FR-7.7 Enterprise audit retention (1–7 years). NULL = use the plan default
  // (Team 30d). Written by POST /audit/retention and read by the nightly
  // audit-retention sweep, so the policy a customer sets actually governs
  // purging rather than only being echoed back.
  auditRetentionDays: integer('audit_retention_days'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── workspace_members · FR-7.2/7.5 ──
export const workspaceMembers = pgTable('workspace_members', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  roleKey: text('role_key').notNull().default('member'),
  invitedBy: uuid('invited_by'),
  joinedVia: varchar('joined_via', { length: 20 }).notNull().default('invite'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.workspaceId, t.userId] } }]);

// ── workspace_roles · built-ins + Team custom bundles ──
export const workspaceRoles = pgTable('workspace_roles', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  key: text('key').notNull(),
  name: text('name').notNull(),
  permissions: text('permissions').array().notNull().default(sql`'{}'`),
  isBuiltin: boolean('is_builtin').notNull().default(false),
}, (t) => [{ pk: { columns: [t.workspaceId, t.key] } }]);

// ── workspace_invites · FR-7.3 ──
export const workspaceInvites = pgTable('workspace_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  email: citext('email').notNull(),
  invitedBy: uuid('invited_by').notNull(),
  roleKey: text('role_key').notNull().default('member'),
  status: varchar('status', { length: 10 }).notNull().default('pending'),
  tokenHash: text('token_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  resolvedBy: uuid('resolved_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── workspace_join_requests · FR-7.4 ──
export const workspaceJoinRequests = pgTable('workspace_join_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  requesterId: uuid('requester_id').notNull().references(() => profiles.id),
  message: text('message'),
  status: varchar('status', { length: 10 }).notNull().default('pending'),
  resolvedBy: uuid('resolved_by'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── workspace_audit_log · FR-7.7 (append-only) ──
export const workspaceAuditLog = pgTable('workspace_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  target: jsonb('target'),
  ip: text('ip'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── workspace_dek_envelopes · A4 + B7.1 — per-member DEK delivery ──
// The workspace DEK (used to wrap recipe_key_envelopes.principal_type='workspace')
// is itself wrapped under each member's UMK; on a member removal we bump
// vaultKeyEpoch and the removed member's envelope is left in place (they lose
// access because their UMK is gone). Remaining members fetch their new envelope.
export const workspaceDekEnvelopes = pgTable('workspace_dek_envelopes', {
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  principalId: uuid('principal_id').notNull().references(() => profiles.id),
  wrappedDek: text('wrapped_dek').notNull(),
  algorithm: text('algorithm').notNull().default('xchacha20poly1305+curve25519box'),
  keyEpoch: integer('key_epoch').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.workspaceId, t.principalId] } }]);

// ── workspace_key_rotation_log · B7.1 audit of every rotation pass ──
export const workspaceKeyRotationLog = pgTable('workspace_key_rotation_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  actorId: uuid('actor_id').notNull().references(() => profiles.id),
  fromEpoch: integer('from_epoch').notNull(),
  toEpoch: integer('to_epoch').notNull(),
  rewrappedCount: integer('rewrapped_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── team_tasks · FR-4.8 Kitchen Management real task table ──
// Replaces the old pantry_transactions hack: every kitchen prep/restock/cleanup
// task the Kitchen Management agent creates lives here with status, kind,
// priority, due date, and assignment. Workspace members list and update them
// from the mobile app.
export const teamTasks = pgTable('team_tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  workspaceId: uuid('workspace_id').notNull().references(() => workspaces.id),
  createdBy: uuid('created_by').notNull().references(() => profiles.id),
  assignedTo: uuid('assigned_to').references(() => profiles.id),
  title: text('title').notNull(),
  description: text('description'),
  kind: varchar('kind', { length: 20 }).notNull().default('prep'), // prep | restock | cleanup | other
  priority: varchar('priority', { length: 10 }).notNull().default('normal'), // low | normal | high
  status: varchar('status', { length: 20 }).notNull().default('todo'), // todo | doing | done | cancelled
  dueAt: timestamp('due_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  sourceRunId: uuid('source_run_id'),
  payload: jsonb('payload'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
