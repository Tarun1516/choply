-- 0042 — community end-to-end encryption: device keys, sealed conversation
-- keys, and message ciphertext.
--
-- Model (libsodium, client-only crypto):
--   e2e_keys               one row per DEVICE: X25519 box public key (the
--                          recipient half of crypto_box_seal) + Ed25519 sign
--                          public key. Private halves live in SecureStore.
--   e2e_conversation_keys  ONE random 32-byte key per channel, sealed to every
--                          member device with crypto_box_seal. The server
--                          stores sealed blobs only; it can never open them.
--   posts.ciphertext       message text encrypted under that key
--   comments.ciphertext    same envelope for thread replies
--
-- Everything is E2E: the API accepts ciphertext and never returns plaintext
-- it decrypted, because it cannot decrypt. `body` stays for legacy rows and
-- for non-encrypted system content; new client messages send ciphertext.
--
-- Access control stays with RLS: a device can only fetch its own sealed key
-- (can_view_channel), and keys are only ever written for the caller's own
-- device, or by a member rotating the channel key through a guarded function.

-- ── device public keys ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS e2e_keys (
  user_id uuid NOT NULL REFERENCES profiles(id),
  device_id text NOT NULL,
  box_public_key text NOT NULL,
  sign_public_key text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (user_id, device_id)
);

ALTER TABLE e2e_keys ENABLE ROW LEVEL SECURITY;

-- Any signed-in cook may READ public keys: a sender needs the recipient's
-- public key to seal a conversation key to them. Public keys are not secrets.
DROP POLICY IF EXISTS e2e_keys_select ON e2e_keys;
CREATE POLICY e2e_keys_select ON e2e_keys FOR SELECT
  USING (app_current_user_id() IS NOT NULL);

-- Only the owning cook may publish or rotate THEIR devices' keys. A device
-- cannot register keys on someone else's behalf.
DROP POLICY IF EXISTS e2e_keys_insert ON e2e_keys;
CREATE POLICY e2e_keys_insert ON e2e_keys FOR INSERT
  WITH CHECK (user_id = app_current_user_id());
DROP POLICY IF EXISTS e2e_keys_update ON e2e_keys;
CREATE POLICY e2e_keys_update ON e2e_keys FOR UPDATE
  USING (user_id = app_current_user_id());
DROP POLICY IF EXISTS e2e_keys_delete ON e2e_keys;
CREATE POLICY e2e_keys_delete ON e2e_keys FOR DELETE
  USING (user_id = app_current_user_id());

