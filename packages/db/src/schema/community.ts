import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, boolean, integer, timestamp, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';
import { creatorProfiles } from './creator';

// ── channels · F12 (05-Data-Model §15) ──
export const channels = pgTable('channels', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  name: text('name').notNull(),
  slug: text('slug').unique().notNull(),
  description: text('description'),
  coverUrl: text('cover_url'),
  visibility: varchar('visibility', { length: 10 }).notNull().default('public'),
  memberCount: integer('member_count').notNull().default(0),
  nsfwFlag: boolean('nsfw_flag').notNull().default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** 'channel' | 'group' | 'dm'. Direct messages are private channels with
   *  kind='dm' and a stable directKey so the pair is never duplicated. */
  kind: varchar('kind', { length: 12 }).notNull().default('channel'),
  communityId: uuid('community_id'),
  /** Sorted pair of profile ids for DMs ("a:b"), unique when set. */
  directKey: text('direct_key'),
  /** True once the channel has subscription plans: access needs a subscription. */
  paid: boolean('paid').notNull().default(false),
  /** Role settings (0050): may plain members add people and/or remove people?
   *  Removal by a member always goes through an owner/admin request flow.
   *  Moderators/admins can always add and remove; the owner can always do both. */
  membersCanAdd: boolean('members_can_add').notNull().default(false),
  membersCanRemove: boolean('members_can_remove').notNull().default(false),
  /** Read-only for members: only the owner and admins may post. */
  readOnlyMembers: boolean('read_only_members').notNull().default(false),
  /** "Anyone can message" (0051): when false only the owner and admins may
   *  post. Positive form of readOnlyMembers and takes precedence when set. */
  membersCanPost: boolean('members_can_post').notNull().default(true),
  /** Public channels only (0055): people who join by themselves, or by a
   *  member's link, wait for the owner or an admin to accept them. */
  joinApproval: boolean('join_approval').notNull().default(false),
});

// ── communities · Discord/Slack-style servers that group channels ──
export const communities = pgTable('communities', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => profiles.id),
  name: text('name').notNull(),
  slug: text('slug').unique().notNull(),
  description: text('description'),
  iconUrl: text('icon_url'),
  visibility: varchar('visibility', { length: 10 }).notNull().default('public'),
  /** Role settings (0050), mirrored from the creation sheet and editable by
   *  the owner/admin afterwards. See channels.membersCanAdd / membersCanRemove. */
  membersCanAdd: boolean('members_can_add').notNull().default(false),
  membersCanRemove: boolean('members_can_remove').notNull().default(false),
  readOnlyMembers: boolean('read_only_members').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── channel_invites · unique, revocable share links for one channel ──────
// Same hashed-token design as community_invites: the token is shown once and
// only its hash is stored, so a database leak cannot hand out working links.
// Channel invites are deliberately a SEPARATE table from community_invites:
// an invite row carries the channel it belongs to, so a token for channel A
// can never resolve to channel B (no IDOR across communities/channels).
export const channelInvites = pgTable('channel_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  tokenHash: text('token_hash').notNull().unique(),
  createdBy: uuid('created_by').notNull().references(() => profiles.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── dm_requests · a first DM that is waiting for the recipient's consent ──
// When the recipient's dm_policy is 'request', the sender's first message is
// held here (ciphertext included) instead of being written to the feed. The
// recipient accepts (the message is delivered and the conversation opens) or
// declines (the row is closed; the sender is not told and cannot re-ask
// repeatedly — decline also blocks that pair until explicitly unblocked).
export const dmRequests = pgTable('dm_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  senderId: uuid('sender_id').notNull().references(() => profiles.id),
  recipientId: uuid('recipient_id').notNull().references(() => profiles.id),
  status: varchar('status', { length: 10 }).notNull().default('pending'), // pending|accepted|declined|blocked
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
});

// ── member_removal_requests · two-level approval to remove a member ──────
// Created by the owner (auto-approved) or by a member/admin when the channel's
// settings allow removal requests. A request from an admin or member must be
// approved at level 1 (the owner) and level 2 (the first admin, i.e. the
// earliest-promoted moderator other than the owner) before the member is
// removed. The row survives approval so the action stays auditable.
export const memberRemovalRequests = pgTable('member_removal_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  targetId: uuid('target_id').notNull().references(() => profiles.id),
  requestedBy: uuid('requested_by').notNull().references(() => profiles.id),
  reason: text('reason'),
  status: varchar('status', { length: 10 }).notNull().default('pending'), // pending|approved|rejected|withdrawn
  /** Null until approved; set to the approving cook's id. */
  level1By: uuid('level1_by').references(() => profiles.id),
  level1At: timestamp('level1_at', { withTimezone: true }),
  level2By: uuid('level2_by').references(() => profiles.id),
  level2At: timestamp('level2_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const communityMembers = pgTable('community_members', {
  communityId: uuid('community_id').notNull().references(() => communities.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  role: varchar('role', { length: 10 }).notNull().default('member'),
  /** Discourse-style trust level 0-4 (see docs/community/phase-3-spec.md). */
  trustLevel: integer('trust_level').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.communityId, t.userId] } }]);

