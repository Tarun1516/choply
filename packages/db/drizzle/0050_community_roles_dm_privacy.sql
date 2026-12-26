-- 0050 — community DMs, usernames, channel roles & private share links.
--
--   profiles.username             public handle, unique, assigned on insert
--   user_settings.dm_policy       'anyone' | 'mutual' | 'request'
--   channels / communities        members_can_add, members_can_remove,
--                                 read_only_members (role settings)
--   channel_invites               hashed per-channel share tokens (no IDOR)
--   dm_requests                   first DM waiting for recipient consent
--   member_removal_requests       two-level approval to remove a member
--
-- Every statement is idempotent so the local stack (which re-runs every
-- migration on each boot) applies it cleanly a second time.

-- ── usernames ────────────────────────────────────────────────────────────────
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS username text;

UPDATE profiles p
SET username = (
  CASE
    WHEN left(nullif(lower(regexp_replace(coalesce(p.display_name, ''), '[^A-Za-z0-9]+', '', 'g')), ''), 20) IS NULL THEN 'cook'
    ELSE left(nullif(lower(regexp_replace(coalesce(p.display_name, ''), '[^A-Za-z0-9]+', '', 'g')), ''), 20)
  END
) || '_' || substr(replace(p.id::text, '-', ''), 1, 8)
WHERE p.username IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_uq
  ON profiles (lower(username)) WHERE username IS NOT NULL;

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_username_format;
ALTER TABLE profiles ADD CONSTRAINT profiles_username_format
  CHECK (username IS NULL OR username ~ '^[a-z0-9_]{3,30}$');

-- Every new profile gets a handle derived from its display name plus a short
-- slice of its random uuid, so two cooks called "Asha" never collide.
CREATE OR REPLACE FUNCTION profiles_assign_username()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  base text;
BEGIN
  IF NEW.username IS NOT NULL AND NEW.username <> '' THEN
    NEW.username := lower(left(NEW.username, 30));
    RETURN NEW;
  END IF;
  base := left(nullif(lower(regexp_replace(coalesce(NEW.display_name, ''), '[^A-Za-z0-9]+', '', 'g')), ''), 20);
  IF base IS NULL OR base = '' OR base !~ '^[a-z0-9]+$' THEN
    base := 'cook';
  END IF;
  NEW.username := base || '_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_username_default ON profiles;
CREATE TRIGGER profiles_username_default
  BEFORE INSERT ON profiles FOR EACH ROW EXECUTE FUNCTION profiles_assign_username();

-- ── DM privacy setting ───────────────────────────────────────────────────────
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS dm_policy varchar(16) NOT NULL DEFAULT 'anyone';
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_dm_policy_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_dm_policy_check
  CHECK (dm_policy IN ('anyone', 'mutual', 'request'));

-- ── role settings on channels and communities ────────────────────────────────
ALTER TABLE channels ADD COLUMN IF NOT EXISTS members_can_add boolean NOT NULL DEFAULT false;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS members_can_remove boolean NOT NULL DEFAULT false;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS read_only_members boolean NOT NULL DEFAULT false;

ALTER TABLE communities ADD COLUMN IF NOT EXISTS members_can_add boolean NOT NULL DEFAULT false;
ALTER TABLE communities ADD COLUMN IF NOT EXISTS members_can_remove boolean NOT NULL DEFAULT false;
ALTER TABLE communities ADD COLUMN IF NOT EXISTS read_only_members boolean NOT NULL DEFAULT false;

-- ── per-channel invite links ─────────────────────────────────────────────────
-- A SEPARATE table from community_invites: the channel is carried BY the
-- invite row, so presenting a token can only ever resolve to the channel it
-- was minted for (a token for channel A is not accepted anywhere else). The
-- token is shown once and stored hashed.
CREATE TABLE IF NOT EXISTS channel_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  token_hash text NOT NULL UNIQUE,
  created_by uuid NOT NULL REFERENCES profiles(id),
  expires_at timestamp with time zone,
  max_uses integer,
  uses integer NOT NULL DEFAULT 0,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS channel_invites_channel_idx ON channel_invites (channel_id);

