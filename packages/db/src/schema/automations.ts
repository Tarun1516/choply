// Agent routines: which ones a cook has switched on, and the cards they produce.
import { pgTable, uuid, text, boolean, integer, jsonb, timestamp, varchar, date, unique } from 'drizzle-orm/pg-core';
import { profiles } from './users';

export const automationRoutines = pgTable('automation_routines', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id'),
  kind: varchar('kind', { length: 30 }).notNull(),
  /** Off until the cook switches it on. */
  enabled: boolean('enabled').notNull().default(false),
  /** 0 = Sunday; null for daily and event routines. */
  weekday: integer('weekday'),
  hour: integer('hour').notNull(),
  utcOffsetMinutes: integer('utc_offset_minutes').notNull().default(0),
  lastRunDate: date('last_run_date'),
  /** Null follows the routine's own default. */
  autoApply: boolean('auto_apply'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique('automation_routines_user_kind').on(t.userId, t.kind)]);

export const automationCards = pgTable('automation_cards', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id'),
  kind: varchar('kind', { length: 30 }).notNull(),
  /** pending → approved → undone, or pending → dismissed. */
  status: varchar('status', { length: 12 }).notNull().default('pending'),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  lines: jsonb('lines').notNull(),
  actions: jsonb('actions').notNull(),
  message: text('message'),
  /** What approval changed, so it can be reversed. */
  undo: jsonb('undo'),
  options: jsonb('options'),
  decidedBy: varchar('decided_by', { length: 8 }),
  outcome: jsonb('outcome'),
  dedupeKey: text('dedupe_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
}, (t) => [unique('automation_cards_user_dedupe').on(t.userId, t.dedupeKey)]);
