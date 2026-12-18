-- 0044 — community media + awareness: encrypted attachments, read state.
--
--   message_attachments  a file posted with a message. R2 holds CIPHERTEXT:
--                        the device encrypts the bytes under a per-file key
--                        and seals that key under the conversation key
--                        (file_key_sealed). Mime type and filename are
--                        encrypted too; byte size is unavoidable metadata.
--   channel_read_state   lastReadAt per (channel, user). The unread badge is
--                        a COUNT of newer posts, so no content is involved.
--
-- Typing indicators are deliberately NOT a table: they are ephemeral presence
-- (KV with a short TTL), and storing them would only add metadata to leak.

CREATE TABLE IF NOT EXISTS message_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  post_id uuid NOT NULL REFERENCES posts(id),
  r2_key text NOT NULL,
  mime_ciphertext text NOT NULL,
  name_ciphertext text NOT NULL,
  file_key_sealed text NOT NULL,
  byte_size integer NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS message_attachments_post_idx ON message_attachments (post_id);

ALTER TABLE message_attachments ENABLE ROW LEVEL SECURITY;

-- An attachment is part of its message: readable exactly when the post is,
-- insertable only by the post's author, never updatable, deletable by the
-- author.
DROP POLICY IF EXISTS message_attachments_select ON message_attachments;
CREATE POLICY message_attachments_select ON message_attachments FOR SELECT
  USING (EXISTS (SELECT 1 FROM posts p WHERE p.id = message_attachments.post_id AND can_view_channel(p.channel_id)));

DROP POLICY IF EXISTS message_attachments_insert ON message_attachments;
CREATE POLICY message_attachments_insert ON message_attachments FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM posts p
    WHERE p.id = message_attachments.post_id
      AND p.author_id = app_current_user_id()
      AND can_view_channel(p.channel_id)
  ));

DROP POLICY IF EXISTS message_attachments_delete ON message_attachments;
CREATE POLICY message_attachments_delete ON message_attachments FOR DELETE
  USING (EXISTS (SELECT 1 FROM posts p WHERE p.id = message_attachments.post_id AND p.author_id = app_current_user_id()));

CREATE TABLE IF NOT EXISTS channel_read_state (
  channel_id uuid NOT NULL REFERENCES channels(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  last_read_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (channel_id, user_id)
);

ALTER TABLE channel_read_state ENABLE ROW LEVEL SECURITY;

-- Read state is per-person: only you can see or write yours.
DROP POLICY IF EXISTS channel_read_state_select ON channel_read_state;
CREATE POLICY channel_read_state_select ON channel_read_state FOR SELECT
  USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS channel_read_state_insert ON channel_read_state;
CREATE POLICY channel_read_state_insert ON channel_read_state FOR INSERT
  WITH CHECK (user_id = app_current_user_id() AND can_view_channel(channel_id));
DROP POLICY IF EXISTS channel_read_state_update ON channel_read_state;
CREATE POLICY channel_read_state_update ON channel_read_state FOR UPDATE
  USING (user_id = app_current_user_id()) WITH CHECK (user_id = app_current_user_id());
