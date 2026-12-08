import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, boolean, integer, timestamp, varchar } from 'drizzle-orm/pg-core';
import { profiles } from './users';
import { recipes } from './recipes';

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
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const communityMembers = pgTable('community_members', {
  communityId: uuid('community_id').notNull().references(() => communities.id),
  userId: uuid('user_id').notNull().references(() => profiles.id),
  role: varchar('role', { length: 10 }).notNull().default('member'),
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

// ── posts · FR-12.3 ──
export const posts = pgTable('posts', {
  id: uuid('id').primaryKey().defaultRandom(),
  channelId: uuid('channel_id').notNull().references(() => channels.id),
  authorId: uuid('author_id').notNull().references(() => profiles.id),
  kind: varchar('kind', { length: 10 }).notNull(),
  recipeId: uuid('recipe_id').references(() => recipes.id),
  body: text('body'),
  mediaUrls: text('media_urls').array().notNull().default(sql`'{}'`),
  likeCount: integer('like_count').notNull().default(0),
  commentCount: integer('comment_count').notNull().default(0),
  pinned: boolean('pinned').notNull().default(false),
  // FR-12.4 auto-screening flag — flagged posts stay visible pending review.
  nsfwFlag: boolean('nsfw_flag').notNull().default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── comments ──
export const comments = pgTable('comments', {
  id: uuid('id').primaryKey().defaultRandom(),
  postId: uuid('post_id').notNull().references(() => posts.id),
  authorId: uuid('author_id').notNull().references(() => profiles.id),
  body: text('body').notNull(),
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