-- ── DM requests ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS dm_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  sender_id uuid NOT NULL REFERENCES profiles(id),
  recipient_id uuid NOT NULL REFERENCES profiles(id),
  status varchar(10) NOT NULL DEFAULT 'pending',
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  resolved_at timestamp with time zone
);
CREATE INDEX IF NOT EXISTS dm_requests_recipient_idx ON dm_requests (recipient_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS dm_requests_channel_pending_uq
  ON dm_requests (channel_id) WHERE status = 'pending';

-- ── member removal requests (two-level approval) ─────────────────────────────
CREATE TABLE IF NOT EXISTS member_removal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  target_id uuid NOT NULL REFERENCES profiles(id),
  requested_by uuid NOT NULL REFERENCES profiles(id),
  reason text,
  status varchar(10) NOT NULL DEFAULT 'pending',
  level1_by uuid REFERENCES profiles(id),
  level1_at timestamp with time zone,
  level2_by uuid REFERENCES profiles(id),
  level2_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS member_removal_requests_channel_idx
  ON member_removal_requests (channel_id, status);

-- ── public cook directory: now carries the username ──────────────────────────
DROP FUNCTION IF EXISTS public_cook(uuid);
CREATE OR REPLACE FUNCTION public_cook(cook_id uuid)
RETURNS TABLE (id uuid, username text, display_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select p.id, p.username, p.display_name, p.avatar_url from profiles p where p.id = cook_id $$;

DROP FUNCTION IF EXISTS search_cooks(text, integer);
CREATE OR REPLACE FUNCTION search_cooks(q text, max_rows integer DEFAULT 20)
RETURNS TABLE (id uuid, username text, display_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select p.id, p.username, p.display_name, p.avatar_url
   from profiles p
   where p.id <> coalesce(app_current_user_id(), '00000000-0000-0000-0000-000000000000'::uuid)
     and (
       lower(coalesce(p.username, '')) like '%' || lower(ltrim(coalesce(q, ''), '@')) || '%'
       or p.display_name ilike '%' || coalesce(q, '') || '%'
     )
   order by p.username nulls last, p.display_name
   limit greatest(1, least(max_rows, 50)) $$;

-- ── community helpers (mirror of rls/personal.sql definitions) ───────────────
CREATE OR REPLACE FUNCTION is_community_manager(ch_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select exists (
  select 1
  from channels c
  join communities cm on cm.id = c.community_id
  left join community_members m on m.community_id = cm.id and m.user_id = app_current_user_id()
  where c.id = ch_id
    and (cm.owner_id = app_current_user_id() or m.role in ('owner', 'moderator'))
) $$;

-- True when a block exists in EITHER direction between the caller and
-- other_id. Used by the DM routes so the blocked party cannot message the
-- blocker; definer so the caller does not need to read the other person's
-- block rows.
CREATE OR REPLACE FUNCTION is_blocked_between(other_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select exists (
  select 1 from user_blocks b
  where (b.blocker_id = app_current_user_id() and b.blocked_id = other_id)
     or (b.blocker_id = other_id and b.blocked_id = app_current_user_id())
) $$;

-- "Mutual" DM audience: both cooks share a community, or a channel/group
-- (DM channels themselves are excluded — sharing one already means they can
-- talk to each other).
CREATE OR REPLACE FUNCTION shares_audience_with(other_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select
  exists (
    select 1
    from community_members a
    join community_members b on b.community_id = a.community_id
    where a.user_id = app_current_user_id() and b.user_id = other_id
  )
  or exists (
    select 1
    from channel_members a
    join channel_members b on b.channel_id = a.channel_id
    join channels c on c.id = a.channel_id
    where a.user_id = app_current_user_id()
      and b.user_id = other_id
      and c.kind in ('channel', 'group')
      and a.role <> 'pending'
      and b.role <> 'pending'
  ) $$;

-- The recipient's DM policy without exposing their settings row.
CREATE OR REPLACE FUNCTION dm_policy_of(target_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select coalesce(
  (select us.dm_policy from user_settings us where us.user_id = target_id),
  'anyone'
) $$;

-- Latest DM request state for a channel (null when never requested).
CREATE OR REPLACE FUNCTION dm_request_status_for_channel(ch_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select dr.status from dm_requests dr
   where dr.channel_id = ch_id
   order by dr.created_at desc
   limit 1 $$;

-- ── invite acceptance (definer: the invitee cannot read a private invite) ────
CREATE OR REPLACE FUNCTION preview_channel_invite(p_token_hash text)
RETURNS TABLE (channel_id uuid, name text, kind varchar, community_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select c.id, c.name, c.kind, c.community_id
   from channel_invites ci
   join channels c on c.id = ci.channel_id and c.deleted_at is null
   where ci.token_hash = p_token_hash
     and ci.revoked_at is null
     and (ci.expires_at is null or ci.expires_at > now())
     and (ci.max_uses is null or ci.uses < ci.max_uses)
   limit 1 $$;

CREATE OR REPLACE FUNCTION accept_channel_invite(p_token_hash text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_invite channel_invites%rowtype;
  v_channel channels%rowtype;
  v_me uuid := app_current_user_id();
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
  insert into channel_members (channel_id, user_id, role, joined_via)
  values (v_channel.id, v_me, 'member', 'invite')
  on conflict (channel_id, user_id) do update
    set role = case when channel_members.role = 'pending' then 'member' else channel_members.role end;
  if v_channel.community_id is not null then
    insert into community_members (community_id, user_id, role)
    values (v_channel.community_id, v_me, 'member')
    on conflict (community_id, user_id) do nothing;
  end if;
  update channel_invites set uses = uses + 1 where id = v_invite.id;
  return v_channel.id;
end;
$fn$;

CREATE OR REPLACE FUNCTION preview_community_invite(p_token_hash text)
RETURNS TABLE (community_id uuid, name text, visibility varchar, icon_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select c.id, c.name, c.visibility, c.icon_url
   from community_invites ci
   join communities c on c.id = ci.community_id
   where ci.token_hash = p_token_hash
     and ci.revoked_at is null
     and (ci.expires_at is null or ci.expires_at > now())
     and (ci.max_uses is null or ci.uses < ci.max_uses)
   limit 1 $$;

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
              and ch.visibility = 'public' and ch.deleted_at is null
  loop
    insert into channel_members (channel_id, user_id, role)
    values (r.id, v_me, 'member')
    on conflict (channel_id, user_id) do nothing;
  end loop;
  update community_invites set uses = uses + 1 where id = v_invite.id;
  return v_invite.community_id;
end;
$fn$;

-- ── channel membership management (definer: cross-user rows + checks) ────────
-- Adds or updates a member. Allowed for: the channel owner, a channel
-- moderator (admin), a community owner/moderator for a community channel, or
-- a plain member when the channel's `members_can_add` setting is on (member
-- role only). Only the owner may grant ownership; nobody can demote an owner.
CREATE OR REPLACE FUNCTION channel_add_member(ch_id uuid, member_id uuid, member_role text DEFAULT 'member')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_channel channels%rowtype;
  v_caller_role text;
  v_role text := case when member_role = 'admin' then 'moderator' else member_role end;
  v_is_owner boolean;
  v_is_mod boolean;
  v_is_comm_mgr boolean;
  v_is_member boolean;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if v_role not in ('member', 'moderator', 'owner') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  select * into v_channel from channels where id = ch_id and deleted_at is null;
  if not found then raise exception 'channel not found' using errcode = 'P0002'; end if;
  v_is_owner := v_channel.owner_id = v_me;
  select m.role into v_caller_role from channel_members m where m.channel_id = ch_id and m.user_id = v_me;
  v_is_mod := v_caller_role in ('owner', 'moderator');
  v_is_comm_mgr := is_community_manager(ch_id);
  v_is_member := (v_caller_role is not null and v_caller_role <> 'pending')
    or (v_channel.community_id is not null and exists (
      select 1 from community_members cm where cm.community_id = v_channel.community_id and cm.user_id = v_me));
  if v_role = 'owner' and not v_is_owner then
    raise exception 'only the owner can grant ownership' using errcode = '42501';
  end if;
  if not (v_is_owner or v_is_mod or v_is_comm_mgr or (v_channel.members_can_add and v_is_member and v_role = 'member')) then
    raise exception 'not allowed to add members to this channel' using errcode = '42501';
  end if;
  insert into channel_members (channel_id, user_id, role)
  values (ch_id, member_id, v_role)
  on conflict (channel_id, user_id) do update
    set role = excluded.role
    where channel_members.role <> 'owner' and excluded.role <> 'owner';
  if v_channel.community_id is not null then
    insert into community_members (community_id, user_id, role)
    values (v_channel.community_id, member_id, 'member')
    on conflict (community_id, user_id) do nothing;
  end if;
end;
$fn$;

-- Promote/demote between member and moderator (admin). Owner and moderators
-- may do this; the owner's own role is untouchable and nobody may change the
-- owner's row. A moderator may demote another moderator (per the role rules)
-- and may not demote themselves (they can leave instead).
CREATE OR REPLACE FUNCTION channel_set_member_role(ch_id uuid, member_id uuid, new_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_owner uuid;
  v_caller_role text;
  v_target_role text;
  v_role text := case when new_role = 'admin' then 'moderator' else new_role end;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if v_role not in ('member', 'moderator') then raise exception 'invalid role' using errcode = '22023'; end if;
  select owner_id into v_owner from channels where id = ch_id and deleted_at is null;
  if not found then raise exception 'channel not found' using errcode = 'P0002'; end if;
  select role into v_caller_role from channel_members where channel_id = ch_id and user_id = v_me;
  if not (v_owner = v_me or v_caller_role in ('owner', 'moderator') or is_community_manager(ch_id)) then
    raise exception 'not allowed to change roles in this channel' using errcode = '42501';
  end if;
  if member_id = v_owner then
    raise exception 'the owner role cannot be changed' using errcode = '42501';
  end if;
  if member_id = v_me then
    raise exception 'you cannot change your own role' using errcode = '42501';
  end if;
  select role into v_target_role from channel_members where channel_id = ch_id and user_id = member_id;
  if not found then raise exception 'member not found' using errcode = 'P0002'; end if;
  update channel_members set role = v_role where channel_id = ch_id and user_id = member_id and role <> 'owner';
end;
$fn$;

-- Removes a member for good (owner / moderator / community manager only).
-- Direct removal; member-initiated removal goes through the request flow.
-- Also drops the leaver's sealed conversation keys so a rotation can follow.
CREATE OR REPLACE FUNCTION channel_remove_member(ch_id uuid, member_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_owner uuid;
  v_caller_role text;
  v_target_role text;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select owner_id into v_owner from channels where id = ch_id and deleted_at is null;
  if not found then raise exception 'channel not found' using errcode = 'P0002'; end if;
  select role into v_caller_role from channel_members where channel_id = ch_id and user_id = v_me;
  if not (v_owner = v_me or v_caller_role in ('owner', 'moderator') or is_community_manager(ch_id)) then
    raise exception 'not allowed to remove members from this channel' using errcode = '42501';
  end if;
  if member_id = v_owner then
    raise exception 'the channel owner cannot be removed' using errcode = '42501';
  end if;
  select role into v_target_role from channel_members where channel_id = ch_id and user_id = member_id;
  if not found then return; end if;
  if v_target_role = 'owner' then
    raise exception 'the channel owner cannot be removed' using errcode = '42501';
  end if;
  delete from channel_members where channel_id = ch_id and user_id = member_id;
  delete from e2e_conversation_keys where channel_id = ch_id and user_id = member_id;
end;
$fn$;

-- The "first admin" apart from the owner: the earliest-joined moderator. The
-- second-level approver for a member removal request.
CREATE OR REPLACE FUNCTION first_channel_admin(ch_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select m.user_id
   from channel_members m
   join channels c on c.id = m.channel_id
   where m.channel_id = ch_id
     and m.role = 'moderator'
     and m.user_id <> c.owner_id
   order by m.created_at asc, m.user_id asc
   limit 1 $$;

-- ── DM requests (definer: cross-user membership + inbox writes) ──────────────
CREATE OR REPLACE FUNCTION notify_dm_request(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req dm_requests%rowtype;
begin
  select * into v_req from dm_requests where id = p_request_id;
  if not found then return; end if;
  if v_req.sender_id <> app_current_user_id() then
    raise exception 'cannot notify on behalf of another cook' using errcode = '42501';
  end if;
  if v_req.recipient_id = v_req.sender_id then return; end if;
  insert into inbox_items (user_id, type, payload)
  values (v_req.recipient_id, 'dm_request',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id, 'senderId', v_req.sender_id));
  insert into notifications (user_id, kind, channel_id, actor_id)
  values (v_req.recipient_id, 'dm_request', v_req.channel_id, v_req.sender_id);
end;
$fn$;

CREATE OR REPLACE FUNCTION accept_dm_request(p_request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req dm_requests%rowtype;
  v_me uuid := app_current_user_id();
begin
  select * into v_req from dm_requests where id = p_request_id for update;
  if not found or v_req.recipient_id <> v_me or v_req.status <> 'pending' then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  insert into channel_members (channel_id, user_id, role, joined_via)
  values (v_req.channel_id, v_me, 'member', 'invite')
  on conflict (channel_id, user_id) do nothing;
  update dm_requests set status = 'accepted', resolved_at = now() where id = v_req.id;
  insert into inbox_items (user_id, type, payload)
  values (v_req.sender_id, 'dm_request_accepted',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id, 'userId', v_me));
  insert into notifications (user_id, kind, channel_id, actor_id)
  values (v_req.sender_id, 'dm_accepted', v_req.channel_id, v_me);
  return v_req.channel_id;
end;
$fn$;

CREATE OR REPLACE FUNCTION decline_dm_request(p_request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req dm_requests%rowtype;
  v_me uuid := app_current_user_id();
begin
  select * into v_req from dm_requests where id = p_request_id for update;
  if not found or v_req.recipient_id <> v_me or v_req.status <> 'pending' then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  update dm_requests set status = 'declined', resolved_at = now() where id = v_req.id;
  insert into inbox_items (user_id, type, payload)
  values (v_req.sender_id, 'dm_request_declined',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id, 'userId', v_me));
  insert into notifications (user_id, kind, channel_id, actor_id)
  values (v_req.sender_id, 'dm_declined', v_req.channel_id, v_me);
  return v_req.channel_id;
end;
$fn$;

CREATE OR REPLACE FUNCTION block_dm_request(p_request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req dm_requests%rowtype;
  v_me uuid := app_current_user_id();
begin
  select * into v_req from dm_requests where id = p_request_id for update;
  if not found or v_req.recipient_id <> v_me or v_req.status <> 'pending' then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  update dm_requests set status = 'blocked', resolved_at = now() where id = v_req.id;
  insert into user_blocks (blocker_id, blocked_id)
  values (v_me, v_req.sender_id)
  on conflict (blocker_id, blocked_id) do nothing;
  insert into inbox_items (user_id, type, payload)
  values (v_req.sender_id, 'dm_request_declined',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id, 'userId', v_me));
  return v_req.channel_id;
end;
$fn$;

-- ── removal-request notifications ───────────────────────────────────────────
CREATE OR REPLACE FUNCTION notify_removal_progress(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req member_removal_requests%rowtype;
  v_me uuid := app_current_user_id();
  v_recipient uuid;
  v_level integer;
  v_owner uuid;
  v_first_admin uuid;
begin
  select * into v_req from member_removal_requests where id = p_request_id;
  if not found or v_req.status <> 'pending' then return; end if;
  select owner_id into v_owner from channels where id = v_req.channel_id;
  if not (v_me = v_req.requested_by or v_me = v_owner or exists (
      select 1 from channel_members m where m.channel_id = v_req.channel_id and m.user_id = v_me and m.role in ('owner','moderator'))) then
    raise exception 'not allowed to notify for this request' using errcode = '42501';
  end if;
  if v_req.level1_by is null then
    v_recipient := v_owner;
    v_level := 1;
  elsif v_req.level2_by is null then
    v_first_admin := first_channel_admin(v_req.channel_id);
    if v_first_admin is not null and v_first_admin <> v_req.requested_by and v_first_admin <> v_req.target_id then
      v_recipient := v_first_admin;
    else
      select m.user_id into v_recipient from channel_members m
       where m.channel_id = v_req.channel_id and m.role = 'moderator'
         and m.user_id <> v_req.requested_by and m.user_id <> v_req.target_id
       order by m.created_at asc limit 1;
    end if;
    v_level := 2;
  end if;
  if v_recipient is null or v_recipient = v_me then return; end if;
  insert into inbox_items (user_id, type, payload)
  values (v_recipient, 'channel_removal_request',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id,
                             'targetId', v_req.target_id, 'requesterId', v_req.requested_by,
                             'reason', v_req.reason, 'level', v_level));
end;
$fn$;

CREATE OR REPLACE FUNCTION notify_removal_resolution(p_request_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_req member_removal_requests%rowtype;
  v_me uuid := app_current_user_id();
  v_owner uuid;
begin
  select * into v_req from member_removal_requests where id = p_request_id;
  if not found then return; end if;
  select owner_id into v_owner from channels where id = v_req.channel_id;
  if not (v_me = v_owner or exists (
      select 1 from channel_members m where m.channel_id = v_req.channel_id and m.user_id = v_me and m.role in ('owner','moderator'))) then
    raise exception 'not allowed to notify for this request' using errcode = '42501';
  end if;
  insert into inbox_items (user_id, type, payload)
  values (v_req.requested_by, 'channel_removal_resolved',
          jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id,
                             'status', v_req.status, 'targetId', v_req.target_id));
  if v_req.target_id <> v_req.requested_by then
    insert into inbox_items (user_id, type, payload)
    values (v_req.target_id, 'channel_removal_resolved',
            jsonb_build_object('requestId', v_req.id, 'channelId', v_req.channel_id,
                               'status', v_req.status, 'targetId', v_req.target_id));
  end if;
end;
$fn$;

-- ── grants (guarded: app_user may not exist in a bare test harness) ──────────
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION public_cook(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION search_cooks(text, integer) TO app_user;
  GRANT EXECUTE ON FUNCTION is_community_manager(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION is_blocked_between(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION shares_audience_with(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION dm_policy_of(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION dm_request_status_for_channel(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION preview_channel_invite(text) TO app_user;
  GRANT EXECUTE ON FUNCTION accept_channel_invite(text) TO app_user;
  GRANT EXECUTE ON FUNCTION preview_community_invite(text) TO app_user;
  GRANT EXECUTE ON FUNCTION accept_community_invite(text) TO app_user;
  GRANT EXECUTE ON FUNCTION channel_add_member(uuid, uuid, text) TO app_user;
  GRANT EXECUTE ON FUNCTION channel_set_member_role(uuid, uuid, text) TO app_user;
  GRANT EXECUTE ON FUNCTION channel_remove_member(uuid, uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION first_channel_admin(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION notify_dm_request(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION accept_dm_request(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION decline_dm_request(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION block_dm_request(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION notify_removal_progress(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION notify_removal_resolution(uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;

-- Cross-user functions run with definer rights; re-own them to the BYPASSRLS
-- definer role when it exists (0020), mirroring the other helpers.
DO $own$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    EXECUTE 'ALTER FUNCTION public_cook(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION search_cooks(text, integer) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION is_blocked_between(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION shares_audience_with(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION dm_policy_of(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION dm_request_status_for_channel(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION preview_channel_invite(text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION accept_channel_invite(text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION preview_community_invite(text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION accept_community_invite(text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION channel_add_member(uuid, uuid, text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION channel_set_member_role(uuid, uuid, text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION channel_remove_member(uuid, uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION first_channel_admin(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION notify_dm_request(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION accept_dm_request(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION decline_dm_request(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION block_dm_request(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION notify_removal_progress(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION notify_removal_resolution(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION is_community_manager(uuid) OWNER TO choply_rls_definer';
  END IF;
END;
$own$;

-- ── community membership management (definer: cross-user rows + checks) ─────
-- Adding another cook to a community (by an owner/manager) and removing one
-- writes rows the caller does not own, which the self-scoped community_members
-- policies refuse under FORCE RLS. These definer functions re-check the role
-- matrix server-side and do the write.
CREATE OR REPLACE FUNCTION community_add_member(comm_id uuid, member_id uuid, member_role text DEFAULT 'member')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_owner boolean;
  v_caller_role text;
  v_role text := case when member_role = 'admin' then 'moderator' else member_role end;
  v_comm communities%rowtype;
  r record;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if v_role not in ('member', 'moderator', 'owner') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  select * into v_comm from communities where id = comm_id;
  if not found then raise exception 'community not found' using errcode = 'P0002'; end if;
  v_owner := v_comm.owner_id = v_me;
  select role into v_caller_role from community_members where community_id = comm_id and user_id = v_me;
  if not (v_owner or v_caller_role in ('owner', 'moderator')) then
    raise exception 'only an owner or manager can add members' using errcode = '42501';
  end if;
  if v_role = 'owner' and not v_owner then
    raise exception 'only the owner can grant the owner role' using errcode = '42501';
  end if;
  insert into community_members (community_id, user_id, role)
  values (comm_id, member_id, v_role)
  on conflict (community_id, user_id) do update
    set role = excluded.role
    where community_members.role <> 'owner';
  for r in select ch.id, ch.visibility from channels ch
            where ch.community_id = comm_id and ch.deleted_at is null
  loop
    if r.visibility = 'public' or v_role <> 'member' then
      insert into channel_members (channel_id, user_id, role)
      values (r.id, member_id, case when v_role = 'member' then 'member' else 'moderator' end)
      on conflict (channel_id, user_id) do nothing;
    end if;
  end loop;
end;
$fn$;

CREATE OR REPLACE FUNCTION community_set_member_role(comm_id uuid, member_id uuid, new_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_owner uuid;
  v_caller_role text;
  v_target_role text;
  v_role text := case when new_role = 'admin' then 'moderator' else new_role end;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  if v_role not in ('member', 'moderator', 'owner') then
    raise exception 'invalid role' using errcode = '22023';
  end if;
  select owner_id into v_owner from communities where id = comm_id;
  if not found then raise exception 'community not found' using errcode = 'P0002'; end if;
  select role into v_caller_role from community_members where community_id = comm_id and user_id = v_me;
  if not (v_owner or v_caller_role in ('owner', 'moderator')) then
    raise exception 'only an owner or manager can change roles' using errcode = '42501';
  end if;
  if v_role = 'owner' and not v_owner then
    raise exception 'only the owner can grant the owner role' using errcode = '42501';
  end if;
  select role into v_target_role from community_members where community_id = comm_id and user_id = member_id;
  if not found then raise exception 'member not found' using errcode = 'P0002'; end if;
  if v_target_role = 'owner' and v_owner then
    raise exception 'the owner role cannot be changed' using errcode = '42501';
  end if;
  if member_id = v_me then
    raise exception 'you cannot change your own role' using errcode = '42501';
  end if;
  update community_members set role = v_role where community_id = comm_id and user_id = member_id;
end;
$fn$;

CREATE OR REPLACE FUNCTION community_remove_member(comm_id uuid, member_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_me uuid := app_current_user_id();
  v_owner uuid;
  v_caller_role text;
  v_target_role text;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select owner_id into v_owner from communities where id = comm_id;
  if not found then raise exception 'community not found' using errcode = 'P0002'; end if;
  select role into v_caller_role from community_members where community_id = comm_id and user_id = v_me;
  if not (v_owner or v_caller_role in ('owner', 'moderator') or member_id = v_me) then
    raise exception 'not allowed to remove members from this community' using errcode = '42501';
  end if;
  select role into v_target_role from community_members where community_id = comm_id and user_id = member_id;
  if not found then return; end if;
  if v_target_role = 'owner' then
    raise exception 'the community owner cannot be removed' using errcode = '42501';
  end if;
  delete from community_members where community_id = comm_id and user_id = member_id;
  -- Also drop channel membership for this community's channels.
  delete from channel_members cm
   using channels ch
   where cm.channel_id = ch.id and ch.community_id = comm_id and cm.user_id = member_id;
end;
$fn$;

-- Membership helpers the routes read through (definer so a caller without
-- rights to the other cook's rows can still resolve roles they need).
CREATE OR REPLACE FUNCTION channel_member_role(ch_id uuid, usr_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select role from channel_members where channel_id = ch_id and user_id = usr_id limit 1 $$;

CREATE OR REPLACE FUNCTION community_member_role(comm_id uuid, usr_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select role from community_members where community_id = comm_id and user_id = usr_id limit 1 $$;

DO $grant2$
BEGIN
  GRANT EXECUTE ON FUNCTION community_add_member(uuid, uuid, text) TO app_user;
  GRANT EXECUTE ON FUNCTION community_set_member_role(uuid, uuid, text) TO app_user;
  GRANT EXECUTE ON FUNCTION community_remove_member(uuid, uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION channel_member_role(uuid, uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION community_member_role(uuid, uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant2$;

DO $own2$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    EXECUTE 'ALTER FUNCTION community_add_member(uuid, uuid, text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION community_set_member_role(uuid, uuid, text) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION community_remove_member(uuid, uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION channel_member_role(uuid, uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION community_member_role(uuid, uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION public_cook(uuid) OWNER TO choply_rls_definer';
    EXECUTE 'ALTER FUNCTION search_cooks(text, integer) OWNER TO choply_rls_definer';
  END IF;
END;
$own2$;

-- ── definer-role table privileges (0048/0049 pattern) ────────────────────────
-- The 0050 definer functions run as choply_rls_definer (BYPASSRLS) so their
-- cross-user reads/writes are not re-checked against the caller's policies.
-- That role holds only the grants 0020 handed out at the time, so the tables
-- created here (and the ones these functions write) need explicit grants.
DO $grant_definer$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      channel_invites, dm_requests, member_removal_requests, user_blocks,
      channel_members, community_members, channels, communities,
      inbox_items, notifications, user_settings, e2e_conversation_keys, profiles
      TO choply_rls_definer;
  END IF;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant_definer$;

-- ── RLS for the 0050 tables (and the policies the routes rely on) ────────────
-- Carried in the migration itself (not only rls/personal.sql) because that
-- file aborts at its first pre-existing policy on a kept database, so nothing
-- appended to it runs there. Every policy drops first, so running both places
-- (fresh DB: migration then rls/personal.sql) is idempotent.
ALTER TABLE channel_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_invites FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS channel_invites_select ON channel_invites;
CREATE POLICY channel_invites_select ON channel_invites FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM channels c
    WHERE c.id = channel_invites.channel_id
      AND (c.owner_id = app_current_user_id()
        OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = c.id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
        OR is_community_manager(c.id))
  )
);
DROP POLICY IF EXISTS channel_invites_insert ON channel_invites;
CREATE POLICY channel_invites_insert ON channel_invites FOR INSERT WITH CHECK (
  created_by = app_current_user_id()
  AND EXISTS (
    SELECT 1 FROM channels c
    WHERE c.id = channel_invites.channel_id
      AND (c.owner_id = app_current_user_id()
        OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = c.id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
        OR is_community_manager(c.id))
  )
);
DROP POLICY IF EXISTS channel_invites_update ON channel_invites;
CREATE POLICY channel_invites_update ON channel_invites FOR UPDATE USING (
  EXISTS (
    SELECT 1 FROM channels c
    WHERE c.id = channel_invites.channel_id
      AND (c.owner_id = app_current_user_id()
        OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = c.id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
        OR is_community_manager(c.id))
  )
);

ALTER TABLE dm_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE dm_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dm_requests_select ON dm_requests;
CREATE POLICY dm_requests_select ON dm_requests FOR SELECT USING (
  sender_id = app_current_user_id() OR recipient_id = app_current_user_id()
);
DROP POLICY IF EXISTS dm_requests_insert ON dm_requests;
CREATE POLICY dm_requests_insert ON dm_requests FOR INSERT WITH CHECK (
  sender_id = app_current_user_id()
);
DROP POLICY IF EXISTS dm_requests_update ON dm_requests;
CREATE POLICY dm_requests_update ON dm_requests FOR UPDATE USING (
  recipient_id = app_current_user_id()
);

ALTER TABLE member_removal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_removal_requests FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS member_removal_requests_select ON member_removal_requests;
CREATE POLICY member_removal_requests_select ON member_removal_requests FOR SELECT USING (
  requested_by = app_current_user_id()
  OR target_id = app_current_user_id()
  OR EXISTS (SELECT 1 FROM channels c WHERE c.id = member_removal_requests.channel_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = member_removal_requests.channel_id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
);
DROP POLICY IF EXISTS member_removal_requests_insert ON member_removal_requests;
CREATE POLICY member_removal_requests_insert ON member_removal_requests FOR INSERT WITH CHECK (
  requested_by = app_current_user_id()
);
DROP POLICY IF EXISTS member_removal_requests_update ON member_removal_requests;
CREATE POLICY member_removal_requests_update ON member_removal_requests FOR UPDATE USING (
  EXISTS (SELECT 1 FROM channels c WHERE c.id = member_removal_requests.channel_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = member_removal_requests.channel_id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
);

DROP POLICY IF EXISTS channels_update_admin ON channels;
CREATE POLICY channels_update_admin ON channels FOR UPDATE USING (
  owner_id = app_current_user_id()
  OR EXISTS (SELECT 1 FROM channel_members m WHERE m.channel_id = channels.id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
  OR is_community_manager(id)
);
DROP POLICY IF EXISTS communities_update_admin ON communities;
CREATE POLICY communities_update_admin ON communities FOR UPDATE USING (
  owner_id = app_current_user_id()
  OR EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = communities.id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator'))
);
DROP POLICY IF EXISTS community_members_update_admin ON community_members;
CREATE POLICY community_members_update_admin ON community_members FOR UPDATE USING (
  EXISTS (SELECT 1 FROM communities c WHERE c.id = community_members.community_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM community_members m2 WHERE m2.community_id = community_members.community_id AND m2.user_id = app_current_user_id() AND m2.role IN ('owner','moderator'))
);
DROP POLICY IF EXISTS community_members_delete_admin ON community_members;
CREATE POLICY community_members_delete_admin ON community_members FOR DELETE USING (
  user_id = app_current_user_id()
  OR EXISTS (SELECT 1 FROM communities c WHERE c.id = community_members.community_id AND c.owner_id = app_current_user_id())
  OR EXISTS (SELECT 1 FROM community_members m2 WHERE m2.community_id = community_members.community_id AND m2.user_id = app_current_user_id() AND m2.role IN ('owner','moderator'))
);
