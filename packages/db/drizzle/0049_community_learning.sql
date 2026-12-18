-- 0049 — learning layer (Phase 6): courses, lessons, progress, events.
--
--   courses            a creator's course inside a channel
--   lessons            ordered lessons; the body is E2E (ciphertext only)
--   lesson_progress    per cook completion
--   community_events   scheduled sessions with a LiveKit room
--
-- Reads follow the channel (can_view_channel, which already carries the paid
-- gate). The progress mark and the event room assignment go through SECURITY
-- DEFINER functions owned by the BYPASSRLS definer role, the same pattern as
-- the billing functions in 0048.

CREATE TABLE IF NOT EXISTS courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  creator_id uuid NOT NULL REFERENCES creator_profiles(id),
  title text NOT NULL,
  description text,
  cover_url text,
  published boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS courses_channel_idx ON courses (channel_id);

CREATE TABLE IF NOT EXISTS lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  course_id uuid NOT NULL REFERENCES courses(id),
  title text NOT NULL,
  body_ciphertext text,
  encryption_meta text,
  order_index integer NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false,
  estimated_minutes integer,
  -- The author is part of the E2E AAD for a lesson body, so the reader can
  -- rebuild the same binding. No FK: the definer/authorship path does not need
  -- one, and a lesson outlives nothing if its author leaves (kept as history).
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS lessons_course_idx ON lessons (course_id, order_index);

CREATE TABLE IF NOT EXISTS lesson_progress (
  lesson_id uuid NOT NULL REFERENCES lessons(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  completed_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (lesson_id, user_id)
);

CREATE TABLE IF NOT EXISTS community_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  channel_id uuid NOT NULL REFERENCES channels(id),
  title text NOT NULL,
  description text,
  starts_at timestamp with time zone NOT NULL,
  ends_at timestamp with time zone,
  livekit_room text,
  created_by uuid NOT NULL REFERENCES profiles(id),
  created_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS community_events_channel_idx ON community_events (channel_id, starts_at);

ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE courses FORCE ROW LEVEL SECURITY;
ALTER TABLE lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE lessons FORCE ROW LEVEL SECURITY;
ALTER TABLE lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE lesson_progress FORCE ROW LEVEL SECURITY;
ALTER TABLE community_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE community_events FORCE ROW LEVEL SECURITY;

-- Courses: visible with their channel (a draft is visible only to the channel
-- staff, so an unpublished course is not leaked by its row). The owner writes.
DROP POLICY IF EXISTS courses_select ON courses;
CREATE POLICY courses_select ON courses FOR SELECT
  USING (
    can_view_channel(channel_id)
    AND (
      published
      OR is_channel_moderator(channel_id)
    )
  );
DROP POLICY IF EXISTS courses_insert ON courses;
CREATE POLICY courses_insert ON courses FOR INSERT
  WITH CHECK (
    EXISTS (SELECT 1 FROM channels c WHERE c.id = courses.channel_id AND c.owner_id = app_current_user_id())
  );
DROP POLICY IF EXISTS courses_update ON courses;
CREATE POLICY courses_update ON courses FOR UPDATE
  USING (EXISTS (SELECT 1 FROM channels c WHERE c.id = courses.channel_id AND c.owner_id = app_current_user_id()));

-- Lessons: readable when their course is (same published rule); written by
-- the channel owner through the course.
DROP POLICY IF EXISTS lessons_select ON lessons;
CREATE POLICY lessons_select ON lessons FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM courses co
    WHERE co.id = lessons.course_id
      AND can_view_channel(co.channel_id)
      AND (lessons.published OR is_channel_moderator(co.channel_id))
  ));
DROP POLICY IF EXISTS lessons_insert ON lessons;
CREATE POLICY lessons_insert ON lessons FOR INSERT
  WITH CHECK (EXISTS (
    SELECT 1 FROM courses co JOIN channels c ON c.id = co.channel_id
    WHERE co.id = lessons.course_id AND c.owner_id = app_current_user_id()
  ));
DROP POLICY IF EXISTS lessons_update ON lessons;
CREATE POLICY lessons_update ON lessons FOR UPDATE
  USING (EXISTS (
    SELECT 1 FROM courses co JOIN channels c ON c.id = co.channel_id
    WHERE co.id = lessons.course_id AND c.owner_id = app_current_user_id()
  ));

-- Progress: a cook sees their own; the channel owner sees their students'.
DROP POLICY IF EXISTS lesson_progress_select ON lesson_progress;
CREATE POLICY lesson_progress_select ON lesson_progress FOR SELECT
  USING (
    user_id = app_current_user_id()
    OR EXISTS (
      SELECT 1 FROM lessons l JOIN courses co ON co.id = l.course_id JOIN channels c ON c.id = co.channel_id
      WHERE l.id = lesson_progress.lesson_id AND c.owner_id = app_current_user_id()
    )
  );

-- Events: visible with the channel; created by its owner/moderators.
DROP POLICY IF EXISTS community_events_select ON community_events;
CREATE POLICY community_events_select ON community_events FOR SELECT
  USING (can_view_channel(channel_id));
DROP POLICY IF EXISTS community_events_insert ON community_events;
CREATE POLICY community_events_insert ON community_events FOR INSERT
  WITH CHECK (is_channel_moderator(channel_id));
