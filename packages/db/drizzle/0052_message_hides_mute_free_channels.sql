-- 0052 — "delete for me", mutes that actually silence, and free channels.
--
--   post_hides             one cook's "delete for me": the message leaves their
--                           feed, threads and media list, and nobody else's.
--   notify_channel_member  now writes nothing for a recipient who has muted the
--                           channel (channel_mutes.until NULL = for ever).
--   channels.paid          reset: channel subscriptions return in v0.2, so every
--                           channel is free to read and post in until then.

CREATE TABLE IF NOT EXISTS post_hides (
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

ALTER TABLE post_hides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS post_hides_select ON post_hides;
CREATE POLICY post_hides_select ON post_hides FOR SELECT USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS post_hides_insert ON post_hides;
CREATE POLICY post_hides_insert ON post_hides FOR INSERT
  WITH CHECK (
    user_id = app_current_user_id()
    AND EXISTS (SELECT 1 FROM posts p WHERE p.id = post_hides.post_id AND can_view_channel(p.channel_id))
  );
DROP POLICY IF EXISTS post_hides_delete ON post_hides;
CREATE POLICY post_hides_delete ON post_hides FOR DELETE USING (user_id = app_current_user_id());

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
  if exists (
    select 1 from channel_mutes cm
    where cm.channel_id = ch_id and cm.user_id = recipient_id
      and (cm.until is null or cm.until > now())
  ) then
    return; -- the recipient asked not to hear from this channel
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

UPDATE channels SET paid = false WHERE paid = true;
