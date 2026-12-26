-- 0053 — delete an account completely, and stop handing out "cook_…" handles.
--
--   delete_my_account()     removes the signed-in cook's profile and everything
--                           that belongs to it, in one transaction.
--   account_tombstones      for ten minutes after that, the deleted sign-in
--                           cannot recreate an empty profile (a request still
--                           in flight with an unexpired token would otherwise).
--   profiles.username       the default for a name with no latin letters is
--                           now "user_…".

-- ── default handles ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION profiles_assign_username()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  base text;
BEGIN
  IF NEW.username IS NOT NULL AND NEW.username <> '' THEN
    NEW.username := lower(left(NEW.username, 30));
    RETURN NEW;
  END IF;
  base := left(nullif(lower(regexp_replace(coalesce(NEW.display_name, ''), '[^A-Za-z0-9]+', '', 'g')), ''), 20);
  IF base IS NULL OR base = 'cook' OR base !~ '^[a-z0-9]+$' THEN
    base := 'user';
  END IF;
  NEW.username := base || '_' || substr(replace(NEW.id::text, '-', ''), 1, 8);
  RETURN NEW;
END;
$$;

-- Handles that were generated as "cook_<8 hex of the profile id>" are renamed.
-- One a cook chose themselves does not match and is left alone.
UPDATE profiles SET username = 'user_' || substr(replace(id::text, '-', ''), 1, 8)
WHERE username = 'cook_' || substr(replace(id::text, '-', ''), 1, 8);

