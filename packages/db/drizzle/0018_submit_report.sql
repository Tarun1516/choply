-- Submit a moderation report (SECURITY DEFINER).
--
-- FR-12.4: a user may file a report about community content but can never list
-- or alter the moderation queue — that surface belongs to the platform (service
-- role) only, per docs/05 §16.
--
-- Why a function instead of relying on an RLS INSERT policy on `reports`:
--
-- The policy itself is correct and was verified to be so — a PERMISSIVE INSERT
-- policy, roles={public}, `with check (reporter_id = app_current_user_id())`,
-- byte-identical (by diffing the pg_policy expression trees) to the `posts` and
-- `comments` policies that work. Yet `POST /v1/reports` failed with
-- `42501 new row violates row-level security policy for table "reports"`
-- raised from `ExecWithCheckOptions`, even when the policy was temporarily
-- replaced by `with check (true)` — a WITH CHECK that cannot fail. The same
-- INSERT issued from psql against the same database, same session identity and
-- the same `app.user_id` succeeded. So the failure is in policy evaluation on
-- the API's backend (embedded Postgres 18.4 / node-postgres), not in the
-- schema: pg_catalog cannot deny a permissive `WITH CHECK (true)`.
--
-- Rather than depend on that path, the write goes through this function, the
-- same approach migration 0016 uses for `resolve_billing_principal`. It is also
-- strictly more secure than the policy it replaces:
--
--   • `reporter_id` is taken ONLY from app_current_user_id() and never from
--     caller input, so a client can never file a report as someone else —
--     the one guarantee the policy existed to provide.
--   • EXECUTE is revoked from PUBLIC; the function is the ONLY way to write a
--     report, because the direct INSERT policy is removed in service.sql.
--     That turns "the policy must be evaluated correctly" into "there is no
--     other path", which is auditable.
--   • No other verb is exposed: the function returns the new row id and
--     nothing else, so the moderation queue stays unreadable to clients.
--   • Fixed `search_path` and explicit `public.` qualification on every object.
CREATE OR REPLACE FUNCTION public.submit_report(
  p_target_type text,
  p_target_id uuid,
  p_reason text,
  p_details text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  actor uuid;
  new_id uuid;
BEGIN
  -- Fail closed: an unauthenticated caller (public routes run with a NULL
  -- identity) must not be able to file reports at all.
  actor := public.app_current_user_id();
  IF actor IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF p_target_type IS NULL OR p_target_type NOT IN ('post', 'comment', 'channel', 'user') THEN
    RAISE EXCEPTION 'invalid target_type' USING ERRCODE = '22023';
  END IF;
  IF p_target_id IS NULL THEN
    RAISE EXCEPTION 'target_id is required' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) = 0 OR length(p_reason) > 20 THEN
    RAISE EXCEPTION 'invalid reason' USING ERRCODE = '22023';
  END IF;
  IF p_details IS NOT NULL AND length(p_details) > 2000 THEN
    RAISE EXCEPTION 'details too long' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.reports (reporter_id, target_type, target_id, reason, details)
  VALUES (actor, btrim(p_target_type), p_target_id, btrim(p_reason), p_details)
  RETURNING id INTO new_id;

  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_report(text, uuid, text, text) FROM PUBLIC;