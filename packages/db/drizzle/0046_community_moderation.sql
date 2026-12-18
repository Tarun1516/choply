-- 0046 — community moderation: sanctions, audit trail, rules, auto-hide.
--
--   user_sanctions      warn | silence | suspend | ban, scoped to a channel
--                       or community. expires_at NULL = permanent; expired
--                       rows stop applying on their own.
--   moderation_actions  append-only audit: who did what to whom, why, when.
--   community_rules     a community's published rules.
--   posts.hidden_by_flags  auto-hidden after several reports, pending review.
--
-- Sanctions are written by moderators about OTHER users, which the
-- self-scoped RLS policies forbid. They go through apply_sanction(), a
-- definer function that checks the moderator's rank before writing.

ALTER TABLE posts ADD COLUMN IF NOT EXISTS hidden_by_flags boolean NOT NULL DEFAULT false;

-- "Triaged": a moderator took the report, so a second moderator does not
-- duplicate the work. Cleared on resolution.
ALTER TABLE reports ADD COLUMN IF NOT EXISTS triaged_by uuid;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS triaged_at timestamp with time zone;

CREATE TABLE IF NOT EXISTS user_sanctions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL REFERENCES profiles(id),
  channel_id uuid REFERENCES channels(id),
  community_id uuid REFERENCES communities(id),
  kind varchar(10) NOT NULL,
  reason text,
  expires_at timestamp with time zone,
  created_by uuid NOT NULL REFERENCES profiles(id),
  lifted_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT user_sanctions_scope CHECK (channel_id IS NOT NULL OR community_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS user_sanctions_user_idx ON user_sanctions (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  moderator_id uuid NOT NULL REFERENCES profiles(id),
  target_type varchar(10) NOT NULL,
  target_id uuid NOT NULL,
  action varchar(20) NOT NULL,
  reason text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS moderation_actions_target_idx ON moderation_actions (target_type, target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS community_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  community_id uuid NOT NULL REFERENCES communities(id),
  position integer NOT NULL DEFAULT 0,
  body text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS community_rules_community_idx ON community_rules (community_id, position);

ALTER TABLE user_sanctions ENABLE ROW LEVEL SECURITY;
ALTER TABLE moderation_actions ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_rules ENABLE ROW LEVEL SECURITY;

-- Sanctions: the target sees their own; moderators of the scope see all.
DROP POLICY IF EXISTS user_sanctions_select ON user_sanctions;
CREATE POLICY user_sanctions_select ON user_sanctions FOR SELECT
  USING (
    user_id = app_current_user_id()
    OR (channel_id IS NOT NULL AND can_view_channel(channel_id) AND EXISTS (
      SELECT 1 FROM channel_members m WHERE m.channel_id = user_sanctions.channel_id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator')
    ))
    OR (community_id IS NOT NULL AND can_view_community(community_id))
  );

-- Lifting a sanction writes lifted_at; without an UPDATE policy the write is
-- silently denied under RLS and the sanction would never stop applying.
DROP POLICY IF EXISTS user_sanctions_update ON user_sanctions;
CREATE POLICY user_sanctions_update ON user_sanctions FOR UPDATE
  USING (
    (channel_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM channel_members m WHERE m.channel_id = user_sanctions.channel_id AND m.user_id = app_current_user_id() AND m.role IN ('owner','moderator')
    ))
    OR (community_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM communities c WHERE c.id = user_sanctions.community_id AND c.owner_id = app_current_user_id()
    ))
  );

-- DELIBERATE change to a documented decision. reports was deny-all for clients:
-- "the moderation queue belongs to the platform" (rls/service.sql, docs/05 §16).
-- Phase 4 gives channel/community moderators their own scope, so they may read
-- reports about POSTS in channels they moderate. It stays narrow: no global
-- queue, no other target types, and altering a report still only happens
-- through resolve_report(), whose rank checks live inside the definer.
DROP POLICY IF EXISTS reports_select_moderator ON reports;
CREATE POLICY reports_select_moderator ON reports FOR SELECT
  USING (
    target_type = 'post' AND EXISTS (
      SELECT 1 FROM posts p
      JOIN channel_members m ON m.channel_id = p.channel_id
      WHERE p.id = reports.target_id
        AND m.user_id = app_current_user_id()
        AND m.role IN ('owner','moderator')
    )
  );

-- Audit rows: readable by anyone who can see the channel/community they touch
-- is NOT expressible generically, so they are readable by the moderator who
-- wrote them and by platform admins (service path). Users see their outcomes
-- through sanctions and reports, not the raw log.
DROP POLICY IF EXISTS moderation_actions_select ON moderation_actions;
CREATE POLICY moderation_actions_select ON moderation_actions FOR SELECT
  USING (moderator_id = app_current_user_id());
DROP POLICY IF EXISTS moderation_actions_insert ON moderation_actions;
CREATE POLICY moderation_actions_insert ON moderation_actions FOR INSERT
  WITH CHECK (moderator_id = app_current_user_id());

-- Rules: anyone who can view the community reads them; managers write them.
DROP POLICY IF EXISTS community_rules_select ON community_rules;
CREATE POLICY community_rules_select ON community_rules FOR SELECT USING (can_view_community(community_id));
DROP POLICY IF EXISTS community_rules_insert ON community_rules;
CREATE POLICY community_rules_insert ON community_rules FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM communities c WHERE c.id = community_rules.community_id AND c.owner_id = app_current_user_id()));
DROP POLICY IF EXISTS community_rules_update ON community_rules;
CREATE POLICY community_rules_update ON community_rules FOR UPDATE
  USING (EXISTS (SELECT 1 FROM communities c WHERE c.id = community_rules.community_id AND c.owner_id = app_current_user_id()));
