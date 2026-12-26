-- 0039 — community workspaces: communities + groups + direct messages.
--
-- Adds the Discord/Slack-shaped layer on top of the existing channel feed:
--   communities        — a named space that groups channels
--   community_members  — membership + role for a community
--   channels.kind      — 'channel' | 'group' | 'dm'
--   channels.community_id — optional parent community
--   channels.direct_key   — sorted "profileA:profileB" pair for a DM, so the
--                           pair resolves to one channel no matter who opens it
--
-- Also fixes a real write-path bug found while wiring inline channel creation:
-- `channels_insert` creates the creator's `channel_members` row with role
-- 'owner', but `channel_members_insert_v2` only permits ('member','pending')
-- or an existing moderator. The creator is not a member yet, so every channel
-- create failed with 42501 under FORCE RLS — the route-contract tests use DB
-- doubles and could not see it.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS kind varchar(12) NOT NULL DEFAULT 'channel';
ALTER TABLE channels ADD COLUMN IF NOT EXISTS community_id uuid;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS direct_key text;
CREATE UNIQUE INDEX IF NOT EXISTS channels_direct_key_uq ON channels (direct_key) WHERE direct_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS communities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  owner_id uuid NOT NULL REFERENCES profiles(id),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  description text,
  icon_url text,
  visibility varchar(10) NOT NULL DEFAULT 'public',
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS community_members (
  community_id uuid NOT NULL REFERENCES communities(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  role varchar(10) NOT NULL DEFAULT 'member',
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (community_id, user_id)
);

ALTER TABLE communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_members ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION can_view_community(comm_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select exists (
  select 1 from communities c
  where c.id = comm_id
    and (c.visibility = 'public' or c.owner_id = app_current_user_id())
) or exists (
  select 1 from community_members m
  where m.community_id = comm_id and m.user_id = app_current_user_id()
) $$;

DROP POLICY IF EXISTS communities_select ON communities;
CREATE POLICY communities_select ON communities FOR SELECT
  USING (visibility = 'public' OR owner_id = app_current_user_id() OR can_view_community(id));
DROP POLICY IF EXISTS communities_insert ON communities;
CREATE POLICY communities_insert ON communities FOR INSERT
  WITH CHECK (owner_id = app_current_user_id());
DROP POLICY IF EXISTS communities_update ON communities;
CREATE POLICY communities_update ON communities FOR UPDATE
  USING (owner_id = app_current_user_id());
DROP POLICY IF EXISTS communities_delete ON communities;
CREATE POLICY communities_delete ON communities FOR DELETE
  USING (owner_id = app_current_user_id());

DROP POLICY IF EXISTS community_members_select ON community_members;
CREATE POLICY community_members_select ON community_members FOR SELECT
  USING (user_id = app_current_user_id() OR can_view_community(community_id));
DROP POLICY IF EXISTS community_members_insert ON community_members;
CREATE POLICY community_members_insert ON community_members FOR INSERT
  WITH CHECK (user_id = app_current_user_id());
DROP POLICY IF EXISTS community_members_delete ON community_members;
CREATE POLICY community_members_delete ON community_members FOR DELETE
  USING (user_id = app_current_user_id());

-- ── Public cook directory ────────────────────────────────────────────────────
-- profiles is owner-only under RLS, but community surfaces need to show a
-- display name + avatar for other cooks (post authors, DM titles, user
-- search). Exposing the whole row would leak email/phone/vault metadata, so a
-- SECURITY DEFINER function returns only the public identity columns.
-- DROP first: 0050 redefines these functions with an extra `username` column,
-- and Postgres refuses CREATE OR REPLACE when the OUT-parameter row type
-- changes ("cannot change return type of existing function"). Without the
-- drop, a re-run of this migration (the persistent local stack re-applies
-- every file on boot) aborted the whole file — and 0050 already owns the
-- current shape, so this definition is a no-op once 0050 has run.
DROP FUNCTION IF EXISTS public_cook(uuid);
CREATE OR REPLACE FUNCTION public_cook(cook_id uuid)
RETURNS TABLE (id uuid, display_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select p.id, p.display_name, p.avatar_url from profiles p where p.id = cook_id $$;

DROP FUNCTION IF EXISTS search_cooks(text, integer);
CREATE OR REPLACE FUNCTION search_cooks(q text, max_rows integer DEFAULT 20)
RETURNS TABLE (id uuid, display_name text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select p.id, p.display_name, p.avatar_url
   from profiles p
   where p.id <> app_current_user_id()
     and p.display_name ilike '%' || q || '%'
   order by p.display_name
   limit greatest(1, least(max_rows, 50)) $$;

-- Adding the OTHER participant to a DM/group is a legitimate write the creator
-- makes on someone else's behalf, but channel_members INSERT only permits
-- user_id = app_current_user_id(). A DM therefore failed the moment it tried
-- to add the recipient (found by the E2E). This definer function checks the
-- caller actually owns the channel and adds the member; nothing else.
CREATE OR REPLACE FUNCTION add_channel_member(ch_id uuid, member_id uuid, member_role text DEFAULT 'member')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  if not exists (
    select 1 from channels c
    where c.id = ch_id
      and c.owner_id = app_current_user_id()
      and c.kind in ('dm', 'group')
  ) then
    raise exception 'not allowed to add members to this channel' using errcode = '42501';
  end if;
  insert into channel_members (channel_id, user_id, role)
  values (ch_id, member_id, member_role)
  on conflict do nothing;
end;
$fn$;

-- `is_channel_moderator` lives in rls/personal.sql, which runs after
-- migrations — define it here if this database has not got it yet.
CREATE OR REPLACE FUNCTION is_channel_moderator(ch_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select exists (
  select 1 from channel_members m
  where m.channel_id = ch_id
    and m.user_id = app_current_user_id()
    and m.role in ('owner','moderator')
) $$;

-- Fix: the creator must be able to write their own owner membership row.
DROP POLICY IF EXISTS channel_members_insert_v2 ON channel_members;
CREATE POLICY channel_members_insert_v2 ON channel_members FOR INSERT WITH CHECK (
  (user_id = app_current_user_id() AND role IN ('owner','member','pending'))
  OR is_channel_moderator(channel_id)
);

-- Grants are applied by the deployment script after it creates app_user.
-- Guarded so a bare migration (test harness, fresh DB) does not fail.
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION public_cook(uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION search_cooks(text, integer) TO app_user;
  GRANT EXECUTE ON FUNCTION add_channel_member(uuid, uuid, text) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;