// ── channel_members ──
export const channelMembers = pgTable('channel_members', {
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  role: varchar('role', { length: 10 }).notNull().default('member'),
  joinedVia: varchar('joined_via', { length: 10 }).notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.channelId, t.userId] } }]);

// ── e2e_keys · per-DEVICE public keys for community E2E ──
// The private halves never leave the device (SecureStore). The server stores
// only what it needs to route sealed conversation keys: the X25519 public key
// (used with crypto_box_seal) and the Ed25519 public key (so a peer can verify
// a device's seal signature). One row per device, keyed by a client-generated
// device id, so a cook signed in on phone + tablet has two rows.
//
// PUBLIC ON PURPOSE: sealed-box encryption needs the sender to read the
// recipient's public key, and public keys are not secrets. RLS below limits
// writes to the owning cook; reads are open to any signed-in cook (same
// exposure as the public_cook() identity directory).
export const e2eKeys = pgTable('e2e_keys', {
  userId: uuid('user_id').notNull().references(() => profiles.id),
  deviceId: text('device_id').notNull(),
  boxPublicKey: text('box_public_key').notNull(),
  signPublicKey: text('sign_public_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.userId, t.deviceId] } }]);

// ── e2e_conversation_keys · one content key per channel, sealed per device ──
// A conversation (channel/group/DM) has ONE random 32-byte key. Every member
// device gets that key sealed to its X25519 public key with
// crypto_box_seal, so only that device can open it. The server never sees the
// plaintext key, and a message is just ciphertext under it.
//
// `author_key` records which device sealed the envelope, so a member can see
// which device vouched for the key. Removing a member deletes their rows and
// re-seals a fresh key to the remaining devices (rotation): an ex-member's
// stored key then opens nothing new.
export const e2eConversationKeys = pgTable('e2e_conversation_keys', {
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  deviceId: text('device_id').notNull(),
  /** crypto_box_seal(conversation key, device box public key), base64. */
  sealedKey: text('sealed_key').notNull(),
  /** Device that produced this envelope (rotation provenance). */
  authorDeviceId: text('author_device_id'),
  /** Monotonic rotation generation; a member only ever uses the newest. */
  generation: integer('generation').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.channelId, t.userId, t.deviceId] } }]);

// ── posts · FR-12.3 ──
export const posts = pgTable('posts', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  authorId: uuid('author_id').notNull().references(() => profiles.id),
  kind: varchar('kind', { length: 10 }).notNull(),
  recipeId: uuid('recipe_id').references(() => recipes.id),
  /** Plaintext body. In E2E mode the client sends `ciphertext` instead and
   *  this stays NULL: the server never sees the message text. */
  body: text('body'),
  /** XChaCha20-Poly1305 envelope (nonce‖ct), base64, under the channel's
   *  conversation key. AAD binds channel id + sender id + post id. */
  ciphertext: text('ciphertext'),
  /** Envelope header: { alg, keyGen, senderDeviceId } as JSON text. */
  encryptionMeta: text('encryption_meta'),
  mediaUrls: text('media_urls').array().notNull().default(sql`'{}'`),
  likeCount: integer('like_count').notNull().default(0),
  commentCount: integer('comment_count').notNull().default(0),
  pinned: boolean('pinned').notNull().default(false),
  /** Sum of post_votes values (denormalized for Reddit-style sorting). */
  score: integer('score').notNull().default(0),
  /** Auto-hidden after several reports, pending a moderator decision. The
   *  author sees "under review" instead of their post. */
  hiddenByFlags: boolean('hidden_by_flags').notNull().default(false),
  /** Thread parent: a reply is a post with parentId set. Replies are excluded
   *  from the channel feed and listed under their parent. */
  parentId: uuid('parent_id'),
  /** Set on every edit; the UI renders an "edited" marker. */
  editedAt: timestamp('edited_at', { withTimezone: true }),
  /** The id the SENDER generated before the row existed; bound into the
   *  message AAD so the author can decrypt their own sent messages. */
  clientId: text('client_id'),
  /** Monotonic edit counter, bound into the message AAD so an old ciphertext
   *  cannot be replayed as the latest version. */
  editCount: integer('edit_count').notNull().default(0),
  // FR-12.4 auto-screening flag — flagged posts stay visible pending review.
  nsfwFlag: boolean('nsfw_flag').notNull().default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── message_reactions ──
// The server must group identical emoji without learning them: `emojiTag` is
// HMAC(conversation key, emoji), deterministic inside one conversation and
// opaque outside it, while `emojiCiphertext` is the emoji itself encrypted for
// members to render the chip. One row per (post, user, emoji).
export const messageReactions = pgTable('message_reactions', {
  postId: uuid('post_id').notNull().references(() => posts.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  emojiTag: text('emoji_tag').notNull(),
  emojiCiphertext: text('emoji_ciphertext').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.postId, t.userId, t.emojiTag] } }]);

