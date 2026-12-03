// Third-party delivery provider connections (Zepto/Blinkit/Instamart/Swiggy/
// Zomato) with an explicit consent flow — new_features / F4.2 follow-up.
//
// Three tables, deliberately separate:
//   provider_consents    — append-only audit trail: one row per consent ASK,
//                          mutated only to record the user's decision. Never
//                          stores credentials.
//   provider_connections — the live link per (owner, provider). Unique so a
//                          re-consent updates in place instead of stacking
//                          duplicate links. Holds the SEALED credential
//                          (AES-256-GCM, lib/secrets) — never plaintext.
//   provider_syncs       — one row per adapter run, so "last synced" is
//                          auditable history rather than a single overwritten
//                          timestamp.
import { pgTable, uuid, text, varchar, integer, jsonb, boolean, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { profiles } from './users';

export const providerConnections = pgTable(
  'provider_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => profiles.id),
    provider: varchar('provider', { length: 24 }).notNull(),
    /** 'pending' | 'connected' | 'revoked' — see providerCatalog in the API. */
    status: varchar('status', { length: 16 }).notNull().default('pending'),
    /** Granted scope keys, e.g. ['catalog.read','orders.write']. */
    scopes: jsonb('scopes'),
    /** Human-facing account name shown in Settings ("Swiggy · +91 …"). */
    accountLabel: varchar('account_label', { length: 120 }),
    /** v1:<iv>:<tag>:<ct> envelope from encryptLinkedSecret — NULL when
     *  revoked, because revocation wipes the material, not just the status. */
    credentialCiphertext: text('credential_ciphertext'),
    consentedAt: timestamp('consented_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('provider_connections_owner_provider_uq').on(t.ownerId, t.provider)],
);

export const providerConsents = pgTable('provider_consents', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull(),
  provider: varchar('provider', { length: 24 }).notNull(),
  /** Scope KEYS requested at ask time (labels live server-side so a reworded
   *  label cannot retroactively change what the user agreed to). */
  scopes: jsonb('scopes'),
  /** NULL = undecided. true/false = the user's recorded answer. */
  granted: boolean('granted'),
  /** The exact sentence the user saw when they decided. */
  statement: text('statement'),
  /** Ask expires; a stale consentId can never be replayed into a connect. */
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const providerSyncs = pgTable('provider_syncs', {
  id: uuid('id').primaryKey().defaultRandom(),
  connectionId: uuid('connection_id').notNull(),
  ownerId: uuid('owner_id').notNull(),
  provider: varchar('provider', { length: 24 }).notNull(),
  /** 'ok' | 'partial' | 'failed' — a failed run is still recorded. */
  status: varchar('status', { length: 16 }).notNull(),
  items: integer('items').notNull().default(0),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});