DROP POLICY IF EXISTS community_events_update ON community_events;
CREATE POLICY community_events_update ON community_events FOR UPDATE
  USING (is_channel_moderator(channel_id));
DROP POLICY IF EXISTS community_events_delete ON community_events;
CREATE POLICY community_events_delete ON community_events FOR DELETE
  USING (is_channel_moderator(channel_id));

-- RSVP + the cook's reminder for one event (Phase 6 completion).
CREATE TABLE IF NOT EXISTS event_rsvps (
  event_id uuid NOT NULL REFERENCES community_events(id),
  user_id uuid NOT NULL REFERENCES profiles(id),
  status varchar(12) NOT NULL DEFAULT 'going',
  remind_at timestamp with time zone,
  reminded_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS event_rsvps_remind_idx ON event_rsvps (remind_at) WHERE remind_at IS NOT NULL AND reminded_at IS NULL;

ALTER TABLE event_rsvps ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_rsvps FORCE ROW LEVEL SECURITY;

-- Your own RSVP; the event's channel owner sees who is coming. Writable only
-- as yourself, and only for an event you can see.
DROP POLICY IF EXISTS event_rsvps_select ON event_rsvps;
CREATE POLICY event_rsvps_select ON event_rsvps FOR SELECT
  USING (
    user_id = app_current_user_id()
    OR EXISTS (
      SELECT 1 FROM community_events e JOIN channels c ON c.id = e.channel_id
      WHERE e.id = event_rsvps.event_id AND c.owner_id = app_current_user_id()
    )
  );
DROP POLICY IF EXISTS event_rsvps_insert ON event_rsvps;
CREATE POLICY event_rsvps_insert ON event_rsvps FOR INSERT
  WITH CHECK (
    user_id = app_current_user_id()
    AND EXISTS (SELECT 1 FROM community_events e WHERE e.id = event_rsvps.event_id AND can_view_channel(e.channel_id))
  );
DROP POLICY IF EXISTS event_rsvps_update ON event_rsvps;
CREATE POLICY event_rsvps_update ON event_rsvps FOR UPDATE
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());
DROP POLICY IF EXISTS event_rsvps_delete ON event_rsvps;
CREATE POLICY event_rsvps_delete ON event_rsvps FOR DELETE
  USING (user_id = app_current_user_id());

-- ── Definer functions for the server-owned writes ─────────────────────────
-- mark_lesson_complete: only a lesson you can actually read (published, or
-- you are staff) can be marked complete, and only for yourself.
CREATE OR REPLACE FUNCTION mark_lesson_complete(p_lesson_id uuid, p_user_id uuid)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare v_at timestamptz;
begin
  if p_user_id is distinct from app_current_user_id() then
    raise exception 'progress is recorded for the caller only' using errcode = '42501';
  end if;
  -- Self-guarding: a lesson you cannot read (wrong channel, or an
  -- unpublished draft you are not staff for) records no progress.
  if not exists (
    select 1 from lessons l join courses co on co.id = l.course_id
    where l.id = p_lesson_id
      and can_view_channel(co.channel_id)
      and (l.published or is_channel_moderator(co.channel_id))
  ) then
    raise exception 'lesson not found' using errcode = 'P0002';
  end if;
  insert into lesson_progress (lesson_id, user_id)
  values (p_lesson_id, p_user_id)
  on conflict (lesson_id, user_id) do update set completed_at = lesson_progress.completed_at
  returning completed_at into v_at;
  return v_at;
end;
$fn$;

-- event_join_room: the room name for an event I may join, assigned once.
-- Returns null when the event does not exist or I cannot see it.
CREATE OR REPLACE FUNCTION event_join_room(p_event_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS
$fn$
declare v_room text; v_channel uuid;
begin
  select channel_id, livekit_room into v_channel, v_room from community_events where id = p_event_id;
  if v_channel is null or not can_view_channel(v_channel) then
    return null;
  end if;
  if v_room is null then
    v_room := 'event-' || p_event_id::text;
    update community_events set livekit_room = v_room where id = p_event_id and livekit_room is null;
  end if;
  return v_room;
end;
$fn$;

DO $own$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'choply_rls_definer') THEN
    ALTER FUNCTION mark_lesson_complete(uuid, uuid) OWNER TO choply_rls_definer;
    ALTER FUNCTION event_join_room(uuid) OWNER TO choply_rls_definer;
    GRANT SELECT, INSERT, UPDATE ON lesson_progress, community_events, lessons, courses TO choply_rls_definer;
    GRANT SELECT ON channels, channel_members, profiles, channel_subscriptions TO choply_rls_definer;
  END IF;
EXCEPTION WHEN undefined_object THEN NULL;
END $own$;

REVOKE ALL ON FUNCTION mark_lesson_complete(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION event_join_room(uuid) FROM PUBLIC;
DO $grant$
BEGIN
  GRANT EXECUTE ON FUNCTION mark_lesson_complete(uuid, uuid) TO app_user;
  GRANT EXECUTE ON FUNCTION event_join_room(uuid) TO app_user;
EXCEPTION WHEN undefined_object THEN NULL;
END $grant$;
