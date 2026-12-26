-- 0051 — channel messaging permission ("anyone can message") + key coverage.
--
--   channels.members_can_post   DEFAULT true. When false, only the owner and
--                                admins (moderators) may post; plain members
--                                are read-only. This is the per-channel switch
--                                a creator uses: a "daily updates" channel with
--                                messaging off, a "discuss with everyone"
--                                channel with messaging on. It is the positive
--                                form of the existing read_only_members setting
--                                and wins over it when explicitly set.
--
--   channel_key_coverage(id)    How many devices have received a sealed
--                                conversation key for a channel vs. how many
--                                member devices exist. Used by the channel
--                                screen to decide whether to auto-share (the
--                                device holding the key) or to explain the
--                                state. SECURITY DEFINER so every viewer sees
--                                counts, not the key rows themselves.

ALTER TABLE channels ADD COLUMN IF NOT EXISTS members_can_post boolean NOT NULL DEFAULT true;

-- The positive setting is the source of truth going forward, but rows written
-- before this migration only carry read_only_members. Mirror the old flag into
-- the new one once, idempotently (a channel marked read-only stays read-only).
UPDATE channels SET members_can_post = false WHERE read_only_members = true AND members_can_post = true;

CREATE OR REPLACE FUNCTION channel_key_coverage(ch_id uuid)
RETURNS TABLE (member_devices integer, sealed_devices integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ select
     (select count(*)::int
        from channel_members m
        join e2e_keys k on k.user_id = m.user_id
       where m.channel_id = ch_id and m.role <> 'pending') as member_devices,
     (select count(*)::int
        from e2e_conversation_keys ck
       where ck.channel_id = ch_id) as sealed_devices $$;

-- Same grant pattern as every other definer helper: only the trusted API role.
DO $grant$
BEGIN
  BEGIN
    GRANT EXECUTE ON FUNCTION channel_key_coverage(uuid) TO app_user;
  EXCEPTION WHEN undefined_object THEN NULL; END;
  BEGIN
    ALTER FUNCTION channel_key_coverage(uuid) OWNER TO choply_rls_definer;
  EXCEPTION WHEN undefined_object THEN NULL; END;
END;
$grant$;
