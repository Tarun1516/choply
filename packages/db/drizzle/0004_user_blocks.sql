-- B12.1 — dedicated user_blocks table replaces the previous "block writes to
-- follows" hack. Idempotent: re-runnable on databases that already have the
-- table from a prior partial deploy.

create table if not exists user_blocks (
  blocker_id uuid not null references profiles(id),
  blocked_id uuid not null references profiles(id),
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create index if not exists user_blocks_blocked_idx
  on user_blocks (blocked_id);

-- Back-compat migration: copy any pre-existing hack-rows out of `follows`
-- into `user_blocks`. We use DISTINCT ON so duplicate rows are collapsed.
-- Old rows in `follows` stay intact (no destructive migration) so anything
-- still reading the legacy hack keeps working until the code that reads
-- them is fully removed in a future change. Guarded: on fresh databases
-- where sql/hardening.sql (which creates `follows`) has not been applied
-- yet, the backfill is a no-op instead of failing the whole migration.
DO $$
BEGIN
  IF to_regclass('public.follows') IS NOT NULL THEN
    INSERT INTO user_blocks (blocker_id, blocked_id, created_at)
    SELECT DISTINCT ON (follower_id, followee_id) followee_id, follower_id, created_at
    FROM follows
    WHERE NOT EXISTS (
      SELECT 1 FROM user_blocks ub
      WHERE ub.blocker_id = follows.followee_id
        AND ub.blocked_id = follows.follower_id
    );
  END IF;
END
$$;


-- Neon has no legacy `auth` schema. Define the per-request identity helper
-- here because this migration creates policies before 0007 does. It is
-- idempotent and returns NULL (deny) when app.user_id is unset.
create or replace function app_current_user_id()
returns uuid language plpgsql stable set search_path = public as $$
begin
  return nullif(current_setting('app.user_id', true), '')::uuid;
exception when others then
  return null;
end;
$$;

alter table user_blocks enable row level security;

-- Self-only: blocker can SELECT/INSERT/DELETE their own blocks. The blocked
-- user has no read access (blocker-list is private).
drop policy if exists user_blocks_self_select on user_blocks;
create policy user_blocks_self_select on user_blocks for select using (blocker_id = app_current_user_id());

drop policy if exists user_blocks_self_insert on user_blocks;
create policy user_blocks_self_insert on user_blocks for insert with check (blocker_id = app_current_user_id());

drop policy if exists user_blocks_self_delete on user_blocks;
create policy user_blocks_self_delete on user_blocks for delete using (blocker_id = app_current_user_id());