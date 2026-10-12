import { pgTable, uuid, text, integer, timestamp, varchar, jsonb, customType } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';

// bytea — binary columns for vault key material (XChaCha20 envelopes, Curve25519 keys).
// Values travel as hex strings; the client crypto layer handles encoding.
export const bytea = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'bytea';
  },
});

// ── E2E Vault · F6 (10-Security-RBAC-E2E.md §2) ·noT· ──

// ── user_public_keys · Curve25519 box public keys (server sees public only) ──
export const userPublicKeys = pgTable('user_public_keys', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  boxPubkey: bytea('box_pubkey').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── user_key_backups · WhatsApp-style opaque backup blob ──
export const userKeyBackups = pgTable('user_key_backups', {
  userId: uuid('user_id').primaryKey().references(() => profiles.id),
  salt: bytea('salt').notNull(),
  wrappedUmk: bytea('wrapped_umk').notNull(),
  wrappedIdentityPrivkey: bytea('wrapped_identity_privkey').notNull(),
  // HMAC-SHA256(KEK, "choply-recovery-check") — lets the server verify a
  // recovery-phrase proof without ever seeing the KEK (docs/10 §2.4).
  verifyTag: text('verify_tag'),
  /** Opaque AES-GCM DEK envelope under the UMK; recoverable on a new device. */
  dekWrappedB64: text('dek_wrapped_b64'),
  version: integer('version').notNull().default(1),
});

// ── recipe_vault_archives · sealed full snapshot for client-only finalization
//    (docs/10 §2.8). One opaque blob per vault-encrypted personal recipe holds
//    body + structured children + every historical version, sealed on-device.
//    The server holds only ciphertext; the archive key envelope lives in
//    recipe_key_envelopes (wrapped_rck, principal=user). ──
export const recipeVaultArchives = pgTable('recipe_vault_archives', {
  recipeId: uuid('recipe_id').primaryKey().references(() => recipes.id),
  archiveCiphertext: text('archive_ciphertext').notNull(),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── recipe_key_envelopes · the share grant itself (RCK wrapping) ──
export const recipeKeyEnvelopes = pgTable('recipe_key_envelopes', {
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  principalType: varchar('principal_type', { length: 10 }).notNull(),
  principalId: uuid('principal_id').notNull(),
  wrappedRck: bytea('wrapped_rck').notNull(),
  algorithm: text('algorithm').notNull().default('xchacha20poly1305+curve25519box'),
  /** Bumped on workspace key rotation (B7.1); clients re-wrap on next unlock. */
  keyEpoch: integer('key_epoch').notNull().default(1),
  createdBy: uuid('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.recipeId, t.principalType, t.principalId] } }]);

// ── share_links · FR-6.1 (token_hash hashed; token travels in link only) ──
export const shareLinks = pgTable('share_links', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  tokenHash: bytea('token_hash').unique().notNull(),
  permission: varchar('permission', { length: 20 }).notNull(), // view|view_and_cook|co_edit
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  // CONTEXT §Share Link — preview_blob is encrypted to a key embedded in the
  // URL fragment (never sent to server); it carries title/photo/summary/first
  // step so the accountless web viewer can render without any server key.
  previewBlob: text('preview_blob'),
  previewKeySalt: bytea('preview_key_salt'),
  createdBy: uuid('created_by').notNull(),
  viewCount: integer('view_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── cook_together_sessions · FR-6.2 (participants + envelopes, not just
//    presence — CONTEXT session state model: participants[] on the server,
//    host flagged, per-participant re-encrypted session keys) ──
export const cookTogetherSessions = pgTable('cook_together_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  hostUserId: uuid('host_user_id').notNull().references(() => profiles.id),
  partnerSessionId: uuid('partner_session_id'),
  shareLinkId: uuid('share_link_id').references(() => shareLinks.id),
  state: varchar('state', { length: 10 }).notNull().default('lobby'),
  joinCode: varchar('join_code', { length: 8 }).unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── cook_together_participants · join grants (link never bypasses the list) ──
export const cookTogetherParticipants = pgTable('cook_together_participants', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull(),
  userId: uuid('user_id'), // null for link-guests pending signup
  guestTokenHash: bytea('guest_token_hash'),
  guestName: text('guest_name'),
  role: varchar('role', { length: 10 }).notNull().default('viewer'), // viewer|interactive
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── co_edit_proposals · co-edit = propose-back (CONTEXT §Share Link):
//    a co-editor edits their own working copy and proposes changes; the
//    owner's library Recipe changes only when the owner applies them. ──
export const coEditProposals = pgTable('co_edit_proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  shareLinkId: uuid('share_link_id').notNull().references(() => shareLinks.id),
  recipeId: uuid('recipe_id').notNull().references(() => recipes.id),
  proposedBy: uuid('proposed_by').notNull(),
  proposalBody: jsonb('proposal_body').notNull(), // full edited draft (encrypted client-side for vault)
  note: text('note'),
  status: varchar('status', { length: 10 }).notNull().default('pending'), // pending|applied|rejected
  appliedVersion: integer('applied_version'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── cook_together_messages · FR-6.2 in-session chat ──
// Lightweight per-session text chat. No attachments in v1; images and
// voice notes can be added later. Messages are server-side plaintext
// (cook-together is by definition a group activity with an explicit
// invite) — encryption here is the same as a chat room, not the same as
// the personal vault.
export const cookTogetherMessages = pgTable('cook_together_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id').notNull().references(() => cookTogetherSessions.id),
  senderId: uuid('sender_id').references(() => profiles.id), // null = system message
  senderName: text('sender_name').notNull(),
  body: text('body').notNull(),
  kind: varchar('kind', { length: 10 }).notNull().default('text'), // text|system
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── derived from partner.ts lineage columns (single-hop parent_recipe_id) +
//    citations chain resolves multi-hop; nothing new needed there. The flag-
//    ged-content badge (CONTEXT §Community takedowns) lives on recipes: ──
//    see hardening.sql `alter table recipes add column flagged_content`.
