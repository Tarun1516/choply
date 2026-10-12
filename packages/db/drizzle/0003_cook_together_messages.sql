-- Cook-together participant chat (FR-6.2, Phase 8).
-- Lightweight per-session text chat. Participants are authorized via the
-- cook_together_participants table; messages are NOT encrypted (group
-- activity with explicit invite, like a chat room).

create table if not exists cook_together_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references cook_together_sessions(id),
  sender_id uuid references profiles(id),
  sender_name text not null,
  body text not null,
  kind varchar(10) not null default 'text',
  created_at timestamptz not null default now()
);

create index if not exists cook_together_messages_session_idx
  on cook_together_messages (session_id, created_at desc);

-- RLS is in rls/workspaces.sql.
