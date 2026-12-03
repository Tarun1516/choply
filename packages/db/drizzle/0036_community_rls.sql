
-- 0036 — community RLS hardening: pending joins are not membership, bans are
-- enforced by can_view_channel, and channel_members finally has a DELETE
-- policy (leave/ban/decline previously removed 0 rows under FORCE RLS).
create or replace function is_channel_moderator(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select exists (
  select 1 from channel_members m
  where m.channel_id = ch_id
    and m.user_id = app_current_user_id()
    and m.role in ('owner','moderator')
) $$;

create or replace function can_view_channel(ch_id uuid)
returns boolean language sql stable security definer set search_path = public as
$$ select (
  exists (
    select 1 from channels c
    where c.id = ch_id
      and c.deleted_at is null
      and (c.visibility = 'public' or c.owner_id = app_current_user_id())
  )
  or exists (
    select 1 from channel_members m
    where m.channel_id = ch_id
      and m.user_id = app_current_user_id()
      and m.role <> 'pending'
  )
)
and not exists (
  select 1 from channel_bans b
  where b.channel_id = ch_id and b.user_id = app_current_user_id()
) $$;

drop policy if exists channel_members_delete_v2 on channel_members;
create policy channel_members_delete_v2 on channel_members for delete using (
  user_id = app_current_user_id() or is_channel_moderator(channel_id)
);

drop policy if exists channel_members_insert_v2 on channel_members;
create policy channel_members_insert_v2 on channel_members for insert with check (
  (user_id = app_current_user_id() and role in ('member','pending'))
  or is_channel_moderator(channel_id)
);
