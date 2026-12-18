# Phase 1 spec: Slack messaging core

> Executed from `community_features.md` §6 Phase 1. Scope: message edit and
> delete with markers, reactions with an emoji picker, reply quoting, threads,
> and per-conversation drafts. Everything stays end-to-end encrypted.

## Product behavior

### Edit
- The author can edit their own message, any time (moderators can remove, not edit).
- The edited message shows an "edited" marker.
- The edit is re-encrypted: the server stores new ciphertext, bumps `editCount`
  and sets `editedAt`. Nothing plaintext is ever sent.
- AAD for an edit: `<kind>|<channelId>|<senderId>|<messageId>|e<editCount>`.
  Binding the edit count means an old ciphertext cannot be replayed as the
  latest version.

### Delete
- Author or channel moderator/owner may delete. Soft delete (`deletedAt`) plus
  the ciphertext is cleared, so even a key-holder cannot read it afterwards.
- The feed shows a tombstone ("Message deleted") to keep thread structure.

### Reactions
- Any channel member can react with any emoji; reacting twice toggles off.
- Multiple emoji per message per user are allowed (one row per emoji).
- The server stores:
  - `emoji_tag`: HMAC-SHA256(conversation key, emoji), hex, truncated. Deterministic
    per channel so identical emoji group, opaque outside it.
  - `emoji_ciphertext`: the emoji encrypted under the conversation key, so only
    members can render the chip; the server can group but not read.
- Reaction counts are shown per chip; my reactions are highlighted.
- Long-press opens the quick-reaction row; the full picker is a grid sheet.

### Threads and reply quoting
- Any message can be replied to in-thread (`parentId`). The channel shows
  "N replies" under the parent; opening it shows the thread panel.
- Thread messages are posts with `parent_id` set and are excluded from the main
  feed. A thread's AAD is the same channel AAD (the parent id is part of the
  message id binding through the parent row? No: keep it simple and bind
  `parentId` in the AAD of replies: `<kind>|<channelId>|<senderId>|<messageId>|p<parentId>`).
- "Quote" inserts the parent text into the composer as `> line` (client-side).

### Drafts
- Per-conversation draft, restored when the channel reopens. Stored locally
  (encrypted at rest by the device keystore path in `lib/storage`), not on the server:
  a draft is the most private text there is, and a local-only draft needs no API.

## API
```
PATCH  /posts/:id                  { ciphertext, encryptionMeta }   author only
DELETE /posts/:id                                                   author or moderator
GET    /posts/:id/replies           thread replies (paginated)
POST   /posts/:id/reactions        { emojiTag, emojiCiphertext }
DELETE /posts/:id/reactions/:tag
```
- All require `can_view_channel` on the post's channel.
- Reactions are idempotent (`on conflict do nothing`).
- Delete clears `ciphertext`, `body` and `encryptionMeta`.

## Data
Migration `0043_community_threads_reactions.sql`:
- `posts.parent_id uuid references posts(id)`, `edited_at`, `edit_count`
- `message_reactions(post_id, user_id, emoji_tag, emoji_ciphertext, created_at)`,
  PK `(post_id, user_id, emoji_tag)`
- RLS: reactions readable/writable when `can_view_channel` (via the post), and
  only for oneself.

## Client crypto (`lib/e2e.ts`)
- `derivingTag(key, emoji)`: HMAC-SHA256 under the conversation key, hex, 16 chars.
  WebCrypto `HMAC`; the native path uses the same WebCrypto (consistent).
- `encryptMessage` gains optional `extraAad` so edit and thread bindings reuse it.
- Reactions use `encryptMessage(emoji, key, { kind:'reaction', ... })` with the
  AAD `<postId>|<userId>|<tag>`.

## Screens
- Channel feed: reaction chips row, "N replies" line, edited marker, tombstone,
  long-press menu (React / Reply in thread / Edit / Copy / Delete / Report).
- Thread panel: parent excerpt + replies + composer.
- Emoji picker: a grid sheet with a small curated set (Smileys, Food, Gestures,
  Objects) from Unicode text (no new icon dependency).
- Composer: draft restore and quote insertion.

## i18n keys (en + all 35 locales as English fallback)
`community.edited`, `community.deletedMessage`, `community.react`,
`community.replyInThread`, `community.editMessage`, `community.copy`,
`community.deleteMessage`, `community.repliesCount` (`{{count}} replies` /
`community.repliesOne`), `community.thread`, `community.quote`,
`community.pickEmoji`, `community.couldNotEdit`, `community.couldNotReact`,
`community.couldNotDelete`, `community.threadReplyPlaceholder`.

## Tests
- Crypto: reaction tag is deterministic per channel and differs across channels;
  edited-message AAD rejects the old ciphertext; thread AAD rejects a reply
  replayed into another parent.
- API contract: PATCH by author only (403 otherwise); DELETE by author and
  moderator, clears ciphertext; reactions idempotent and toggled; replies
  excluded from the main feed.
- Real-stack E2E extension: edit round-trip, reaction grouping, thread reply.

## Done when
Two users can post, react (grouped chips), edit, delete, thread and quote in a
channel, and the database contains no plaintext for any of it.
