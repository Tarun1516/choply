-- resolve_report: require a real moderator identity inside the definer.
--
-- 0034 granted EXECUTE to app_user (the role that serves every end-user
-- request) and never checked the caller: the only gate was the shared
-- X-Moderation-Key header compared in the API. One leaked header value let any
-- user remove or reinstate arbitrary community content. The function now
-- refuses unless the bound caller (app.user_id, set per request by the API) is
-- a platform admin or a moderator/owner of at least one channel.
--
-- p_resolver is kept for signature compatibility but is not trusted: identity
-- comes from app_current_user_id(), never from an argument.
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
  v_caller uuid := app_current_user_id();
  v_report record;
  v_post record;
  v_new_state text;
begin
  if v_caller is null then
    raise exception 'No caller identity' using errcode = '42501';
  end if;
  if p_action not in ('dismiss', 'remove_content', 'reinstate') then
    raise exception 'Invalid report action' using errcode = '22023';
  end if;

  if not exists (
    select 1 from channel_members cm
    where cm.user_id = v_caller and cm.role in ('owner', 'moderator')
  ) then
    raise exception 'Caller is not a moderator' using errcode = '42501';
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
