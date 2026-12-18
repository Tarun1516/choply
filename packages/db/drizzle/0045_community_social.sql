-- 0045 — community social layer: invite links, votes, mentions, saved,
-- mutes, notifications, trust levels.
--
--   community_invites   invite links. The TOKEN is shown once and stored
--                       HASHED (sha-256): a database leak must not hand out
--                       working invites.
--   post_votes          Reddit-style up/down; posts.score is the denormalized
--                       sum used for sorting.
--   post_mentions       metadata only: the client parses @name against the
--                       roster and sends ids, because the server cannot read
--                       the encrypted message.
--   saved_posts         per-person bookmarks of visible messages.
--   channel_mutes       silence a channel until a time.
--   notifications       content-free inbox rows that POINT at a message.
--   community_members.trust_level   Discourse TL0-TL4.

ALTER TABLE community_members ADD COLUMN IF NOT EXISTS trust_level integer NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS score integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS community_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  community_id uuid NOT NULL REFERENCES communities(id),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES profiles(id),
  expires_at timestamp with time zone,
  max_uses integer,
  uses integer NOT NULL DEFAULT 0,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS community_invites_community_idx ON community_invites (community_id);

CREATE TABLE IF NOT EXISTS post_votes (
  post_id uuid NOT NULL REFERENCES posts(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  value integer NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS post_mentions (
  post_id uuid NOT NULL REFERENCES posts(id),
  mentioned_user_id uuid NOT NULL REFERENCES profiles(id),
  PRIMARY KEY (post_id, mentioned_user_id)
);

CREATE TABLE IF NOT EXISTS saved_posts (
  post_id uuid NOT NULL REFERENCES posts(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS channel_mutes (
  channel_id uuid NOT NULL REFERENCES channels(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  until timestamp with time zone,
  PRIMARY KEY (channel_id, user_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles(id),
  kind varchar(16) NOT NULL,
  channel_id uuid REFERENCES channels(id),
  post_id uuid,
  actor_id uuid REFERENCES profiles(id),
  read_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, read_at, created_at DESC);

-- Cross-user notifications and pushes are a legitimate write a member makes
-- on someone else's behalf (a mention, a reply), but the RLS policies only
-- permit self-scoped inserts. This definer function is the one sanctioned
-- path: it checks the caller can see the channel, writes the recipient's
-- notification AND the content-free inbox row pushDispatch fans out, and
-- refuses anything else.
CREATE OR REPLACE FUNCTION notify_channel_member(
  ch_id uuid,
  recipient_id uuid,
  notif_kind text,
  p_post_id uuid,
  actor_id uuid
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  if actor_id <> app_current_user_id() then
    raise exception 'cannot notify on behalf of another cook' using errcode = '42501';
  end if;
  if not can_view_channel(ch_id) then
    raise exception 'not a member of this channel' using errcode = '42501';
  end if;
  if recipient_id = app_current_user_id() then
    return; -- never notify yourself
  end if;
  insert into notifications (user_id, kind, channel_id, post_id, actor_id)
  values (recipient_id, notif_kind, ch_id, p_post_id, actor_id);
  -- Content-free inbox row: its copy names the action, never the message.
  insert into inbox_items (user_id, type, payload)
  values (recipient_id,
          case when notif_kind = 'mention' then 'community_mention' else 'community_reply' end,
          jsonb_build_object('channelId', ch_id, 'postId', p_post_id));
end;
$fn$;

-- ── RLS ──
ALTER TABLE community_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE post_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE post_mentions ENABLE ROW LEVEL SECURITY;
ALTER TABLE saved_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_mutes ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Invites: managers see their community's invites; nobody can SELECT a token
-- (it is stored hashed and never returned). Writes go through the API, which
-- checks the manager role.
DROP POLICY IF EXISTS community_invites_select ON community_invites;
CREATE POLICY community_invites_select ON community_invites FOR SELECT
  USING (can_view_community(community_id));
DROP POLICY IF EXISTS community_invites_insert ON community_invites;
CREATE POLICY community_invites_insert ON community_invites FOR INSERT
  WITH CHECK (
    created_by = app_current_user_id()
    AND EXISTS (SELECT 1 FROM communities c WHERE c.id = community_invites.community_id AND (c.owner_id = app_current_user_id() OR can_view_community(c.id)))
  );
DROP POLICY IF EXISTS community_invites_update ON community_invites;
CREATE POLICY community_invites_update ON community_invites FOR UPDATE
  USING (EXISTS (SELECT 1 FROM communities c WHERE c.id = community_invites.community_id AND c.owner_id = app_current_user_id()));

-- Votes: readable when the post is; one's own vote is writable.
DROP POLICY IF EXISTS post_votes_select ON post_votes;
CREATE POLICY post_votes_select ON post_votes FOR SELECT
  USING (EXISTS (SELECT 1 FROM posts p WHERE p.id = post_votes.post_id AND can_view_channel(p.channel_id)));
DROP POLICY IF EXISTS post_votes_insert ON post_votes;
CREATE POLICY post_votes_insert ON post_votes FOR INSERT
  WITH CHECK (user_id = app_current_user_id() AND EXISTS (SELECT 1 FROM posts p WHERE p.id = post_votes.post_id AND can_view_channel(p.channel_id)));
DROP POLICY IF EXISTS post_votes_update ON post_votes;
CREATE POLICY post_votes_update ON post_votes FOR UPDATE
  USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS post_votes_delete ON post_votes;
CREATE POLICY post_votes_delete ON post_votes FOR DELETE
  USING (user_id = app_current_user_id());

-- Mentions: visible to the mentioned cook and to anyone who can see the post.
DROP POLICY IF EXISTS post_mentions_select ON post_mentions;
CREATE POLICY post_mentions_select ON post_mentions FOR SELECT
  USING (
    mentioned_user_id = app_current_user_id()
    OR EXISTS (SELECT 1 FROM posts p WHERE p.id = post_mentions.post_id AND can_view_channel(p.channel_id))
  );
DROP POLICY IF EXISTS post_mentions_insert ON post_mentions;
CREATE POLICY post_mentions_insert ON post_mentions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM posts p WHERE p.id = post_mentions.post_id AND p.author_id = app_current_user_id()));

-- Saved: strictly personal.
DROP POLICY IF EXISTS saved_posts_select ON saved_posts;
CREATE POLICY saved_posts_select ON saved_posts FOR SELECT USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS saved_posts_insert ON saved_posts;
CREATE POLICY saved_posts_insert ON saved_posts FOR INSERT WITH CHECK (user_id = app_current_user_id());
DROP POLICY IF EXISTS saved_posts_delete ON saved_posts;
CREATE POLICY saved_posts_delete ON saved_posts FOR DELETE USING (user_id = app_current_user_id());

-- Mutes: strictly personal.
DROP POLICY IF EXISTS channel_mutes_select ON channel_mutes;
CREATE POLICY channel_mutes_select ON channel_mutes FOR SELECT USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS channel_mutes_insert ON channel_mutes;
CREATE POLICY channel_mutes_insert ON channel_mutes FOR INSERT WITH CHECK (user_id = app_current_user_id());
DROP POLICY IF EXISTS channel_mutes_update ON channel_mutes;
CREATE POLICY channel_mutes_update ON channel_mutes FOR UPDATE USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS channel_mutes_delete ON channel_mutes;
CREATE POLICY channel_mutes_delete ON channel_mutes FOR DELETE USING (user_id = app_current_user_id());

-- Notifications: strictly personal; written by the API (service path) on
-- behalf of the actor. The insert policy only lets a cook create rows
-- ATTRIBUTED TO THEMSELVES (actor_id), so no one can forge another's inbox.
DROP POLICY IF EXISTS notifications_select ON notifications;
CREATE POLICY notifications_select ON notifications FOR SELECT USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS notifications_insert ON notifications;
CREATE POLICY notifications_insert ON notifications FOR INSERT
  WITH CHECK (actor_id = app_current_user_id());
DROP POLICY IF EXISTS notifications_update ON notifications;
CREATE POLICY notifications_update ON notifications FOR UPDATE USING (user_id = app_current_user_id());

-- Grants are applied by the deployment script after it creates app_user.
-- Guarded so a bare migration (test harness, fresh DB) does not fail.
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION notify_channel_member(uuid, uuid, text, uuid, uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;
