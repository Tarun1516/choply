-- 0034 — RLS UPDATE-policy gaps found by live E2E (share-link revoke returned
-- 204 while the row stayed un-revoked: under FORCE RLS an UPDATE with no
-- matching policy silently updates zero rows).
--
-- Pattern: these tables had select/insert/delete policies but no UPDATE
-- policy, so every user-scoped `.update()` silently no-opped:
--   imports (retry), ai_chat_messages (SSE final-turn persistence),
--   agent_runs (confirm-before-act), recipe_ingredients/steps/versions
--   (PATCH /recipes/:id rewrite), share_links (revoke → 410),
--   cook_together_sessions (host state), channel_members (role changes).
-- Each policy mirrors that table's existing ownership model exactly.
-- `reports` stays deny-all (definer-only): moderation resolution moves to the
-- new `resolve_report` SECURITY DEFINER below.

-- imports: owner retries/requeues their own imports (svc pipeline bypasses RLS)
drop policy if exists imports_update on imports;
create policy imports_update on imports for update using (owner_id = app_current_user_id());

-- ai_chat_messages: owner path persists the streamed assistant turn
drop policy if exists ai_chat_messages_update on ai_chat_messages;
create policy ai_chat_messages_update on ai_chat_messages for update using (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);

-- agent_runs: owner confirms/cancels their own runs (worker lifecycle writes are svc)
drop policy if exists agent_runs_update on agent_runs;
create policy agent_runs_update on agent_runs for update using (owner_id = app_current_user_id());

-- recipe children: mirror the parent-guarded select policies
drop policy if exists recipe_children_update on recipe_ingredients;
create policy recipe_children_update on recipe_ingredients for update using (
  exists (select 1 from recipes where recipes.id = recipe_ingredients.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
drop policy if exists recipe_children_update_steps on recipe_steps;
create policy recipe_children_update_steps on recipe_steps for update using (
  exists (select 1 from recipes where recipes.id = recipe_steps.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);
drop policy if exists recipe_children_update_versions on recipe_versions;
create policy recipe_children_update_versions on recipe_versions for update using (
  exists (select 1 from recipes where recipes.id = recipe_versions.recipe_id and
    (recipes.owner_id = app_current_user_id() or recipes.workspace_id in (select wm.workspace_id from workspace_members wm where wm.user_id = app_current_user_id())))
);

-- share_links: creator revokes/expiry-manages their own links (FR-6.4)
drop policy if exists share_links_update on share_links;
create policy share_links_update on share_links for update using (created_by = app_current_user_id());

-- cook_together_sessions: host drives lobby/active/ended state (FR-6.2)
drop policy if exists cook_together_sessions_update on cook_together_sessions;
create policy cook_together_sessions_update on cook_together_sessions for update using (host_user_id = app_current_user_id());

-- channel_members: a member manages their own membership row; channel
-- owners/moderators manage roles.
drop policy if exists channel_members_update on channel_members;
create policy channel_members_update on channel_members for update using (
  user_id = app_current_user_id()
  or exists (
    select 1 from channel_members cm2
    where cm2.channel_id = channel_members.channel_id
      and cm2.user_id = app_current_user_id()
      and cm2.role in ('owner', 'moderator')
  )
);

-- Moderation resolution (FR-12.4): reports are deny-all by design, so the
-- moderator path goes through a definer. One call resolves state and applies
-- the content actions atomically; `p_action` guards which writes run.
create or replace function public.resolve_report(
  p_report_id uuid,
  p_action text,            -- 'dismiss' | 'remove_content' | 'reinstate'
  p_resolver uuid
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report record;
  v_post record;
  v_new_state text;
begin
  if p_action not in ('dismiss', 'remove_content', 'reinstate') then
    raise exception 'Invalid report action' using errcode = '22023';
  end if;

  select * into v_report from reports where id = p_report_id;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;

  if p_action = 'reinstate' then
    if v_report.state = 'open' then
      raise exception 'Open reports are resolved, not reinstated' using errcode = '23000';
    end if;
    if v_report.target_type = 'post' then
      update posts set deleted_at = null where id = v_report.target_id;
      update recipes set flagged_content = false where community_post_id = v_report.target_id;
    end if;
    v_new_state := 'dismissed';
  else
    if v_report.state <> 'open' then
      raise exception 'Report already resolved' using errcode = '23000';
    end if;
    if p_action = 'remove_content' and v_report.target_type = 'post' then
      update posts set deleted_at = now() where id = v_report.target_id;
      select recipe_id into v_post from posts where id = v_report.target_id;
      if v_post.recipe_id is not null and v_report.reason in ('unsafe', 'dangerous', 'nsfw') then
        update recipes set flagged_content = true where community_post_id = v_report.target_id;
      end if;
    end if;
    v_new_state := case when p_action = 'remove_content' then 'actioned' else 'dismissed' end;
  end if;

  update reports set state = v_new_state where id = p_report_id;
  return v_new_state;
end;
$$;

revoke all on function public.resolve_report(uuid, text, uuid) from public;
grant execute on function public.resolve_report(uuid, text, uuid) to app_user;
