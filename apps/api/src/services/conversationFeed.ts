// The message half of the notification screen: one row per conversation that
// has something from someone else in it, with how much of it is unread.
//
// Left out: conversations the cook muted, authors they blocked, messages they
// deleted for themselves, and ones hidden pending moderation. Message text is
// end-to-end encrypted, so only the envelope is returned; the app opens it.
import { sql, type SQL } from 'drizzle-orm';
import type { DbClient } from '@choply/db';

const CONVERSATION_LIMIT = 30;

export interface ConversationRow {
  channelId: string;
  name: string;
  kind: string;
  unread: number;
  lastAt: string;
  last: {
    postId: string;
    clientId: string | null;
    parentId: string | null;
    senderId: string;
    senderName: string;
    ciphertext: string | null;
    body: string | null;
    hasAttachments: boolean;
  };
}

/** The conversations the cook is in and has not muted, with their read mark. */
const mine = (userId: string): SQL => sql`
  select m.channel_id, r.last_read_at
  from channel_members m
  left join channel_read_state r on r.channel_id = m.channel_id and r.user_id = m.user_id
  where m.user_id = ${userId}::uuid and m.role <> 'pending'
    and not exists (
      select 1 from channel_mutes x
      where x.channel_id = m.channel_id and x.user_id = m.user_id and (x.until is null or x.until > now())
    )`;

/** A post `p` the cook would see from somebody else in conversation `m`. */
const incoming = (userId: string): SQL => sql`
  p.channel_id = m.channel_id and p.deleted_at is null and p.hidden_by_flags = false
  and p.author_id <> ${userId}::uuid
  and not exists (select 1 from post_hides h where h.post_id = p.id and h.user_id = ${userId}::uuid)
  and not exists (select 1 from user_blocks b where b.blocker_id = ${userId}::uuid and b.blocked_id = p.author_id)`;

const rowsOf = (result: unknown): Array<Record<string, unknown>> =>
  (Array.isArray(result) ? result : (result as { rows?: unknown[] } | null)?.rows ?? []) as Array<Record<string, unknown>>;

export async function conversationFeed(db: DbClient, userId: string): Promise<ConversationRow[]> {
  const result = await db.execute(sql`
    with m as (${mine(userId)})
    select c.id as channel_id, c.name, c.kind, u.n as unread,
           l.id as post_id, l.client_id, l.parent_id, l.author_id, l.ciphertext, l.body, l.created_at,
           (select display_name from public_cook(l.author_id)) as author_name,
           exists (select 1 from message_attachments a where a.post_id = l.id) as has_attachments
    from m
    join channels c on c.id = m.channel_id and c.deleted_at is null
    join lateral (
      select p.* from posts p where ${incoming(userId)}
      order by p.created_at desc limit 1
    ) l on true
    join lateral (
      select count(*)::int as n from posts p
      where ${incoming(userId)} and (m.last_read_at is null or p.created_at > m.last_read_at)
    ) u on true
    order by l.created_at desc
    limit ${CONVERSATION_LIMIT}
  `);
  return rowsOf(result).map((r) => {
    const senderName = (r.author_name as string | null) || 'Cook';
    const lastAt = new Date(r.created_at as string).toISOString();
    return {
      channelId: r.channel_id as string,
      // A 1:1 chat is known by the person, not by the channel's stored name.
      name: r.kind === 'dm' ? senderName : (r.name as string),
      kind: r.kind as string,
      unread: Number(r.unread),
      lastAt,
      last: {
        postId: r.post_id as string,
        clientId: (r.client_id as string | null) ?? null,
        parentId: (r.parent_id as string | null) ?? null,
        senderId: r.author_id as string,
        senderName,
        ciphertext: (r.ciphertext as string | null) ?? null,
        body: (r.body as string | null) ?? null,
        hasAttachments: Boolean(r.has_attachments),
      },
    };
  });
}

/** How many conversations hold something unread (the bell's share of them). */
export async function unreadConversations(db: DbClient, userId: string): Promise<number> {
  const result = await db.execute(sql`
    with m as (${mine(userId)})
    select count(*)::int as n from m
    where exists (
      select 1 from posts p
      where ${incoming(userId)} and (m.last_read_at is null or p.created_at > m.last_read_at)
    )
  `);
  return Number(rowsOf(result)[0]?.n ?? 0);
}

/** "Mark all read": every conversation the cook is in is read up to now. */
export async function markConversationsRead(db: DbClient, userId: string): Promise<void> {
  await db.execute(sql`
    insert into channel_read_state (channel_id, user_id, last_read_at)
    select channel_id, user_id, now() from channel_members
    where user_id = ${userId}::uuid and role <> 'pending'
    on conflict (channel_id, user_id) do update set last_read_at = excluded.last_read_at
  `);
}
