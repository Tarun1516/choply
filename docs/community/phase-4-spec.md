# Phase 4 spec: moderation and trust

> Executed from `community_features.md` §6 Phase 4. Scope: a real moderation
> queue for channel moderators, sanctions with expiry, audit trail, auto-hide
> on flags, and rules/welcome surfaces.

## Product behavior

### Who moderates
Today the queue is reachable only with a shared `X-Moderation-Key` secret: a
platform-admin credential, not a channel moderator's. Phase 4 adds the
moderator path:

- A channel owner/moderator sees the queue for **their channels** with their
  normal login (no shared key).
- A community owner/moderator sees the queue for **their community's**
  channels.
- The platform admin path (key or `admin` role) still sees everything.

Every action is re-authorized server-side; the UI only decides what to show.

### Sanctions
`user_sanctions` rows with `kind`, `reason`, `expires_at`:

| kind | effect |
|---|---|
| `warn` | inbox notice only |
| `silence` | cannot post anywhere in the community until expiry |
| `suspend` | cannot post or read the community until expiry |
| `ban` | channel membership removed; channel_bans row (existing table) |

Rules:
- A sanction is scoped to a channel or community.
- A moderator cannot sanction an owner, nor anyone with an equal or higher role.
- `expires_at` NULL = permanent. Expired rows stop applying automatically.
- Every sanction writes a `moderation_actions` audit row (who, what, why, when).

### Report queue
- States: `open → actioned | dismissed` (existing), plus a `triaged` marker when
  a moderator opens a report.
- Actions: dismiss, remove content, sanction author, reinstate (appeal).
- A report whose target post accumulates ≥ 3 open reports from distinct
  reporters is auto-hidden (soft-deleted with `hidden_by_flags = true`) until a
  moderator decides. The author sees "under review" instead of the post.

### Rules and welcome
- Each community has a rules page (`community_rules` text rows) and a welcome
  message shown to a new member once.

## API
```
GET  /moderation/queue?channelId=&communityId=&state=open   (moderator of that scope)
POST /moderation/reports/:id/triage                          (claim/open)
POST /moderation/reports/:id/action  { action: dismiss|remove_content|reinstate, sanction?: { kind, reason, expiresAt } }
POST /moderation/sanctions          { userId, channelId?|communityId?, kind, reason, expiresAt? }
GET  /moderation/sanctions?userId=                            (moderator)
POST /moderation/sanctions/:id/lift
GET  /communities/:id/rules · PUT /communities/:id/rules      (managers write)
GET  /communities/:id/welcome · acknowledged on join
```
Posting endpoints check active sanctions first and return 403 with the
sanction kind and expiry.

## Data
Migration `0046_community_moderation.sql`:
- `moderation_actions(id, moderator_id, target_type, target_id, action, reason, created_at)`
- `user_sanctions(id, user_id, channel_id, community_id, kind, reason, expires_at, created_by, lifted_at, created_at)`
- `community_rules(id, community_id, position, body, created_at)`
- `posts.hidden_by_flags boolean NOT NULL DEFAULT false`
- RLS: sanctions and actions are moderator-readable (via `can_view_channel` /
  membership), written through guarded definer functions; rules are public to
  community viewers, writable by owners.

## Screens
- Moderation queue (list of reports with target excerpt, reporter count,
  actions), reached from channel settings and community settings.
- Sanction sheet (kind, reason, duration) reachable from a member row and from
  a message menu ("Sanction author").
- Rules page (read + edit for managers), welcome card on first join.
- Author-facing "under review" state on a hidden post.

## Tests
- API contract: a moderator sees only their channels' reports; a member is
  refused; sanction blocks posting; expired sanction does not; owner cannot
  be sanctioned; auto-hide at 3 reports; audit row written; lift works.
- Real-stack E2E: report → queue → remove content → author blocked; sanction →
  post refused → lift → post allowed.

## Done when
A channel moderator can triage a report, remove the content, sanction the
author and see them blocked until the expiry, with an audit trail, and the
author sees "under review" for an auto-hidden post.
