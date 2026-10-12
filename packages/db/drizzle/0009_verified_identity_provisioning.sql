-- Backend-only entry point for an identity already verified by API JWT middleware.
-- Migration owner must own profiles. Do NOT grant EXECUTE to anon/authenticated,
-- PUBLIC, mobile sync users, or any client-controlled SQL role.
-- Deployment must explicitly grant EXECUTE to the trusted API login only.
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

  INSERT INTO public.profiles (id, clerk_id, display_name, email)
  VALUES (gen_random_uuid(), p_sub, coalesce(nullif(split_part(p_email, '@', 1), ''), 'Cook'), p_email)
  ON CONFLICT (clerk_id) DO NOTHING;

  -- Separate statement sees the winning row after a concurrent INSERT commits.
  SELECT id INTO STRICT profile_id FROM public.profiles WHERE clerk_id = p_sub;
  RETURN profile_id;
END;
$$;
REVOKE ALL ON FUNCTION public.provision_verified_clerk_profile(text, text) FROM PUBLIC;