// ── message_attachments ──
// Files are encrypted on the DEVICE before upload: R2 holds ciphertext only,
// and the per-file key is itself sealed under the conversation key
// (`fileKeySealed`). Mime type and filename are encrypted to members because
// both leak content ("resume.pdf"). Byte size is unavoidable metadata.
export const messageAttachments = pgTable('message_attachments', {
  id: uuid('id').primaryKey().defaultRandom(),
  postId: uuid('post_id').notNull().references(() => posts.id),
  r2Key: text('r2_key').notNull(),
  mimeCiphertext: text('mime_ciphertext').notNull(),
  nameCiphertext: text('name_ciphertext').notNull(),
  /** The per-file key, sealed to the conversation key (base64). */
  fileKeySealed: text('file_key_sealed').notNull(),
  byteSize: integer('byte_size').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── channel_read_state ──
// The unread badge is a count of posts newer than `lastReadAt`. No content is
// involved, so this stays plain metadata even under full E2E.
export const channelReadState = pgTable('channel_read_state', {
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  lastReadAt: timestamp('last_read_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.channelId, t.userId] } }]);

// ── Phase 3: community social layer ───────────────────────────────────────

// Invite links. The TOKEN is shown once and stored hashed: a database leak
// must not hand out working invites.
export const communityInvites = pgTable('community_invites', {
  id: uuid('id').primaryKey().defaultRandom(),
  communityId: uuid('community_id').notNull().references(() => communities.id),
  tokenHash: text('token_hash').notNull().unique(),
  createdBy: uuid('created_by').notNull().references(() => profiles.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  maxUses: integer('max_uses'),
  uses: integer('uses').notNull().default(0),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Reddit-style votes. `posts.score` is the denormalized sum for sorting.
export const postVotes = pgTable('post_votes', {
  postId: uuid('post_id').notNull().references(() => posts.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  value: integer('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.postId, t.userId] } }]);

// Mentions are METADATA: the client parses @name against the roster and sends
// ids beside the ciphertext, because the server cannot read the message.
export const postMentions = pgTable('post_mentions', {
  postId: uuid('post_id').notNull().references(() => posts.id),
  mentionedUserId: uuid('mentioned_user_id').notNull().references(() => profiles.id),
}, (t) => [{ pk: { columns: [t.postId, t.mentionedUserId] } }]);

export const savedPosts = pgTable('saved_posts', {
  postId: uuid('post_id').notNull().references(() => posts.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.postId, t.userId] } }]);

/** "Delete for me" (0052): the message is hidden from this cook only. */
export const postHides = pgTable('post_hides', {
  postId: uuid('post_id').notNull().references(() => posts.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.userId, t.postId] } }]);

export const channelMutes = pgTable('channel_mutes', {
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  until: timestamp('until', { withTimezone: true }),
}, (t) => [{ pk: { columns: [t.channelId, t.userId] } }]);

// In-app notification inbox. Content-free by design: it points at a message,
// so a notification row leaks nothing even if the database is read.
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  kind: varchar('kind', { length: 16 }).notNull(),
  channelId: uuid('channel_id').references(() => channels.id),
  postId: uuid('post_id'),
  actorId: uuid('actor_id').references(() => profiles.id),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Phase 5: creator subscriptions ────────────────────────────────────────
// A paid channel has one or more plans. The subscriber pays the sticker
// price; Uneats's fee and the gateway fee come out of it (see
// @uneats/shared splitCreatorPayment) and the creator's share is what a
// payout owes them. provider_ref is unique so a replayed webhook cannot
// double-credit.
export const subscriptionPlans = pgTable('subscription_plans', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  creatorId: uuid('creator_id').notNull().references(() => creatorProfiles.id),
  name: text('name').notNull(),
  priceMinor: integer('price_minor').notNull(),
  /** Uneats's cut and the estimated gateway fee, basis points. */
  feeBps: integer('fee_bps').notNull().default(1000),
  gatewayBps: integer('gateway_bps').notNull().default(200),
  interval: varchar('interval', { length: 10 }).notNull().default('month'),
  trialDays: integer('trial_days').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const channelSubscriptions = pgTable('channel_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  planId: uuid('plan_id').notNull().references(() => subscriptionPlans.id),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  subscriberId: uuid('subscriber_id').notNull().references(() => profiles.id),
  status: varchar('status', { length: 12 }).notNull().default('active'), // trialing|active|past_due|canceled|expired
  provider: varchar('provider', { length: 12 }).notNull().default('razorpay'),
  providerRef: text('provider_ref').unique(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  trialEndsAt: timestamp('trial_ends_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ uniq: { columns: [t.channelId, t.subscriberId] } }]);

export const subscriptionPayments = pgTable('subscription_payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  subscriptionId: uuid('subscription_id').notNull().references(() => channelSubscriptions.id),
  amountMinor: integer('amount_minor').notNull(),
  platformShareMinor: integer('platform_share_minor').notNull(),
  gatewayFeeMinor: integer('gateway_fee_minor').notNull(),
  /** Reconciled from the provider's settlement; null until then. */
  gatewayFeeActualMinor: integer('gateway_fee_actual_minor'),
  creatorShareMinor: integer('creator_share_minor').notNull(),
  providerPaymentId: text('provider_payment_id').unique(),
  status: varchar('status', { length: 10 }).notNull().default('paid'),
  paidAt: timestamp('paid_at', { withTimezone: true }).notNull().defaultNow(),
  /** The payout that settled this line's creator share; null until paid. */
  payoutId: uuid('payout_id'),
});

// What each Razorpay order was created for. Verify reads the plan, owner and
// amount from here rather than trusting the ids the client sends back.
export const subscriptionOrders = pgTable('subscription_orders', {
  orderId: text('order_id').primaryKey(),
  planId: uuid('plan_id').notNull().references(() => subscriptionPlans.id),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  subscriberId: uuid('subscriber_id').notNull().references(() => profiles.id),
  amountMinor: integer('amount_minor').notNull(),
  /** Set once the order's payment settled; an order pays once. */
  paymentId: text('payment_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  paidAt: timestamp('paid_at', { withTimezone: true }),
});

export const creatorPayouts = pgTable('creator_payouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  creatorId: uuid('creator_id').notNull().references(() => creatorProfiles.id),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
  amountMinor: integer('amount_minor').notNull(),
  status: varchar('status', { length: 10 }).notNull().default('pending'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  reference: text('reference'),
  createdBy: uuid('created_by').references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── Phase 6: learning layer (courses, events) ─────────────────────────────
// A course belongs to a channel; lessons are E2E like posts (ciphertext only,
// the server never reads a lesson body). Progress is per cook, and an event is
// a LiveKit room the channel's members may join.

export const courses = pgTable('courses', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  creatorId: uuid('creator_id').notNull().references(() => creatorProfiles.id),
  title: text('title').notNull(),
  description: text('description'),
  coverUrl: text('cover_url'),
  published: boolean('published').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const lessons = pgTable('lessons', {
  id: uuid('id').primaryKey().defaultRandom(),
  courseId: uuid('course_id').notNull().references(() => courses.id),
  title: text('title').notNull(),
  /** E2E envelope, exactly like posts: the server stores it and cannot open it. */
  bodyCiphertext: text('body_ciphertext'),
  encryptionMeta: text('encryption_meta'),
  orderIndex: integer('order_index').notNull().default(0),
  published: boolean('published').notNull().default(false),
  /** Duration in minutes, for progress UX (metadata, not content). */
  estimatedMinutes: integer('estimated_minutes'),
  /** Who wrote it: part of the E2E AAD (the sender id), so a reader can
   *  rebuild the same binding as the author. */
  createdBy: uuid('created_by').references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const lessonProgress = pgTable('lesson_progress', {
  lessonId: uuid('lesson_id').notNull().references(() => lessons.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.lessonId, t.userId] } }]);

export const communityEvents = pgTable('community_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  title: text('title').notNull(),
  description: text('description'),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** LiveKit room name; minted at join time, never a secret in the row. */
  livekitRoom: text('livekit_room'),
  createdBy: uuid('created_by').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// RSVP to an event, with the cook's own reminder choice. `remind_at` is what
// the reminder sweep dispatches on; 'none' stores no time.
export const eventRsvps = pgTable('event_rsvps', {
  eventId: uuid('event_id').notNull().references(() => communityEvents.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  /** going | maybe | not_going */
  status: varchar('status', { length: 12 }).notNull().default('going'),
  remindAt: timestamp('remind_at', { withTimezone: true }),
  remindedAt: timestamp('reminded_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.eventId, t.userId] } }]);

// ── Phase 4: moderation ───────────────────────────────────────────────────

// Sanctions applied by moderators, scoped to a channel or a community.
// Expired rows stop applying on their own (every check filters by time).
export const userSanctions = pgTable('user_sanctions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  channelId: uuid('channel_id').references(() => channels.id),
  communityId: uuid('community_id').references(() => communities.id),
  kind: varchar('kind', { length: 10 }).notNull(), // warn|silence|suspend|ban
  reason: text('reason'),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdBy: uuid('created_by').notNull().references(() => profiles.id),
  liftedAt: timestamp('lifted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// Append-only audit trail: who moderated what, why, and when.
export const moderationActions = pgTable('moderation_actions', {
  id: uuid('id').primaryKey().defaultRandom(),
  moderatorId: uuid('moderator_id').notNull().references(() => profiles.id),
  targetType: varchar('target_type', { length: 10 }).notNull(), // post|user|report
  targetId: uuid('target_id').notNull(),
  action: varchar('action', { length: 20 }).notNull(),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// A community's published rules, shown on its page and to new members.
export const communityRules = pgTable('community_rules', {
  id: uuid('id').primaryKey().defaultRandom(),
  communityId: uuid('community_id').notNull().references(() => communities.id),
  position: integer('position').notNull().default(0),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── comments ──
export const comments = pgTable('comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  postId: uuid('post_id').notNull().references(() => posts.id),
  authorId: uuid('author_id').notNull().references(() => profiles.id),
  /** Plaintext body; NULL when the comment arrived as `ciphertext`. */
  body: text('body'),
  /** Same envelope shape as posts.ciphertext, AAD-bound to the comment. */
  ciphertext: text('ciphertext'),
  encryptionMeta: text('encryption_meta'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── likes ──
export const likes = pgTable('likes', {
  postId: uuid('post_id').notNull().references(() => posts.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.postId, t.userId] } }]);

// ── reports · FR-12.4 moderation queue ──
export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  reporterId: uuid('reporter_id').notNull().references(() => profiles.id),
  targetType: varchar('target_type', { length: 10 }).notNull(),
  targetId: uuid('target_id').notNull(),
  reason: varchar('reason', { length: 20 }).notNull(),
  details: text('details'),
  state: varchar('state', { length: 10 }).notNull().default('open'),
  /** Set when a moderator opens/takes a report, so two moderators do not
   *  duplicate work. Cleared when the report is resolved. */
  triagedBy: uuid('triaged_by'),
  triagedAt: timestamp('triaged_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── follows · FR-12.1 follow creators (lightweight; no follower-graph feed) ──
export const follows = pgTable('follows', {
  followerId: uuid('follower_id').notNull(),
  followeeId: uuid('followee_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.followerId, t.followeeId] } }]);

// ── user_blocks · B12.1 (was hacks/follows) — personal-level "never show
//    content from this user" list. Bidirectional query: the blocker filters
//    out the blockee everywhere in feeds, profiles, and cook-together.
//    RLS (packages/db/rls/personal.sql) gates SELECT/DELETE to the blocker. ──
export const userBlocks = pgTable('user_blocks', {
  blockerId: uuid('blocker_id').notNull().references(() => profiles.id),
  blockedId: uuid('blocked_id').notNull().references(() => profiles.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.blockerId, t.blockedId] } }]);

// ── channel_bans · FR-12.2 moderator bans (per-channel) ──
export const channelBans = pgTable('channel_bans', {
  channelId: uuid('channel_id').notNull(),
  userId: uuid('user_id').notNull(),
  bannedBy: uuid('banned_by'),
  reason: text('reason'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [{ pk: { columns: [t.channelId, t.userId] } }]);

// ── cook_along_events · CONTEXT §Community: a post that publishes a link-
//    scoped cook-together session; the post IS the link publication and the
//    schedule lives here, not on the session. Interactive room cap 8–12. ──
export const cookAlongEvents = pgTable('cook_along_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  postId: uuid('post_id').notNull(),
  hostUserId: uuid('host_user_id').notNull(),
  recipeId: uuid('recipe_id').notNull(),
  scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
  interactiveCap: integer('interactive_cap').notNull().default(8),
  state: varchar('state', { length: 10 }).notNull().default('scheduled'), // scheduled|live|ended
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
