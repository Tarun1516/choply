-- Resolve a billing principal for a provider webhook (SECURITY DEFINER).
--
-- Webhook handlers run BEFORE any user identity exists: the RevenueCat /
-- Razorpay requests are authenticated by provider signature, not a user JWT,
-- so `app_current_user_id()` is NULL for the whole request. That made
-- `resolveUser()` — which looks up `profiles` by id, then by email — return
-- nothing, so `applyRevenueCatEvent()` returned `applied: false` and no
-- purchase was ever recorded even though the signature verified.
--
-- Widening the `profiles` SELECT policy instead would have leaked every
-- user's email to unauthenticated callers, because several public routes also
-- run with a NULL identity (health, the shared-recipe viewer, SSO, SCIM, MCP).
-- A SECURITY DEFINER function keeps the exposure to exactly one question —
-- "which internal id does this verified provider string belong to?" — and
-- returns nothing else. This mirrors `provision_verified_clerk_profile` from
-- migration 0009, which already solves the same no-identity problem for JIT
-- provisioning.
--
-- The function is deliberately narrow:
--   • returns ONLY the uuid, never any profile attribute;
--   • matches on exact id or exact lowercased email, nothing fuzzy;
--   • input is length-bounded to avoid unbounded scans;
--   • EXECUTE is revoked from PUBLIC and must be granted only to the
--     trusted API login (the migration owner / deployment step), mirroring 0009.
CREATE OR REPLACE FUNCTION public.resolve_billing_principal(p_app_user_id text)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  found uuid;
BEGIN
  IF p_app_user_id IS NULL OR length(btrim(p_app_user_id)) = 0 OR length(p_app_user_id) > 320 THEN
    RETURN NULL;
  END IF;

  -- Exact uuid match (providers send the app's internal user id).
  IF p_app_user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT id INTO found FROM public.profiles WHERE id = p_app_user_id::uuid;
    IF found IS NOT NULL THEN
      RETURN found;
    END IF;
  END IF;

  -- Otherwise treat it as the provider's app_user_id, which for Choply is the
  -- account email. Exact match only — no LIKE, no partial.
  SELECT id INTO found FROM public.profiles WHERE lower(email) = lower(btrim(p_app_user_id));
  RETURN found;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_billing_principal(text) FROM PUBLIC;