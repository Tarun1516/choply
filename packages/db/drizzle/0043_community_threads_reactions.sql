-- 0043 — Slack messaging core: threads, edits and reactions.
--
--   posts.parent_id    a reply is a post with a parent; feeds show parents
--   posts.edited_at    the "edited" marker
--   posts.edit_count   bound into the message AAD so an old ciphertext
--                      cannot be replayed as the latest version
--   message_reactions  one row per (post, user, emoji), stored as
--                      emoji_tag (HMAC under the conversation key, so the
--                      server can group identical emoji without reading
--                      them) + emoji_ciphertext (members render the chip)
--
-- Reactions are E2E too: nothing here is plaintext.

ALTER TABLE posts ADD COLUMN IF NOT EXISTS parent_id uuid;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS edited_at timestamp with time zone;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0;
-- The id the SENDER generated before the row existed. It is bound into the
-- message AAD (channel|sender|clientId), so the author's own device can
-- decrypt what it sent: the server-assigned id is not known at encrypt time.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS client_id text;
CREATE INDEX IF NOT EXISTS posts_client_id_idx ON posts (author_id, client_id) WHERE client_id IS NOT NULL;

-- Self-referencing FK, guarded: a bare re-run must not fail.
DO $fk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'posts_parent_id_fk'
  ) THEN
    ALTER TABLE posts ADD CONSTRAINT posts_parent_id_fk
      FOREIGN KEY (parent_id) REFERENCES posts(id);
  END IF;
END;
$fk$;

CREATE INDEX IF NOT EXISTS posts_parent_idx ON posts (parent_id, created_at) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS message_reactions (
  post_id uuid NOT NULL REFERENCES posts(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  emoji_tag text NOT NULL,
  emoji_ciphertext text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (post_id, user_id, emoji_tag)
);

CREATE INDEX IF NOT EXISTS message_reactions_post_idx ON message_reactions (post_id);

ALTER TABLE message_reactions ENABLE ROW LEVEL SECURITY;

-- A reaction is readable exactly when its post is (same rule as posts_select).
DROP POLICY IF EXISTS message_reactions_select ON message_reactions;
CREATE POLICY message_reactions_select ON message_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM posts p WHERE p.id = message_reactions.post_id AND can_view_channel(p.channel_id)
  ));

-- You may only react as yourself, on a post you can see.
DROP POLICY IF EXISTS message_reactions_insert ON message_reactions;
CREATE POLICY message_reactions_insert ON message_reactions FOR INSERT
  WITH CHECK (
    user_id = app_current_user_id()
    AND EXISTS (
      SELECT 1 FROM posts p WHERE p.id = message_reactions.post_id AND can_view_channel(p.channel_id)
    )
  );

DROP POLICY IF EXISTS message_reactions_delete ON message_reactions;
CREATE POLICY message_reactions_delete ON message_reactions FOR DELETE
  USING (user_id = app_current_user_id());
