-- 0055 — invite links that can be copied again, and channels that approve people.
--
-- A public channel can now ask that people be accepted before they join
-- ("accept invite" mode). Members who may add people can make invite links, so
-- the link policies and the definer functions have to know who made each link.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS join_approval boolean NOT NULL DEFAULT false;
--> statement-breakpoint

-- ── channel invite policies ─────────────────────────────────────────────────
DROP POLICY IF EXISTS channel_invites_select ON channel_invites;
--> statement-breakpoint
CREATE POLICY channel_invites_select ON channel_invites FOR SELECT USING (
  created_by = app_current_user_id()
  OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = channel_invites.channel_id
             AND m.user_id = app_current_user_id() AND m.role <> 'pending')
  OR EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_invites.channel_id AND c.owner_id = app_current_user_id())
  OR is_community_manager(channel_invites.channel_id)
);
--> statement-breakpoint
DROP POLICY IF EXISTS channel_invites_insert ON channel_invites;
--> statement-breakpoint
CREATE POLICY channel_invites_insert ON channel_invites FOR INSERT WITH CHECK (
  created_by = app_current_user_id() AND (
    EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_invites.channel_id AND c.owner_id = app_current_user_id())
    OR EXISTS (SELECT 1 FROM channel_members m JOIN channels c ON c.id = m.channel_id
               WHERE m.channel_id = channel_invites.channel_id AND m.user_id = app_current_user_id()
                 AND (m.role IN ('owner', 'moderator') OR (c.members_can_add AND m.role <> 'pending')))
    OR is_community_manager(channel_invites.channel_id)
  )
);
--> statement-breakpoint
DROP POLICY IF EXISTS channel_invites_update ON channel_invites;
--> statement-breakpoint
CREATE POLICY channel_invites_update ON channel_invites FOR UPDATE USING (
  created_by = app_current_user_id()
  OR EXISTS (SELECT 1 FROM channels c WHERE c.id = channel_invites.channel_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = channel_invites.channel_id
             AND m.user_id = app_current_user_id() AND m.role IN ('owner', 'moderator'))
  OR is_community_manager(channel_invites.channel_id)
);
--> statement-breakpoint
-- A community link's creator, or a manager, can revoke it (it was owner only,
-- so a manager's revoke silently changed nothing).
DROP POLICY IF EXISTS community_invites_update ON community_invites;
--> statement-breakpoint
CREATE POLICY community_invites_update ON community_invites FOR UPDATE USING (
  created_by = app_current_user_id()
  OR EXISTS (SELECT 1 FROM communities c WHERE c.id = community_invites.community_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = community_invites.community_id
             AND m.user_id = app_current_user_id() AND m.role IN ('owner', 'moderator'))
);
--> statement-breakpoint