-- ── tombstones ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS account_tombstones (
  subject_hash bytea PRIMARY KEY,
  deleted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE account_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE account_tombstones FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_tombstones_select ON account_tombstones;
CREATE POLICY account_tombstones_select ON account_tombstones FOR SELECT USING (true);

CREATE OR REPLACE FUNCTION public.provision_verified_clerk_profile(p_sub text, p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  profile_id uuid;
BEGIN
  IF p_sub IS NULL OR length(btrim(p_sub)) = 0 OR length(p_sub) > 255 THEN
    RAISE EXCEPTION 'Invalid verified subject' USING ERRCODE = '22023';
  END IF;
  SELECT id INTO profile_id FROM public.profiles WHERE clerk_id = p_sub;
  IF profile_id IS NOT NULL THEN
    RETURN profile_id;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.account_tombstones
    WHERE subject_hash = sha256(convert_to(p_sub, 'UTF8')) AND deleted_at > now() - interval '10 minutes'
  ) THEN
    RAISE EXCEPTION 'This account was just deleted' USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.profiles (id, clerk_id, display_name, email)
  VALUES (gen_random_uuid(), p_sub, coalesce(nullif(split_part(p_email, '@', 1), ''), 'User'), p_email)
  ON CONFLICT (clerk_id) DO NOTHING;

  -- Separate statement sees the winning row after a concurrent INSERT commits.
  SELECT id INTO STRICT profile_id FROM public.profiles WHERE clerk_id = p_sub;
  RETURN profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.provision_verified_clerk_profile(text, text) FROM PUBLIC;

-- ── the erase walk ───────────────────────────────────────────────────────────
-- Delete rows of `tbl` (those whose `key_col` is in `ids`) after dealing with
-- everything that references them, following the foreign keys as they are in
-- the live catalogue, so a table added later is covered without touching this.
--   * a row that IS the person's (owner, author, …) or cannot exist without the
--     parent is deleted, recursively;
--   * a nullable mention of it elsewhere ("approved by", "forked from") is
--     cleared and the other row is kept.
-- Returns the storage keys of the files those rows pointed at.
CREATE OR REPLACE FUNCTION choply_erase(tbl regclass, key_col name, ids text[], depth int DEFAULT 0)
RETURNS text[] LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  fk record;
  found text[];
  media text[] := '{}';
  more text[];
  col record;
BEGIN
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN media; END IF;
  IF depth > 12 THEN RAISE EXCEPTION 'account erase: reference chain too deep at %', tbl; END IF;

  FOR fk IN
    SELECT c.conrelid::regclass AS child, a.attname AS child_col, a.attnotnull AS required,
           format_type(a.atttypid, a.atttypmod) AS child_type, p.attname AS parent_col
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute p ON p.attrelid = c.confrelid AND p.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND c.confrelid = tbl AND c.conparentid = 0 AND cardinality(c.conkey) = 1
  LOOP
    -- The referenced values of the rows about to go.
    EXECUTE format('SELECT array_agg(DISTINCT %I::text) FROM %s WHERE %I::text = ANY($1)', fk.parent_col, tbl, key_col)
      INTO found USING ids;
    CONTINUE WHEN found IS NULL;

    IF fk.required OR fk.child_col IN (
      'owner_id', 'user_id', 'author_id', 'sender_id', 'requester_id', 'reporter_id', 'buyer_id',
      'subscriber_id', 'host_user_id', 'cook_user_id', 'recipient_id', 'target_id',
      'mentioned_user_id', 'blocker_id', 'blocked_id', 'creator_id'
    ) OR (fk.child = 'posts'::regclass AND fk.child_col = 'parent_id') THEN
      IF fk.child = tbl THEN
        -- Replies (and replies to them) go with their parent.
        EXECUTE format(
          'WITH RECURSIVE t AS (SELECT %1$I AS k FROM %2$s WHERE %3$I = ANY($1::%4$s[])
             UNION SELECT c.%1$I FROM %2$s c JOIN t ON c.%3$I = t.k)
           SELECT array_agg(k::text) FROM t', fk.parent_col, tbl, fk.child_col, fk.child_type)
          INTO more USING found;
        IF more IS NOT NULL AND NOT more <@ ids THEN
          media := media || choply_erase(tbl, fk.parent_col, more, depth + 1);
        END IF;
      ELSE
        EXECUTE format('SELECT array_agg(%I::text) FROM %s WHERE %I = ANY($1::%s[])', fk.child_col, fk.child, fk.child_col, fk.child_type)
          INTO more USING found;
        media := media || choply_erase(fk.child, fk.child_col, more, depth + 1);
      END IF;
    ELSE
      EXECUTE format('UPDATE %s SET %I = NULL WHERE %I = ANY($1::%s[])', fk.child, fk.child_col, fk.child_col, fk.child_type)
        USING found;
    END IF;
  END LOOP;

  FOR col IN
    SELECT attname FROM pg_attribute
    WHERE attrelid = tbl AND NOT attisdropped AND attname IN ('r2_key', 'media_key')
  LOOP
    EXECUTE format('SELECT array_agg(%I) FROM %s WHERE %I::text = ANY($1) AND %I IS NOT NULL', col.attname, tbl, key_col, col.attname)
      INTO more USING ids;
    media := media || coalesce(more, '{}');
  END LOOP;

  EXECUTE format('DELETE FROM %s WHERE %I::text = ANY($1)', tbl, key_col) USING ids;
  RETURN media;
END;
$$;
REVOKE ALL ON FUNCTION choply_erase(regclass, name, text[], int) FROM PUBLIC;

-- ── delete_my_account ────────────────────────────────────────────────────────
-- Takes no argument on purpose: it can only ever erase the signed-in cook.
-- Things other people still use (a group with members, a community) are handed
-- to the longest-standing moderator or member instead of being destroyed.
CREATE OR REPLACE FUNCTION delete_my_account()
RETURNS text[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := app_current_user_id();
  subject text;
  media text[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE = '28000'; END IF;
  SELECT clerk_id INTO subject FROM profiles WHERE id = me FOR UPDATE;
  IF NOT FOUND THEN RETURN '{}'; END IF;

  IF EXISTS (
    SELECT 1 FROM workspaces w JOIN workspace_members m ON m.workspace_id = w.id AND m.user_id <> me
    WHERE w.owner_id = me AND w.deleted_at IS NULL
  ) OR EXISTS (
    SELECT 1 FROM organizations o JOIN organization_members m ON m.org_id = o.id AND m.user_id <> me
    WHERE o.owner_id = me
  ) THEN
    RAISE EXCEPTION 'owned workspace still has members' USING ERRCODE = 'P0001';
  END IF;

  -- Channels, groups and 1:1 chats with someone else still in them.
  WITH heir AS (
    SELECT DISTINCT ON (c.id) c.id, m.user_id
    FROM channels c
    JOIN channel_members m ON m.channel_id = c.id AND m.user_id <> me AND m.role <> 'pending'
    WHERE c.owner_id = me
    ORDER BY c.id, (m.role IN ('owner', 'moderator', 'admin')) DESC, m.created_at
  ), moved AS (
    UPDATE channels c SET owner_id = heir.user_id, direct_key = CASE WHEN c.kind = 'dm' THEN NULL ELSE c.direct_key END
    FROM heir WHERE c.id = heir.id
    RETURNING c.id, c.owner_id
  )
  UPDATE channel_members m SET role = 'owner' FROM moved WHERE m.channel_id = moved.id AND m.user_id = moved.owner_id;

  WITH heir AS (
    SELECT DISTINCT ON (c.id) c.id, m.user_id
    FROM communities c
    JOIN community_members m ON m.community_id = c.id AND m.user_id <> me AND m.role <> 'pending'
    WHERE c.owner_id = me
    ORDER BY c.id, (m.role IN ('owner', 'moderator', 'admin')) DESC, m.created_at
  ), moved AS (
    UPDATE communities c SET owner_id = heir.user_id FROM heir WHERE c.id = heir.id
    RETURNING c.id, c.owner_id
  )
  UPDATE community_members m SET role = 'owner' FROM moved WHERE m.community_id = moved.id AND m.user_id = moved.owner_id;

  UPDATE channels SET member_count = greatest(member_count - 1, 0)
  WHERE id IN (SELECT channel_id FROM channel_members WHERE user_id = me AND role <> 'pending');

  -- Columns that name a person without a foreign key.
  DELETE FROM collection_recipes WHERE collection_id IN (SELECT id FROM collections WHERE owner_id = me);
  DELETE FROM collections WHERE owner_id = me;
  DELETE FROM usage_counters WHERE user_id = me;
  DELETE FROM share_links sl WHERE sl.created_by = me
    AND NOT EXISTS (SELECT 1 FROM cook_together_sessions s WHERE s.share_link_id = sl.id AND s.host_user_id <> me);
  DELETE FROM budget_entries WHERE owner_id = me;
  DELETE FROM budget_settings WHERE user_id = me;
  DELETE FROM channel_bans WHERE user_id = me;
  DELETE FROM follows WHERE follower_id = me OR followee_id = me;
  DELETE FROM cook_together_participants WHERE user_id = me;
  DELETE FROM provider_consents WHERE owner_id = me;
  DELETE FROM provider_syncs WHERE owner_id = me;
  DELETE FROM ingredient_names WHERE owner_id = me;
  DELETE FROM subscription_orders WHERE subscriber_id = me;

  media := choply_erase('profiles'::regclass, 'id', ARRAY[me::text]);

  DELETE FROM account_tombstones WHERE deleted_at < now() - interval '1 day';
  IF subject IS NOT NULL THEN
    INSERT INTO account_tombstones (subject_hash) VALUES (sha256(convert_to(subject, 'UTF8')))
    ON CONFLICT (subject_hash) DO UPDATE SET deleted_at = now();
  END IF;

  -- A file another row still points at (a saved copy of a recipe) stays.
  RETURN ARRAY(
    SELECT DISTINCT k FROM unnest(media) AS k
    WHERE NOT EXISTS (SELECT 1 FROM recipe_media r WHERE r.r2_key = k)
      AND NOT EXISTS (SELECT 1 FROM message_attachments a WHERE a.r2_key = k)
      AND NOT EXISTS (SELECT 1 FROM voice_notes v WHERE v.r2_key = k)
      AND NOT EXISTS (SELECT 1 FROM heirloom_recordings h WHERE h.media_key = k)
  );
END;
$$;
REVOKE ALL ON FUNCTION delete_my_account() FROM PUBLIC;

DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT EXECUTE ON FUNCTION delete_my_account() TO app_user;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO choply_rls_definer;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, UPDATE, DELETE ON TABLES TO choply_rls_definer;
    ALTER FUNCTION choply_erase(regclass, name, text[], int) OWNER TO choply_rls_definer;
    ALTER FUNCTION delete_my_account() OWNER TO choply_rls_definer;
  END IF;
END;
$grant$;