DROP POLICY IF EXISTS community_rules_delete ON community_rules;
CREATE POLICY community_rules_delete ON community_rules FOR DELETE
  USING (EXISTS (SELECT 1 FROM communities c WHERE c.id = community_rules.community_id AND c.owner_id = app_current_user_id()));

-- ── apply_sanction: the moderator's cross-user write ─────────────────────
-- Rank checks live here, inside the definer, so no route can skip them:
--   • caller must be owner/moderator of the channel (or owner of the community)
--   • target owner can never be sanctioned
--   • target's role must rank BELOW the caller's
CREATE OR REPLACE FUNCTION apply_sanction(
  target_id uuid,
  ch_id uuid,
  comm_id uuid,
  sanction_kind text,
  sanction_reason text,
  expires timestamp with time zone
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  caller uuid := app_current_user_id();
  caller_rank int := 0;
  target_rank int := 0;
  new_id uuid;
begin
  if caller is null then raise exception 'No caller identity' using errcode = '42501'; end if;
  if sanction_kind not in ('warn','silence','suspend','ban') then
    raise exception 'Invalid sanction kind' using errcode = '22023';
  end if;
  if target_id = caller then raise exception 'You cannot sanction yourself' using errcode = '22023'; end if;

  if ch_id is not null then
    select case role when 'owner' then 3 when 'moderator' then 2 when 'member' then 1 else 0 end
      into caller_rank from channel_members where channel_id = ch_id and user_id = caller;
    select case role when 'owner' then 3 when 'moderator' then 2 when 'member' then 1 else 0 end
      into target_rank from channel_members where channel_id = ch_id and user_id = target_id;
  elsif comm_id is not null then
    select case when c.owner_id = caller then 3 else
             coalesce((select case role when 'owner' then 3 when 'moderator' then 2 when 'member' then 1 else 0 end
                       from community_members where community_id = comm_id and user_id = caller), 0) end
      into caller_rank from communities c where c.id = comm_id;
    select case when c.owner_id = target_id then 3 else
             coalesce((select case role when 'owner' then 3 when 'moderator' then 2 when 'member' then 1 else 0 end
                       from community_members where community_id = comm_id and user_id = target_id), 0) end
      into target_rank from communities c where c.id = comm_id;
  else
    raise exception 'A sanction needs a channel or a community' using errcode = '22023';
  end if;

  if coalesce(caller_rank, 0) < 2 then
    raise exception 'Moderator access required' using errcode = '42501';
  end if;
  if coalesce(target_rank, 0) >= coalesce(caller_rank, 0) then
    raise exception 'Cannot sanction an owner or a peer' using errcode = '42501';
  end if;

  insert into user_sanctions (user_id, channel_id, community_id, kind, reason, expires_at, created_by)
  values (target_id, ch_id, comm_id, sanction_kind, sanction_reason, expires, caller)
  returning id into new_id;

  insert into moderation_actions (moderator_id, target_type, target_id, action, reason)
  values (caller, 'user', target_id, 'sanction:' || sanction_kind, sanction_reason);

  if sanction_kind = 'ban' then
    if ch_id is not null then
      insert into channel_bans (channel_id, user_id, banned_by, reason)
      values (ch_id, target_id, caller, sanction_reason) on conflict do nothing;
      delete from channel_members where channel_id = ch_id and user_id = target_id;
    elsif comm_id is not null then
      -- A community ban removes the member from the community and from every
      -- channel in it (membership is what grants access there).
      delete from channel_members
       where user_id = target_id
         and channel_id in (select id from channels where community_id = comm_id);
      delete from community_members where community_id = comm_id and user_id = target_id;
    end if;
  end if;
  return new_id;
end;
$fn$;

-- triage_report: a moderator TAKES a report, so a second moderator does not
-- duplicate the work. Kept in the definer layer because reports are deny-all
-- for direct writes; it re-checks the caller's rank on the post's channel.
CREATE OR REPLACE FUNCTION triage_report(p_report_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare
  v_target uuid;
  v_channel uuid;
begin
  select target_id into v_target from reports where id = p_report_id;
  if v_target is null then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;
  select channel_id into v_channel from posts where id = v_target;
  if v_channel is null or not exists (
    select 1 from channel_members m
    where m.channel_id = v_channel
      and m.user_id = app_current_user_id()
      and m.role in ('owner','moderator')
  ) then
    raise exception 'Moderator access required' using errcode = '42501';
  end if;
  update reports
     set triaged_by = app_current_user_id(), triaged_at = now()
   where id = p_report_id and state = 'open';
end;
$fn$;

DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION apply_sanction(uuid, uuid, uuid, text, text, timestamp with time zone) TO app_user;
  GRANT EXECUTE ON FUNCTION triage_report(uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;
