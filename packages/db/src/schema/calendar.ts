// Calendar schema (FR-5) — split out of ops.ts (C3).
import { pgTable, uuid, text, jsonb, boolean, numeric, timestamp, varchar, date, integer } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';

export const calendarEntries = pgTable('calendar_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').references(() => profiles.id),
  workspaceId: uuid('workspace_id'),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  date: date('date').notNull(),
  slot: varchar('slot', { length: 10 }).notNull(),
  /** The time frame the cook picked ("7:30–8:15 am"), as minutes from
   *  midnight on `date`. NULL means the slot's default mealtime, which is
   *  what every entry booked before this column existed has. */
  startMinute: integer('start_minute'),
  endMinute: integer('end_minute'),
  servings: numeric('servings').notNull(),
  note: text('note'),
  inventoryFlags: jsonb('inventory_flags'),
  recipeFingerprint: varchar('recipe_fingerprint', { length: 64 }),
  recurrenceRule: text('recurrence_rule'),
  recurrenceParentId: uuid('recurrence_parent_id'),
  cooked: boolean('cooked').notNull().default(false),
  cookedSessionId: uuid('cooked_session_id'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const calendarExceptions = pgTable('calendar_exceptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  entryId: uuid('entry_id').notNull().references(() => calendarEntries.id),
  occurrenceDate: date('occurrence_date').notNull(),
  kind: varchar('kind', { length: 10 }).notNull(),
  movedToDate: date('moved_to_date'),
  movedToSlot: varchar('moved_to_slot', { length: 10 }),
  servingsOverride: numeric('servings_override'),
}, (t) => [{ pk: { columns: [t.entryId, t.occurrenceDate] } }]);

export const calendarReminders = pgTable('calendar_reminders', {
  id: uuid('id').primaryKey().defaultRandom(),
  entryId: uuid('entry_id').notNull().references(() => calendarEntries.id),
  firesAt: timestamp('fires_at', { withTimezone: true }).notNull(),
  /** The day of a repeating meal this belongs to. NULL: a one-off meal, or the
   *  first day of a series (set at booking). The fire time alone cannot say:
   *  a reminder may fire a day early. */
  occurrenceDate: date('occurrence_date'),
  kind: varchar('kind', { length: 20 }).notNull(),
  state: varchar('state', { length: 10 }).notNull().default('scheduled'),
});