-- 0038 — ai_chat_messages had a SELECT policy, an UPDATE policy (0034) and
-- NOTHING for INSERT: every chat message the API tried to store was rejected by
-- FORCE RLS with 42501 ("new row violates row-level security policy"), so
-- POST /ai/chats/:id/messages returned 500 before it ever reached the model.
-- That is why "the AI never replies" was not a model problem at first.
--
-- Found by booting the local stack and sending one message; no unit test could
-- see it because the route tests stub the database.
--
-- Ownership is the same subquery the SELECT policy already uses: a message is
-- reachable only through a chat the caller owns. DELETE is added for the same
-- reason — a turn that produced no text is removed instead of being left as an
-- empty bubble in the transcript.

drop policy if exists ai_chat_messages_insert on ai_chat_messages;
create policy ai_chat_messages_insert on ai_chat_messages for insert with check (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);

drop policy if exists ai_chat_messages_delete on ai_chat_messages;
create policy ai_chat_messages_delete on ai_chat_messages for delete using (
  exists (select 1 from ai_chats where ai_chats.id = ai_chat_messages.chat_id and ai_chats.owner_id = app_current_user_id())
);
