import { pgTable, uuid, text, varchar, jsonb, timestamp, vector } from 'drizzle-orm/pg-core';
import { profiles } from './users';

// ── memories · F11 (05-Data-Model §14) ──
// embedding: vector(3072) — text-embedding-3-large. HNSW index applied via RLS/migration SQL:
//   create index memories_embedding_hnsw on memories using hnsw (embedding vector_cosine_ops)
//   with (m = 16, ef_construction = 64);
export const memories = pgTable('memories', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  kind: varchar('kind', { length: 20 }).notNull(),
  content: text('content').notNull(),
  structured: jsonb('structured'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  embedding: vector('embedding', { dimensions: 3072 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
