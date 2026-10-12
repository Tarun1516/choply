import { pgTable, uuid, text, boolean, jsonb, timestamp } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// ── inbox_items · FR-7.3/7.4 + all notification routing (05-Data-Model §13) ──
export const inboxItems = pgTable('inbox_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  type: text('type').notNull(),
  payload: jsonb('payload'),
  actionState: text('action_state'),
  readAt: timestamp('read_at', { withTimezone: true }),
  pushSent: boolean('push_sent').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
