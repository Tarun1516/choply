# Phase 3 spec: community social layer

> Executed from `community_features.md` §6 Phase 3. Scope: roles and
> permissions, invite links (public / private / invite-only), votes/karma,
> mentions, saved messages, mutes, notifications, and Discourse-style trust
> levels. Everything message-related stays end-to-end encrypted.

## Product behavior

### Roles and permissions
The existing roles stay (`owner`, `moderator`, `member` in `community_members`).
Phase 3 adds an enforceable matrix used by every management route:

| Action | owner | moderator | member |
|---|---|---|---|
| Create invites | yes | yes | no |
| Revoke invites | yes | yes | no |
| Add/remove members | yes | yes | no |
| Change a member's role | yes | no (cannot promote) | no |
| Create channels | yes | yes | no |
| Read the roster | yes | yes | yes |

A member cannot change their own role, and the owner cannot be removed.

### Invite links (public / private / invite-only)
- `POST /communities/:id/invites` creates `{ token, expiresAt?, maxUses? }`.
  The token is random (32 bytes, base64url) and is the ONLY thing an invitee
  needs; it is shown once and stored hashed (SHA-256) so a database leak does
  not hand out working invites.
- `POST /communities/join/:token` accepts an invite: adds membership if the
  invite is unexpired and under its use cap, increments `uses`, and grants
  channel membership exactly like `POST /communities/:id/join` does.
- A `private` community can be entered ONLY by invitation or invite link.
  `public` communities keep open join.

### Votes / karma
- Up/down vote on a post: `value ∈ {1, -1}`, toggled by voting the same value
  again. `posts.score` is maintained as a sum (denormalized for sorting).
- Karma is the sum of received votes: shown on the creator profile.
- The Reddit-style sort option orders the feed by `score` then recency.

### Mentions
- The client parses `@name` against the channel roster and sends
  `mentionedUserIds` next to the ciphertext (a mention is metadata, like the
  sender; the message text stays encrypted).
- `post_mentions` rows feed the notification inbox and a push.
- The server never parses the message text (it cannot read it).

### Saved messages, mutes
- Save/unsave any visible message (`saved_posts`), listed under
  `GET /me/saved`.
- Mute a channel until a time (`channel_mutes`): no notifications, still
  unread.

### Notifications
- `notifications` rows for mentions and replies, plus existing inbox items.
- `GET /notifications` with unread counts, `POST /notifications/:id/read`.
- Push is content-free: `{ channelId, postId, kind }`.

### Trust levels (Discourse TL0-TL4, adapted)
Stored on `community_members.trust_level`, granted automatically from
activity and enforced on actions:
- TL0 new: can post 3 messages/day in each community, cannot create invites.
- TL1 basic (read 30 posts, 10 minutes): normal posting, can flag.
- TL2 member (15 days, 100 posts read, replies in 3 topics): can invite.
- TL3 regular (activity over 100 days, likes given/received): can recategorize,
  higher limits.
- TL4 leader: promoted by staff only; can moderate.
Promotion runs in a worker (`community-trust`) nightly; thresholds mirror
Discourse's defaults and are configurable.

## API
```
POST   /communities/:id/invites          { expiresInDays?, maxUses? } -> { token, expiresAt }
GET    /communities/:id/invites          (managers) active invites, token redacted
DELETE /communities/invites/:inviteId    revoke
POST   /communities/join/:token          accept an invite
POST   /posts/:id/vote                   { value: 1|-1|0 }
GET    /me/saved                        saved messages
POST   /posts/:id/save | DELETE /posts/:id/save
POST   /channels/:id/mute                { until?: ISO | null }
GET    /notifications                   { data, unread }
POST   /notifications/:id/read
POST   /notifications/read-all
GET    /me/karma
```
`POST /channels/:id/posts` and `POST /posts/:id/posts` (replies) gain optional
`mentionedUserIds: uuid[]` (max 20, members of the channel only).

## Data
Migration `0045_community_social.sql`:
- `community_invites(id, community_id, token_hash unique, created_by,
  expires_at, max_uses, uses, revoked_at, created_at)`
- `post_votes(post_id, user_id, value, created_at) PK (post_id,user_id)`
  and `posts.score integer NOT NULL DEFAULT 0`
- `post_mentions(post_id, mentioned_user_id) PK(pair)`
- `saved_posts(post_id, user_id, created_at) PK(pair)`
- `channel_mutes(channel_id, user_id, until) PK(pair)`
- `notifications(id, user_id, kind, channel_id, post_id, actor_id, read_at, created_at)`
- `community_members.trust_level integer NOT NULL DEFAULT 0`
RLS on every table: owner-scoped for personal rows (votes, saves, mutes,
notifications), post-visibility-scoped for mentions.

## Screens
- Community settings: members, roles, invites (create/copy/revoke), rules.
- Join-by-invite deep link `choply://community/join/<token>`.
- Message menu gains Save and Mute; vote buttons on each post; mention
  autocomplete in the composer; notification inbox with a badge.
- Profile shows karma and trust level.

## Tests
- API contract: invite lifecycle (create, accept, expired, over-used, revoked,
  hashed token never returned), role matrix (member cannot invite, moderator
  cannot promote), vote toggling and score, mentions restricted to channel
  members, saved/mute/notification ownership.
- Crypto: no new primitives (mentions are metadata), so the existing envelope
  tests still cover message content.
- Real-stack E2E: invite join, vote, mention notification, saved message.

## Done when
An invite-only community can be created, joined by link, moderated by a
promoted member, and a mention lands in the recipient's notification inbox,
with every message still ciphertext in the database.