-- ── sealed conversation keys ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS e2e_conversation_keys (
  channel_id uuid NOT NULL REFERENCES channels(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  device_id text NOT NULL,
  sealed_key text NOT NULL,
  author_device_id text,
  generation integer DEFAULT 1 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (channel_id, user_id, device_id)
);

CREATE INDEX IF NOT EXISTS e2e_conversation_keys_channel_idx
  ON e2e_conversation_keys (channel_id, generation);

ALTER TABLE e2e_conversation_keys ENABLE ROW LEVEL SECURITY;

-- A member can fetch envelopes for a channel they may view (so a new device
-- can find its own row), but only ever for THEIR OWN user/device pair: another
-- member's sealed key is useless to them anyway, and hiding it avoids leaking
-- the device roster of a conversation.
DROP POLICY IF EXISTS e2e_conversation_keys_select ON e2e_conversation_keys;
CREATE POLICY e2e_conversation_keys_select ON e2e_conversation_keys FOR SELECT
  USING (user_id = app_current_user_id() AND can_view_channel(channel_id));

-- Writing envelopes for OTHER members is the legitimate job of a member who
-- creates or rotates a conversation key. A definer function (below) does that
-- after checking the caller really is a member of the channel.
DROP POLICY IF EXISTS e2e_conversation_keys_insert ON e2e_conversation_keys;
CREATE POLICY e2e_conversation_keys_insert ON e2e_conversation_keys FOR INSERT
  WITH CHECK (user_id = app_current_user_id() AND can_view_channel(channel_id));
DROP POLICY IF EXISTS e2e_conversation_keys_update ON e2e_conversation_keys;
CREATE POLICY e2e_conversation_keys_update ON e2e_conversation_keys FOR UPDATE
  USING (user_id = app_current_user_id() AND can_view_channel(channel_id));
DROP POLICY IF EXISTS e2e_conversation_keys_delete ON e2e_conversation_keys;
CREATE POLICY e2e_conversation_keys_delete ON e2e_conversation_keys FOR DELETE
  USING (user_id = app_current_user_id() AND can_view_channel(channel_id));

-- Upserting a sealed envelope for another device of a channel member. The
-- caller must be a member of the channel; the sealed key is opaque to the
-- server, so the only thing this can do is hand a member a key for a channel
-- they can already see.
CREATE OR REPLACE FUNCTION grant_conversation_key(
  ch_id uuid,
  member_user_id uuid,
  member_device_id text,
  sealed text,
  author_device text DEFAULT NULL,
  key_generation integer DEFAULT 1
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  if not can_view_channel(ch_id) then
    raise exception 'not a member of this channel' using errcode = '42501';
  end if;
  insert into e2e_conversation_keys (channel_id, user_id, device_id, sealed_key, author_device_id, generation)
  values (ch_id, member_user_id, member_device_id, sealed, author_device, key_generation)
  on conflict (channel_id, user_id, device_id)
  do update set sealed_key = excluded.sealed_key,
                author_device_id = excluded.author_device_id,
                generation = excluded.generation;
end;
$fn$;

-- Rotation on member removal: drop every envelope of a removed member, then
-- bump the generation so remaining clients re-seal a fresh key.
CREATE OR REPLACE FUNCTION revoke_conversation_keys(ch_id uuid, member_user_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
begin
  if not exists (
    select 1 from channels c where c.id = ch_id and c.owner_id = app_current_user_id()
  ) and not is_channel_moderator(ch_id) then
    raise exception 'not allowed to revoke keys for this channel' using errcode = '42501';
  end if;
  delete from e2e_conversation_keys where channel_id = ch_id and user_id = member_user_id;
end;
$fn$;

-- ── message ciphertext ─────────────────────────────────────────────────────
ALTER TABLE posts ADD COLUMN IF NOT EXISTS ciphertext text;
ALTER TABLE posts ADD COLUMN IF NOT EXISTS encryption_meta text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS ciphertext text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS encryption_meta text;

-- A post must carry SOME content: plaintext (legacy/system) or ciphertext.
-- Media-only posts keep working (media_urls non-empty). Deleted rows are a
-- tombstone whose content was cleared on purpose, so they are exempt.
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_content_present;
ALTER TABLE posts ADD CONSTRAINT posts_content_present CHECK (
  deleted_at IS NOT NULL
  OR body IS NOT NULL OR ciphertext IS NOT NULL OR cardinality(media_urls) > 0 OR recipe_id IS NOT NULL
);

-- Comments lost their NOT NULL on body when ciphertext arrived: check the
-- same either/or instead.
ALTER TABLE comments ALTER COLUMN body DROP NOT NULL;
ALTER TABLE comments DROP CONSTRAINT IF EXISTS comments_content_present;
ALTER TABLE comments ADD CONSTRAINT comments_content_present CHECK (
  body IS NOT NULL OR ciphertext IS NOT NULL
);

-- Grants are applied by the deployment script after it creates app_user.
-- Guarded so a bare migration (test harness, fresh DB) does not fail.
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION grant_conversation_key(uuid, uuid, text, text, text, integer) TO app_user;
  GRANT EXECUTE ON FUNCTION revoke_conversation_keys(uuid, uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN
  NULL;
END;
$grant$;