-- ── accepting a channel link ────────────────────────────────────────────────
-- A link stops working once its creator may no longer add people. Where the
-- channel approves people, only the owner's and admins' links join directly.
CREATE OR REPLACE FUNCTION accept_channel_invite(p_token_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_invite channel_invites%rowtype;
  v_channel channels%rowtype;
  v_me uuid := app_current_user_id();
  v_creator_role text;
  v_creator_manages boolean;
  v_direct boolean;
begin
  if v_me is null then
    return null;
  end if;
  select * into v_invite from channel_invites
   where token_hash = p_token_hash
     and revoked_at is null
     and (expires_at is null or expires_at > now())
     and (max_uses is null or uses < max_uses)
   for update;
  if not found then
    return null;
  end if;
  select * into v_channel from channels where id = v_invite.channel_id and deleted_at is null;
  if not found then
    return null;
  end if;

  select role into v_creator_role from channel_members
   where channel_id = v_channel.id and user_id = v_invite.created_by;
  v_creator_manages := v_channel.owner_id = v_invite.created_by
    or coalesce(v_creator_role in ('owner', 'moderator'), false)
    or exists (
      select 1 from communities cm
      left join community_members m on m.community_id = cm.id and m.user_id = v_invite.created_by
      where cm.id = v_channel.community_id
        and (cm.owner_id = v_invite.created_by or m.role in ('owner', 'moderator'))
    );
  if not (v_creator_manages
          or (v_channel.members_can_add and coalesce(v_creator_role <> 'pending', false))) then
    return null;
  end if;

  v_direct := v_creator_manages or not (v_channel.visibility = 'public' and v_channel.join_approval);

  if exists (select 1 from channel_members
              where channel_id = v_channel.id and user_id = v_me
                and (role <> 'pending' or not v_direct)) then
    return v_channel.id;
  end if;

  insert into channel_members (channel_id, user_id, role, joined_via)
  values (v_channel.id, v_me,
          case when v_direct then 'member' else 'pending' end,
          case when v_direct then 'invite' else 'approval' end)
  on conflict (channel_id, user_id) do update set role = 'member', joined_via = 'invite';

  if v_direct and v_channel.community_id is not null then
    insert into community_members (community_id, user_id, role)
    values (v_channel.community_id, v_me, 'member')
    on conflict (community_id, user_id) do nothing;
  end if;
  update channel_invites set uses = uses + 1 where id = v_invite.id;
  return v_channel.id;
end;
$fn$;
--> statement-breakpoint

-- ── accepting a community link ──────────────────────────────────────────────
-- Channels that approve people are left for the new member to ask for.
CREATE OR REPLACE FUNCTION accept_community_invite(p_token_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_invite community_invites%rowtype;
  v_me uuid := app_current_user_id();
  r record;
begin
  if v_me is null then
    return null;
  end if;
  select * into v_invite from community_invites
   where token_hash = p_token_hash
     and revoked_at is null
     and (expires_at is null or expires_at > now())
     and (max_uses is null or uses < max_uses)
   for update;
  if not found then
    return null;
  end if;
  insert into community_members (community_id, user_id, role)
  values (v_invite.community_id, v_me, 'member')
  on conflict (community_id, user_id) do nothing;
  for r in select ch.id from channels ch
            where ch.community_id = v_invite.community_id
              and ch.visibility = 'public' and not ch.join_approval and ch.deleted_at is null
  loop
    insert into channel_members (channel_id, user_id, role)
    values (r.id, v_me, 'member')
    on conflict (channel_id, user_id) do nothing;
  end loop;
  update community_invites set uses = uses + 1 where id = v_invite.id;
  return v_invite.community_id;
end;
$fn$;
--> statement-breakpoint

-- ── join-request notifications ──────────────────────────────────────────────
-- inbox_items only lets a person write their own rows, so telling someone else
-- goes through a definer function that checks the caller may send that notice.
CREATE OR REPLACE FUNCTION notify_channel_join_request(p_channel uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
begin
  if not exists (select 1 from channel_members
                  where channel_id = p_channel and user_id = v_me and role = 'pending') then
    return;
  end if;
  insert into inbox_items (user_id, type, payload, action_state)
  select m.user_id, 'channel_join_request',
         jsonb_build_object('channelId', c.id, 'channelName', c.name, 'requesterId', v_me), 'pending'
    from channel_members m
    join channels c on c.id = m.channel_id
   where m.channel_id = p_channel and m.role in ('owner', 'moderator');
end;
$fn$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION notify_channel_join_resolved(p_channel uuid, p_requester uuid, p_accepted boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  if not exists (select 1 from channel_members
                  where channel_id = p_channel and user_id = app_current_user_id()
                    and role in ('owner', 'moderator')) then
    raise exception 'not allowed to notify for this channel' using errcode = '42501';
  end if;
  insert into inbox_items (user_id, type, payload, action_state)
  values (p_requester, 'channel_join_resolved',
          jsonb_build_object('channelId', p_channel, 'accepted', p_accepted), 'pending');
end;
$fn$;
--> statement-breakpoint

DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION notify_channel_join_request(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION notify_channel_join_resolved(uuid, uuid, boolean) TO app_user;
EXCEPTION WHEN undefined_object THEN NULL;
END
$grant$;
