--
-- PostgreSQL database dump
--

\restrict Z2o837VheEWn140GA087PzmMoqHpef97Jji074p9WcK0XBiBVsDt4vm6AySw10a

-- Dumped from database version 18.7 (3190d2f)
-- Dumped by pg_dump version 18.6 (Ubuntu 18.6-0ubuntu0.26.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: drizzle; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA drizzle;


--
-- Name: neon_auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA neon_auth;


--
-- Name: citext; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: vector; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;


--
-- Name: EXTENSION vector; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION vector IS 'vector data type and ivfflat and hnsw access methods';


--
-- Name: app_current_user_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.app_current_user_id() RETURNS uuid
    LANGUAGE plpgsql STABLE
    SET search_path TO 'public'
    AS $$
begin
  return nullif(current_setting('app.user_id', true), '')::uuid;
exception
  when others then
    return null;
end;
$$;


--
-- Name: can_view_channel(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_view_channel(ch_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select (
  exists (
    select 1 from channels c
    where c.id = ch_id
      and c.deleted_at is null
      and (c.visibility = 'public' or c.owner_id = app_current_user_id())
  )
  or exists (
    select 1 from channel_members m
    where m.channel_id = ch_id
      and m.user_id = app_current_user_id()
      and m.role <> 'pending'
  )
)
and not exists (
  select 1 from channel_bans b
  where b.channel_id = ch_id and b.user_id = app_current_user_id()
) $$;


--
-- Name: get_heirloom_audio_key(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_heirloom_audio_key(p_recording_id uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select media_key from heirloom_recordings where id = p_recording_id and media_key <> ''
$$;


--
-- Name: get_shared_recipe(bytea); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_shared_recipe(token_hash bytea) RETURNS TABLE(link_id uuid, recipe_id uuid, title text, thumbnail_url text, cuisine text, permission text, vault_encrypted boolean, body jsonb, wrapped_rck bytea, preview_blob text, preview_key_salt bytea, state text)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select
    sl.id,
    sl.recipe_id,
    r.title,
    r.thumbnail_url,
    r.cuisine,
    sl.permission,
    r.vault_encrypted,
    case when r.vault_encrypted then null else
      jsonb_build_object(
        'description', r.body->>'description',
        'servings', r.servings,
        'ingredients', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'name', ri.name, 'qty', ri.quantity::float8, 'unit', ri.unit
          ) order by ri.line_order), '[]'::jsonb)
          from recipe_ingredients ri where ri.recipe_id = r.id
        ),
        'steps', (
          select coalesce(jsonb_agg(jsonb_build_object('text', rs.text) order by rs.step_order), '[]'::jsonb)
          from recipe_steps rs where rs.recipe_id = r.id
        )
      )
    end as body,
    rke.wrapped_rck,
    sl.preview_blob,
    sl.preview_key_salt,
    case
      when sl.revoked_at is not null then 'revoked'
      when sl.expires_at is not null and sl.expires_at <= now() then 'expired'
      else 'active'
    end as state
  from share_links sl
  join recipes r on r.id = sl.recipe_id
  left join recipe_key_envelopes rke
    on rke.recipe_id = sl.recipe_id and rke.principal_type = 'link' and rke.principal_id = sl.id
  where sl.token_hash = get_shared_recipe.token_hash
    and r.deleted_at is null
$$;


--
-- Name: get_voice_audio_key(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_voice_audio_key(p_note_id uuid) RETURNS text
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select r2_key from voice_notes where id = p_note_id and r2_key <> ''
$$;


--
-- Name: has_workspace_permission(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_workspace_permission(ws_id uuid, perm text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select exists (
  select 1 from workspace_members wm
  join workspace_roles r on r.workspace_id = wm.workspace_id and r.key = wm.role_key
  where wm.workspace_id = ws_id and wm.user_id = app_current_user_id() and perm = any(r.permissions)
) $$;


--
-- Name: is_channel_moderator(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_channel_moderator(ch_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select exists (
  select 1 from channel_members m
  where m.channel_id = ch_id
    and m.user_id = app_current_user_id()
    and m.role in ('owner','moderator')
) $$;


--
-- Name: is_workspace_member(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_workspace_member(ws_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$ select exists (select 1 from workspace_members where workspace_id = ws_id and user_id = app_current_user_id()) $$;


--
-- Name: provision_verified_clerk_profile(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provision_verified_clerk_profile(p_sub text, p_email text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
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

  SELECT id INTO STRICT profile_id FROM public.profiles WHERE clerk_id = p_sub;
  RETURN profile_id;
END;
$$;


--
-- Name: record_share_view(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_share_view(p_link_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  update share_links set view_count = view_count + 1 where id = p_link_id;
$$;


--
-- Name: resolve_billing_principal(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_billing_principal(p_app_user_id text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $_$
DECLARE
  found uuid;
BEGIN
  IF p_app_user_id IS NULL OR length(btrim(p_app_user_id)) = 0 OR length(p_app_user_id) > 320 THEN
    RETURN NULL;
  END IF;

  IF p_app_user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT id INTO found FROM public.profiles WHERE id = p_app_user_id::uuid;
    IF found IS NOT NULL THEN
      RETURN found;
    END IF;
  END IF;


  SELECT id INTO found FROM public.profiles WHERE lower(email) = lower(btrim(p_app_user_id));
  RETURN found;
END;
$_$;


--
-- Name: resolve_report(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_report(p_report_id uuid, p_action text, p_resolver uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_report record;
  v_post record;
  v_new_state text;
begin
  if p_action not in ('dismiss', 'remove_content', 'reinstate') then
    raise exception 'Invalid report action' using errcode = '22023';
  end if;

  select * into v_report from reports where id = p_report_id;
  if not found then
    raise exception 'Report not found' using errcode = 'P0002';
  end if;

  if p_action = 'reinstate' then
    if v_report.state = 'open' then
      raise exception 'Open reports are resolved, not reinstated' using errcode = '23000';
    end if;
    if v_report.target_type = 'post' then
      update posts set deleted_at = null where id = v_report.target_id;
      update recipes set flagged_content = false where community_post_id = v_report.target_id;
    end if;
    v_new_state := 'dismissed';
  else
    if v_report.state <> 'open' then
      raise exception 'Report already resolved' using errcode = '23000';
    end if;
    if p_action = 'remove_content' and v_report.target_type = 'post' then
      update posts set deleted_at = now() where id = v_report.target_id;
      select recipe_id into v_post from posts where id = v_report.target_id;
      if v_post.recipe_id is not null and v_report.reason in ('unsafe', 'dangerous', 'nsfw') then
        update recipes set flagged_content = true where community_post_id = v_report.target_id;
      end if;
    end if;
    v_new_state := case when p_action = 'remove_content' then 'actioned' else 'dismissed' end;
  end if;

  update reports set state = v_new_state where id = p_report_id;
  return v_new_state;
end;
$$;


--
-- Name: submit_report(text, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_report(p_target_type text, p_target_id uuid, p_reason text, p_details text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  actor uuid;
  new_id uuid;
BEGIN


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


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: __drizzle_migrations; Type: TABLE; Schema: drizzle; Owner: -
--

CREATE TABLE drizzle.__drizzle_migrations (
    id integer NOT NULL,
    hash text NOT NULL,
    created_at bigint
);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET (pg_attver=35708008);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN hash SET (pg_attver=35708008);
ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN created_at SET (pg_attver=35708008);


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE; Schema: drizzle; Owner: -
--

CREATE SEQUENCE drizzle.__drizzle_migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: __drizzle_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: drizzle; Owner: -
--

ALTER SEQUENCE drizzle.__drizzle_migrations_id_seq OWNED BY drizzle.__drizzle_migrations.id;


--
-- Name: account; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.account (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "accountId" text NOT NULL,
    "providerId" text NOT NULL,
    "userId" uuid NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamp with time zone,
    "refreshTokenExpiresAt" timestamp with time zone,
    scope text,
    password text,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);


--
-- Name: invitation; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.invitation (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "organizationId" uuid NOT NULL,
    email text NOT NULL,
    role text,
    status text NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "inviterId" uuid NOT NULL
);


--
-- Name: jwks; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.jwks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "publicKey" text NOT NULL,
    "privateKey" text NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "expiresAt" timestamp with time zone,
    alg text,
    crv text
);


--
-- Name: member; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.member (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "organizationId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    role text NOT NULL,
    "createdAt" timestamp with time zone NOT NULL
);


--
-- Name: organization; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.organization (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    logo text,
    "createdAt" timestamp with time zone NOT NULL,
    metadata text
);


--
-- Name: project_config; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.project_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    endpoint_id text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    trusted_origins jsonb NOT NULL,
    social_providers jsonb NOT NULL,
    email_provider jsonb,
    email_and_password jsonb,
    allow_localhost boolean NOT NULL,
    plugin_configs jsonb,
    webhook_config jsonb,
    auth_logs_export_enabled boolean DEFAULT false
);


--
-- Name: session; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    token text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "ipAddress" text,
    "userAgent" text,
    "userId" uuid NOT NULL,
    "impersonatedBy" text,
    "activeOrganizationId" text
);


--
-- Name: user; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth."user" (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    "emailVerified" boolean NOT NULL,
    image text,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    role text,
    banned boolean,
    "banReason" text,
    "banExpires" timestamp with time zone
);


--
-- Name: verification; Type: TABLE; Schema: neon_auth; Owner: -
--

CREATE TABLE neon_auth.verification (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: addon_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.addon_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    workspace_id uuid,
    addon character varying(20) NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    rail character varying(20) NOT NULL,
    price_minor integer NOT NULL,
    status character varying(10) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_reference text
);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN id SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN user_id SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN workspace_id SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN addon SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN quantity SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN rail SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN price_minor SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN status SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN created_at SET (pg_attver=46116368);
ALTER TABLE ONLY public.addon_purchases ALTER COLUMN provider_reference SET (pg_attver=48591976);

ALTER TABLE ONLY public.addon_purchases FORCE ROW LEVEL SECURITY;


--
-- Name: agent_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.agent_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    workspace_id uuid,
    agent_type character varying(30) NOT NULL,
    input jsonb,
    status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    tool_calls jsonb,
    output jsonb,
    requires_confirmation boolean DEFAULT false NOT NULL,
    confirmed_at timestamp with time zone,
    confirmed_by uuid,
    cost_usd numeric,
    model_chain text[],
    error jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN id SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN owner_id SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN workspace_id SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN agent_type SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN input SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN status SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN tool_calls SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN output SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN requires_confirmation SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN confirmed_at SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN confirmed_by SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN cost_usd SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN model_chain SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN error SET (pg_attver=39078336);
ALTER TABLE ONLY public.agent_runs ALTER COLUMN created_at SET (pg_attver=39078336);

ALTER TABLE ONLY public.agent_runs FORCE ROW LEVEL SECURITY;


--
-- Name: ai_chat_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chat_id uuid NOT NULL,
    role character varying(10) NOT NULL,
    content text NOT NULL,
    citations jsonb,
    tool_calls jsonb,
    tokens_in integer,
    tokens_out integer,
    model text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN id SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN chat_id SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN role SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN content SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN citations SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN tool_calls SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN tokens_in SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN tokens_out SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN model SET (pg_attver=38829696);
ALTER TABLE ONLY public.ai_chat_messages ALTER COLUMN created_at SET (pg_attver=38829696);

ALTER TABLE ONLY public.ai_chat_messages FORCE ROW LEVEL SECURITY;


--
-- Name: ai_chats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_chats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    title text,
    kind character varying(20) DEFAULT 'discovery'::character varying NOT NULL,
    message_count integer DEFAULT 0 NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN id SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN owner_id SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN title SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN kind SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN message_count SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN deleted_at SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN created_at SET (pg_attver=38853168);
ALTER TABLE ONLY public.ai_chats ALTER COLUMN updated_at SET (pg_attver=38853168);

ALTER TABLE ONLY public.ai_chats FORCE ROW LEVEL SECURITY;


--
-- Name: ai_proposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    chat_id uuid NOT NULL,
    message_id uuid,
    recipe_draft jsonb NOT NULL,
    status character varying(10) DEFAULT 'proposed'::character varying NOT NULL,
    accepted_recipe_id uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_proposal_id uuid
);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN id SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN chat_id SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN message_id SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN recipe_draft SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN status SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN accepted_recipe_id SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN resolved_at SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN created_at SET (pg_attver=38878760);
ALTER TABLE ONLY public.ai_proposals ALTER COLUMN parent_proposal_id SET (pg_attver=49652520);

ALTER TABLE ONLY public.ai_proposals FORCE ROW LEVEL SECURITY;


--
-- Name: autobuy_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.autobuy_settings (
    user_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    max_txn_minor integer DEFAULT 200000 NOT NULL,
    require_confirm boolean DEFAULT true NOT NULL,
    default_provider text,
    upi_mandate_id text,
    max_txn_minor_hard_cap integer DEFAULT 1500000 NOT NULL,
    plan_min_tier text DEFAULT 'ai_pro_plus'::text NOT NULL
);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN user_id SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN enabled SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN max_txn_minor SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN require_confirm SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN default_provider SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN upi_mandate_id SET (pg_attver=39105880);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN max_txn_minor_hard_cap SET (pg_attver=47731528);
ALTER TABLE ONLY public.autobuy_settings ALTER COLUMN plan_min_tier SET (pg_attver=47732848);

ALTER TABLE ONLY public.autobuy_settings FORCE ROW LEVEL SECURITY;


--
-- Name: billing_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rail character varying(20) NOT NULL,
    rail_event_id text NOT NULL,
    payload jsonb NOT NULL,
    processed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.billing_events ALTER COLUMN id SET (pg_attver=46136160);
ALTER TABLE ONLY public.billing_events ALTER COLUMN rail SET (pg_attver=46136160);
ALTER TABLE ONLY public.billing_events ALTER COLUMN rail_event_id SET (pg_attver=46136160);
ALTER TABLE ONLY public.billing_events ALTER COLUMN payload SET (pg_attver=46136160);
ALTER TABLE ONLY public.billing_events ALTER COLUMN processed_at SET (pg_attver=46136160);
ALTER TABLE ONLY public.billing_events ALTER COLUMN created_at SET (pg_attver=46136160);

ALTER TABLE ONLY public.billing_events FORCE ROW LEVEL SECURITY;


--
-- Name: budget_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.budget_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    workspace_id uuid,
    source_type character varying(12) DEFAULT 'manual'::character varying NOT NULL,
    cart_id uuid,
    label text,
    amount_minor integer NOT NULL,
    spent_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN id SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN owner_id SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN workspace_id SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN source_type SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN cart_id SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN label SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN amount_minor SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN spent_at SET (pg_attver=49563488);
ALTER TABLE ONLY public.budget_entries ALTER COLUMN created_at SET (pg_attver=49563488);


--
-- Name: budget_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.budget_settings (
    user_id uuid NOT NULL,
    workspace_id uuid,
    monthly_cap_minor integer,
    alert_pct integer DEFAULT 80 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.budget_settings ALTER COLUMN user_id SET (pg_attver=49588976);
ALTER TABLE ONLY public.budget_settings ALTER COLUMN workspace_id SET (pg_attver=49588976);
ALTER TABLE ONLY public.budget_settings ALTER COLUMN monthly_cap_minor SET (pg_attver=49588976);
ALTER TABLE ONLY public.budget_settings ALTER COLUMN alert_pct SET (pg_attver=49588976);
ALTER TABLE ONLY public.budget_settings ALTER COLUMN created_at SET (pg_attver=49588976);


--
-- Name: calendar_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    workspace_id uuid,
    recipe_id uuid NOT NULL,
    date date NOT NULL,
    slot character varying(10) NOT NULL,
    servings numeric NOT NULL,
    note text,
    inventory_flags jsonb,
    cooked boolean DEFAULT false NOT NULL,
    cooked_session_id uuid,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    recipe_fingerprint character varying(64),
    recurrence_rule text,
    recurrence_parent_id uuid
);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN id SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN owner_id SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN workspace_id SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN recipe_id SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN date SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN slot SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN servings SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN note SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN inventory_flags SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN cooked SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN cooked_session_id SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN deleted_at SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN created_at SET (pg_attver=39127488);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN recipe_fingerprint SET (pg_attver=49437272);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN recurrence_rule SET (pg_attver=49437912);
ALTER TABLE ONLY public.calendar_entries ALTER COLUMN recurrence_parent_id SET (pg_attver=49438616);

ALTER TABLE ONLY public.calendar_entries FORCE ROW LEVEL SECURITY;


--
-- Name: calendar_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    occurrence_date date NOT NULL,
    kind character varying(10) NOT NULL,
    moved_to_date date,
    moved_to_slot character varying(10),
    servings_override numeric,
    CONSTRAINT calendar_exceptions_moved_to_slot_check CHECK (((moved_to_slot IS NULL) OR ((moved_to_slot)::text = ANY ((ARRAY['breakfast'::character varying, 'lunch'::character varying, 'dinner'::character varying, 'snack'::character varying])::text[]))))
);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN id SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN entry_id SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN occurrence_date SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN kind SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN moved_to_date SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN moved_to_slot SET (pg_attver=48616624);
ALTER TABLE ONLY public.calendar_exceptions ALTER COLUMN servings_override SET (pg_attver=48616624);

ALTER TABLE ONLY public.calendar_exceptions FORCE ROW LEVEL SECURITY;


--
-- Name: COLUMN calendar_exceptions.moved_to_slot; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.calendar_exceptions.moved_to_slot IS 'Target slot for a single-occurrence move. NULL unless kind = ''moved''.';


--
-- Name: calendar_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.calendar_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_id uuid NOT NULL,
    fires_at timestamp with time zone NOT NULL,
    kind character varying(20) NOT NULL,
    state character varying(10) DEFAULT 'scheduled'::character varying NOT NULL
);
ALTER TABLE ONLY public.calendar_reminders ALTER COLUMN id SET (pg_attver=39155040);
ALTER TABLE ONLY public.calendar_reminders ALTER COLUMN entry_id SET (pg_attver=39155040);
ALTER TABLE ONLY public.calendar_reminders ALTER COLUMN fires_at SET (pg_attver=39155040);
ALTER TABLE ONLY public.calendar_reminders ALTER COLUMN kind SET (pg_attver=39155040);
ALTER TABLE ONLY public.calendar_reminders ALTER COLUMN state SET (pg_attver=39155040);

ALTER TABLE ONLY public.calendar_reminders FORCE ROW LEVEL SECURITY;


--
-- Name: cert_pins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cert_pins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    app_version text NOT NULL,
    domain text NOT NULL,
    pins jsonb NOT NULL,
    kill_switch boolean DEFAULT false NOT NULL,
    enforced_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone
);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN id SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN app_version SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN domain SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN pins SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN kill_switch SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN enforced_at SET (pg_attver=47828384);
ALTER TABLE ONLY public.cert_pins ALTER COLUMN retired_at SET (pg_attver=47828384);

ALTER TABLE ONLY public.cert_pins FORCE ROW LEVEL SECURITY;


--
-- Name: channel_bans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channel_bans (
    channel_id uuid NOT NULL,
    user_id uuid NOT NULL,
    banned_by uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.channel_bans ALTER COLUMN channel_id SET (pg_attver=49462360);
ALTER TABLE ONLY public.channel_bans ALTER COLUMN user_id SET (pg_attver=49462360);
ALTER TABLE ONLY public.channel_bans ALTER COLUMN banned_by SET (pg_attver=49462360);
ALTER TABLE ONLY public.channel_bans ALTER COLUMN reason SET (pg_attver=49462360);
ALTER TABLE ONLY public.channel_bans ALTER COLUMN created_at SET (pg_attver=49462360);


--
-- Name: channel_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channel_members (
    channel_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role character varying(10) DEFAULT 'member'::character varying NOT NULL,
    joined_via character varying(10) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.channel_members ALTER COLUMN channel_id SET (pg_attver=45964888);
ALTER TABLE ONLY public.channel_members ALTER COLUMN user_id SET (pg_attver=45964888);
ALTER TABLE ONLY public.channel_members ALTER COLUMN role SET (pg_attver=45964888);
ALTER TABLE ONLY public.channel_members ALTER COLUMN joined_via SET (pg_attver=45964888);
ALTER TABLE ONLY public.channel_members ALTER COLUMN created_at SET (pg_attver=45964888);

ALTER TABLE ONLY public.channel_members FORCE ROW LEVEL SECURITY;


--
-- Name: channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.channels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    cover_url text,
    visibility character varying(10) DEFAULT 'public'::character varying NOT NULL,
    member_count integer DEFAULT 0 NOT NULL,
    nsfw_flag boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.channels ALTER COLUMN id SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN owner_id SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN name SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN slug SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN description SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN cover_url SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN visibility SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN member_count SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN nsfw_flag SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN deleted_at SET (pg_attver=45978160);
ALTER TABLE ONLY public.channels ALTER COLUMN created_at SET (pg_attver=45978160);

ALTER TABLE ONLY public.channels FORCE ROW LEVEL SECURITY;


--
-- Name: co_edit_proposals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.co_edit_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    share_link_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    proposed_by uuid NOT NULL,
    proposal_body jsonb NOT NULL,
    note text,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    applied_version integer,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN id SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN share_link_id SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN recipe_id SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN proposed_by SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN proposal_body SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN note SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN status SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN applied_version SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN resolved_at SET (pg_attver=49532600);
ALTER TABLE ONLY public.co_edit_proposals ALTER COLUMN created_at SET (pg_attver=49532600);


--
-- Name: collection_recipes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collection_recipes (
    collection_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL
);
ALTER TABLE ONLY public.collection_recipes ALTER COLUMN collection_id SET (pg_attver=38688848);
ALTER TABLE ONLY public.collection_recipes ALTER COLUMN recipe_id SET (pg_attver=38688848);
ALTER TABLE ONLY public.collection_recipes ALTER COLUMN "position" SET (pg_attver=38688848);

ALTER TABLE ONLY public.collection_recipes FORCE ROW LEVEL SECURITY;


--
-- Name: collections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.collections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    workspace_id uuid,
    name text NOT NULL,
    cover_url text,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.collections ALTER COLUMN id SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN owner_id SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN workspace_id SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN name SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN cover_url SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN deleted_at SET (pg_attver=38697432);
ALTER TABLE ONLY public.collections ALTER COLUMN created_at SET (pg_attver=38697432);

ALTER TABLE ONLY public.collections FORCE ROW LEVEL SECURITY;


--
-- Name: comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    author_id uuid NOT NULL,
    body text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.comments ALTER COLUMN id SET (pg_attver=46010376);
ALTER TABLE ONLY public.comments ALTER COLUMN post_id SET (pg_attver=46010376);
ALTER TABLE ONLY public.comments ALTER COLUMN author_id SET (pg_attver=46010376);
ALTER TABLE ONLY public.comments ALTER COLUMN body SET (pg_attver=46010376);
ALTER TABLE ONLY public.comments ALTER COLUMN deleted_at SET (pg_attver=46010376);
ALTER TABLE ONLY public.comments ALTER COLUMN created_at SET (pg_attver=46010376);

ALTER TABLE ONLY public.comments FORCE ROW LEVEL SECURITY;


--
-- Name: cook_along_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_along_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    host_user_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    scheduled_for timestamp with time zone,
    interactive_cap integer DEFAULT 8 NOT NULL,
    state character varying(10) DEFAULT 'scheduled'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN id SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN post_id SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN host_user_id SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN recipe_id SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN scheduled_for SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN interactive_cap SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN state SET (pg_attver=49482560);
ALTER TABLE ONLY public.cook_along_events ALTER COLUMN created_at SET (pg_attver=49482560);


--
-- Name: cook_together_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_together_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    sender_id uuid,
    sender_name text NOT NULL,
    body text NOT NULL,
    kind character varying(10) DEFAULT 'text'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN id SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN session_id SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN sender_id SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN sender_name SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN body SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN kind SET (pg_attver=47890072);
ALTER TABLE ONLY public.cook_together_messages ALTER COLUMN created_at SET (pg_attver=47890072);

ALTER TABLE ONLY public.cook_together_messages FORCE ROW LEVEL SECURITY;


--
-- Name: cook_together_participants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_together_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    user_id uuid,
    guest_token_hash bytea,
    guest_name text,
    role character varying(10) DEFAULT 'viewer'::character varying NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN id SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN session_id SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN user_id SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN guest_token_hash SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN guest_name SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN role SET (pg_attver=49502008);
ALTER TABLE ONLY public.cook_together_participants ALTER COLUMN joined_at SET (pg_attver=49502008);


--
-- Name: cook_together_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cook_together_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipe_id uuid NOT NULL,
    host_user_id uuid NOT NULL,
    partner_session_id uuid,
    share_link_id uuid,
    state character varying(10) DEFAULT 'lobby'::character varying NOT NULL,
    join_code character varying(8),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN id SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN recipe_id SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN host_user_id SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN partner_session_id SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN share_link_id SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN state SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN join_code SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN created_at SET (pg_attver=46235128);
ALTER TABLE ONLY public.cook_together_sessions ALTER COLUMN updated_at SET (pg_attver=46235128);

ALTER TABLE ONLY public.cook_together_sessions FORCE ROW LEVEL SECURITY;


--
-- Name: creator_earnings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creator_earnings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_id uuid NOT NULL,
    creator_id uuid NOT NULL,
    gross_minor integer NOT NULL,
    fee_minor integer NOT NULL,
    net_minor integer NOT NULL,
    payout_status character varying(6) DEFAULT 'due'::character varying NOT NULL,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN id SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN purchase_id SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN creator_id SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN gross_minor SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN fee_minor SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN net_minor SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN payout_status SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN paid_at SET (pg_attver=46806112);
ALTER TABLE ONLY public.creator_earnings ALTER COLUMN created_at SET (pg_attver=46806112);

ALTER TABLE ONLY public.creator_earnings FORCE ROW LEVEL SECURITY;


--
-- Name: creator_products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creator_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    creator_id uuid NOT NULL,
    type character varying(20) NOT NULL,
    title text NOT NULL,
    description text,
    price_minor integer NOT NULL,
    collection_id uuid,
    cookalong_id uuid,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.creator_products ALTER COLUMN id SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN creator_id SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN type SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN title SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN description SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN price_minor SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN collection_id SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN cookalong_id SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN active SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN created_at SET (pg_attver=46829936);
ALTER TABLE ONLY public.creator_products ALTER COLUMN updated_at SET (pg_attver=46829936);

ALTER TABLE ONLY public.creator_products FORCE ROW LEVEL SECURITY;


--
-- Name: creator_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creator_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status character varying(12) DEFAULT 'applied'::character varying NOT NULL,
    payout_handle_type character varying(8) DEFAULT 'upi'::character varying NOT NULL,
    payout_handle text,
    fee_bps integer DEFAULT 1500 NOT NULL,
    bio text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN id SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN user_id SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN status SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN payout_handle_type SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN payout_handle SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN fee_bps SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN bio SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN created_at SET (pg_attver=46862168);
ALTER TABLE ONLY public.creator_profiles ALTER COLUMN updated_at SET (pg_attver=46862168);

ALTER TABLE ONLY public.creator_profiles FORCE ROW LEVEL SECURITY;


--
-- Name: creator_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creator_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    rail character varying(12) DEFAULT 'razorpay'::character varying NOT NULL,
    provider_order_id text,
    provider_payment_id text,
    status character varying(10) DEFAULT 'created'::character varying NOT NULL,
    amount_minor integer NOT NULL,
    refunded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN id SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN product_id SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN buyer_id SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN rail SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN provider_order_id SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN provider_payment_id SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN status SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN amount_minor SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN refunded_at SET (pg_attver=46893360);
ALTER TABLE ONLY public.creator_purchases ALTER COLUMN created_at SET (pg_attver=46893360);

ALTER TABLE ONLY public.creator_purchases FORCE ROW LEVEL SECURITY;


--
-- Name: devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.devices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    platform text NOT NULL,
    expo_push_token text,
    app_version text,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.devices ALTER COLUMN id SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN user_id SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN platform SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN expo_push_token SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN app_version SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN last_seen_at SET (pg_attver=38550280);
ALTER TABLE ONLY public.devices ALTER COLUMN created_at SET (pg_attver=38550280);

ALTER TABLE ONLY public.devices FORCE ROW LEVEL SECURITY;


--
-- Name: dietary_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dietary_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    member_name text NOT NULL,
    kind text NOT NULL,
    allergens text[] DEFAULT '{}'::text[] NOT NULL,
    conditions text[] DEFAULT '{}'::text[] NOT NULL,
    severity text,
    note text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN id SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN user_id SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN member_name SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN kind SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN allergens SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN conditions SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN severity SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN note SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN active SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN created_at SET (pg_attver=46735728);
ALTER TABLE ONLY public.dietary_profiles ALTER COLUMN updated_at SET (pg_attver=46735728);

ALTER TABLE ONLY public.dietary_profiles FORCE ROW LEVEL SECURITY;


--
-- Name: dish_cost_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dish_cost_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    period_start date NOT NULL,
    cost_minor integer DEFAULT 0 NOT NULL,
    servings integer DEFAULT 0 NOT NULL,
    waste_minor integer DEFAULT 0 NOT NULL,
    unpriced_count integer DEFAULT 0 NOT NULL,
    session_count integer DEFAULT 0 NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN id SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN workspace_id SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN recipe_id SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN period_start SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN cost_minor SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN servings SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN waste_minor SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN unpriced_count SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN session_count SET (pg_attver=46923632);
ALTER TABLE ONLY public.dish_cost_snapshots ALTER COLUMN computed_at SET (pg_attver=46923632);

ALTER TABLE ONLY public.dish_cost_snapshots FORCE ROW LEVEL SECURITY;


--
-- Name: eval_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.eval_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    suite text NOT NULL,
    passed integer NOT NULL,
    failed integer NOT NULL,
    accuracy numeric,
    details jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.eval_history ALTER COLUMN id SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN suite SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN passed SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN failed SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN accuracy SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN details SET (pg_attver=47707448);
ALTER TABLE ONLY public.eval_history ALTER COLUMN created_at SET (pg_attver=47707448);

ALTER TABLE ONLY public.eval_history FORCE ROW LEVEL SECURITY;


--
-- Name: follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.follows (
    follower_id uuid NOT NULL,
    followee_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.follows ALTER COLUMN follower_id SET (pg_attver=49450248);
ALTER TABLE ONLY public.follows ALTER COLUMN followee_id SET (pg_attver=49450248);
ALTER TABLE ONLY public.follows ALTER COLUMN created_at SET (pg_attver=49450248);


--
-- Name: heirloom_recordings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.heirloom_recordings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status character varying(14) DEFAULT 'transcribing'::character varying NOT NULL,
    language character varying(20) NOT NULL,
    media_key text NOT NULL,
    duration_sec integer NOT NULL,
    title text,
    transcript text,
    draft jsonb,
    proposal_id uuid,
    recipe_id uuid,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN id SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN user_id SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN status SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN language SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN media_key SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN duration_sec SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN title SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN transcript SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN draft SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN proposal_id SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN recipe_id SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN error_message SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN created_at SET (pg_attver=47020800);
ALTER TABLE ONLY public.heirloom_recordings ALTER COLUMN updated_at SET (pg_attver=47020800);

ALTER TABLE ONLY public.heirloom_recordings FORCE ROW LEVEL SECURITY;


--
-- Name: import_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_jobs (
    import_id uuid NOT NULL,
    attempt integer NOT NULL,
    fetcher_used text,
    stage_reached text,
    model text,
    tokens_in integer,
    tokens_out integer,
    cost_usd numeric,
    confidence numeric,
    error jsonb,
    trigger_run_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN import_id SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN attempt SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN fetcher_used SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN stage_reached SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN model SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN tokens_in SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN tokens_out SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN cost_usd SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN confidence SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN error SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN trigger_run_id SET (pg_attver=38903192);
ALTER TABLE ONLY public.import_jobs ALTER COLUMN created_at SET (pg_attver=38903192);

ALTER TABLE ONLY public.import_jobs FORCE ROW LEVEL SECURITY;


--
-- Name: imports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    raw_payload text NOT NULL,
    payload_kind character varying(10) NOT NULL,
    status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    recipe_id uuid,
    platform text,
    failure_reason text,
    idempotency_key uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.imports ALTER COLUMN id SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN owner_id SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN raw_payload SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN payload_kind SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN status SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN recipe_id SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN platform SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN failure_reason SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN idempotency_key SET (pg_attver=38921504);
ALTER TABLE ONLY public.imports ALTER COLUMN created_at SET (pg_attver=38921504);

ALTER TABLE ONLY public.imports FORCE ROW LEVEL SECURITY;


--
-- Name: inbox_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inbox_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    payload jsonb,
    action_state text,
    read_at timestamp with time zone,
    push_sent boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN id SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN user_id SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN type SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN payload SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN action_state SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN read_at SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN push_sent SET (pg_attver=45916248);
ALTER TABLE ONLY public.inbox_items ALTER COLUMN created_at SET (pg_attver=45916248);

ALTER TABLE ONLY public.inbox_items FORCE ROW LEVEL SECURITY;


--
-- Name: ingredient_names; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredient_names (
    ingredient_id uuid NOT NULL,
    locale text NOT NULL,
    name text NOT NULL,
    is_user_defined boolean DEFAULT false NOT NULL,
    owner_id uuid
);
ALTER TABLE ONLY public.ingredient_names ALTER COLUMN ingredient_id SET (pg_attver=38575384);
ALTER TABLE ONLY public.ingredient_names ALTER COLUMN locale SET (pg_attver=38575384);
ALTER TABLE ONLY public.ingredient_names ALTER COLUMN name SET (pg_attver=38575384);
ALTER TABLE ONLY public.ingredient_names ALTER COLUMN is_user_defined SET (pg_attver=38575384);
ALTER TABLE ONLY public.ingredient_names ALTER COLUMN owner_id SET (pg_attver=38575384);

ALTER TABLE ONLY public.ingredient_names FORCE ROW LEVEL SECURITY;


--
-- Name: ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    canonical_key text NOT NULL,
    category text NOT NULL,
    default_unit text DEFAULT 'g'::text NOT NULL,
    nutrition_per_100g jsonb,
    allergens text[] DEFAULT '{}'::text[] NOT NULL
);
ALTER TABLE ONLY public.ingredients ALTER COLUMN id SET (pg_attver=38591992);
ALTER TABLE ONLY public.ingredients ALTER COLUMN canonical_key SET (pg_attver=38591992);
ALTER TABLE ONLY public.ingredients ALTER COLUMN category SET (pg_attver=38591992);
ALTER TABLE ONLY public.ingredients ALTER COLUMN default_unit SET (pg_attver=38591992);
ALTER TABLE ONLY public.ingredients ALTER COLUMN nutrition_per_100g SET (pg_attver=38591992);
ALTER TABLE ONLY public.ingredients ALTER COLUMN allergens SET (pg_attver=38591992);

ALTER TABLE ONLY public.ingredients FORCE ROW LEVEL SECURITY;


--
-- Name: likes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.likes (
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.likes ALTER COLUMN post_id SET (pg_attver=46031944);
ALTER TABLE ONLY public.likes ALTER COLUMN user_id SET (pg_attver=46031944);
ALTER TABLE ONLY public.likes ALTER COLUMN created_at SET (pg_attver=46031944);

ALTER TABLE ONLY public.likes FORCE ROW LEVEL SECURITY;


--
-- Name: linked_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.linked_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    provider character varying(20) NOT NULL,
    status character varying(10) DEFAULT 'linked'::character varying NOT NULL,
    credentials_ciphertext text,
    scopes jsonb,
    linked_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN id SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN owner_id SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN provider SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN status SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN credentials_ciphertext SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN scopes SET (pg_attver=39170304);
ALTER TABLE ONLY public.linked_accounts ALTER COLUMN linked_at SET (pg_attver=39170304);

ALTER TABLE ONLY public.linked_accounts FORCE ROW LEVEL SECURITY;


--
-- Name: memories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    kind character varying(20) NOT NULL,
    content text NOT NULL,
    structured jsonb,
    occurred_at timestamp with time zone NOT NULL,
    embedding public.vector(3072),
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.memories ALTER COLUMN id SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN owner_id SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN kind SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN content SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN structured SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN occurred_at SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN embedding SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN expires_at SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN created_at SET (pg_attver=45939304);
ALTER TABLE ONLY public.memories ALTER COLUMN updated_at SET (pg_attver=45939304);

ALTER TABLE ONLY public.memories FORCE ROW LEVEL SECURITY;


--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_preferences (
    user_id uuid NOT NULL,
    per_type_opt_outs jsonb DEFAULT '{}'::jsonb NOT NULL
);
ALTER TABLE ONLY public.notification_preferences ALTER COLUMN user_id SET (pg_attver=38617320);
ALTER TABLE ONLY public.notification_preferences ALTER COLUMN per_type_opt_outs SET (pg_attver=38617320);

ALTER TABLE ONLY public.notification_preferences FORCE ROW LEVEL SECURITY;


--
-- Name: ondc_bap_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ondc_bap_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subscriber_id text NOT NULL,
    subscriber_url text NOT NULL,
    private_key text NOT NULL,
    public_key text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN id SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN subscriber_id SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN subscriber_url SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN private_key SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN public_key SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN enabled SET (pg_attver=47770144);
ALTER TABLE ONLY public.ondc_bap_configs ALTER COLUMN created_at SET (pg_attver=47770144);

ALTER TABLE ONLY public.ondc_bap_configs FORCE ROW LEVEL SECURITY;


--
-- Name: organization_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organization_members (
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role character varying(12) DEFAULT 'admin'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.organization_members ALTER COLUMN org_id SET (pg_attver=46949344);
ALTER TABLE ONLY public.organization_members ALTER COLUMN user_id SET (pg_attver=46949344);
ALTER TABLE ONLY public.organization_members ALTER COLUMN role SET (pg_attver=46949344);
ALTER TABLE ONLY public.organization_members ALTER COLUMN created_at SET (pg_attver=46949344);

ALTER TABLE ONLY public.organization_members FORCE ROW LEVEL SECURITY;


--
-- Name: organization_outlets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organization_outlets (
    org_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.organization_outlets ALTER COLUMN org_id SET (pg_attver=46960368);
ALTER TABLE ONLY public.organization_outlets ALTER COLUMN workspace_id SET (pg_attver=46960368);
ALTER TABLE ONLY public.organization_outlets ALTER COLUMN created_at SET (pg_attver=46960368);

ALTER TABLE ONLY public.organization_outlets FORCE ROW LEVEL SECURITY;


--
-- Name: organizations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    owner_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.organizations ALTER COLUMN id SET (pg_attver=46972368);
ALTER TABLE ONLY public.organizations ALTER COLUMN name SET (pg_attver=46972368);
ALTER TABLE ONLY public.organizations ALTER COLUMN owner_id SET (pg_attver=46972368);
ALTER TABLE ONLY public.organizations ALTER COLUMN created_at SET (pg_attver=46972368);

ALTER TABLE ONLY public.organizations FORCE ROW LEVEL SECURITY;


--
-- Name: pantry_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pantry_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    workspace_id uuid,
    ingredient_id uuid,
    custom_name text,
    quantity numeric NOT NULL,
    unit text NOT NULL,
    quality character varying(10) DEFAULT 'fresh'::character varying NOT NULL,
    mfg_date date,
    expiry_date date,
    status character varying(20) DEFAULT 'in_stock'::character varying NOT NULL,
    location character varying(10) DEFAULT 'pantry'::character varying NOT NULL,
    low_threshold numeric,
    brand text,
    barcode text,
    purchase_price_minor integer,
    added_via character varying(10) DEFAULT 'manual'::character varying NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN id SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN owner_id SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN workspace_id SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN ingredient_id SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN custom_name SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN quantity SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN unit SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN quality SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN mfg_date SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN expiry_date SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN status SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN location SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN low_threshold SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN brand SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN barcode SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN purchase_price_minor SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN added_via SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN deleted_at SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN created_at SET (pg_attver=39193560);
ALTER TABLE ONLY public.pantry_items ALTER COLUMN updated_at SET (pg_attver=39193560);

ALTER TABLE ONLY public.pantry_items FORCE ROW LEVEL SECURITY;


--
-- Name: pantry_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pantry_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pantry_item_id uuid NOT NULL,
    delta numeric NOT NULL,
    reason character varying(20) NOT NULL,
    ref_id uuid,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN id SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN pantry_item_id SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN delta SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN reason SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN ref_id SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN actor_id SET (pg_attver=39229424);
ALTER TABLE ONLY public.pantry_transactions ALTER COLUMN created_at SET (pg_attver=39229424);

ALTER TABLE ONLY public.pantry_transactions FORCE ROW LEVEL SECURITY;


--
-- Name: partner_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.partner_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    workspace_id uuid,
    recipe_id uuid NOT NULL,
    state character varying(20) DEFAULT 'setup'::character varying NOT NULL,
    camera_enabled boolean DEFAULT false NOT NULL,
    language text NOT NULL,
    live_provider character varying(20) DEFAULT 'gemini_live'::character varying NOT NULL,
    livekit_room text,
    servings numeric,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    end_reason character varying(20),
    minutes_consumed numeric DEFAULT '0'::numeric NOT NULL,
    cost_usd numeric,
    substitutions_count integer DEFAULT 0 NOT NULL,
    summary jsonb,
    resume_token_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dietary_context jsonb,
    minutes_budget integer,
    frame_mode character varying(16) DEFAULT 'phase_auto'::character varying NOT NULL,
    quota_burn_rate numeric,
    derived_recipe_id uuid,
    link_id uuid
);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN id SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN owner_id SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN workspace_id SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN recipe_id SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN state SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN camera_enabled SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN language SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN live_provider SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN livekit_room SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN servings SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN started_at SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN ended_at SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN end_reason SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN minutes_consumed SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN cost_usd SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN substitutions_count SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN summary SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN resume_token_ref SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN created_at SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN updated_at SET (pg_attver=38948096);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN dietary_context SET (pg_attver=47047976);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN minutes_budget SET (pg_attver=47951544);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN frame_mode SET (pg_attver=48859800);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN quota_burn_rate SET (pg_attver=48862440);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN derived_recipe_id SET (pg_attver=49447328);
ALTER TABLE ONLY public.partner_sessions ALTER COLUMN link_id SET (pg_attver=49447968);

ALTER TABLE ONLY public.partner_sessions FORCE ROW LEVEL SECURITY;


--
-- Name: plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.plans (
    tier character varying(20) NOT NULL,
    monthly_minor integer NOT NULL,
    yearly_minor integer NOT NULL,
    entitlements jsonb NOT NULL
);
ALTER TABLE ONLY public.plans ALTER COLUMN tier SET (pg_attver=46161864);
ALTER TABLE ONLY public.plans ALTER COLUMN monthly_minor SET (pg_attver=46161864);
ALTER TABLE ONLY public.plans ALTER COLUMN yearly_minor SET (pg_attver=46161864);
ALTER TABLE ONLY public.plans ALTER COLUMN entitlements SET (pg_attver=46161864);

ALTER TABLE ONLY public.plans FORCE ROW LEVEL SECURITY;


--
-- Name: posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel_id uuid NOT NULL,
    author_id uuid NOT NULL,
    kind character varying(10) NOT NULL,
    recipe_id uuid,
    body text,
    media_urls text[] DEFAULT '{}'::text[] NOT NULL,
    like_count integer DEFAULT 0 NOT NULL,
    comment_count integer DEFAULT 0 NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    nsfw_flag boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.posts ALTER COLUMN id SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN channel_id SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN author_id SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN kind SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN recipe_id SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN body SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN media_urls SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN like_count SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN comment_count SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN pinned SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN deleted_at SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN created_at SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN updated_at SET (pg_attver=46059048);
ALTER TABLE ONLY public.posts ALTER COLUMN nsfw_flag SET (pg_attver=49434624);

ALTER TABLE ONLY public.posts FORCE ROW LEVEL SECURITY;


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text NOT NULL,
    avatar_url text,
    phone text,
    email text,
    home_workspace_id uuid,
    vault_enabled boolean DEFAULT false NOT NULL,
    referral_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    clerk_id text,
    vault_enabled_at timestamp with time zone,
    bio text,
    purge_at timestamp with time zone
);
ALTER TABLE ONLY public.profiles ALTER COLUMN id SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN display_name SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN avatar_url SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN phone SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN email SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN home_workspace_id SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN vault_enabled SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN referral_code SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN created_at SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN updated_at SET (pg_attver=38634416);
ALTER TABLE ONLY public.profiles ALTER COLUMN clerk_id SET (pg_attver=48323032);
ALTER TABLE ONLY public.profiles ALTER COLUMN vault_enabled_at SET (pg_attver=48871008);
ALTER TABLE ONLY public.profiles ALTER COLUMN bio SET (pg_attver=49432504);
ALTER TABLE ONLY public.profiles ALTER COLUMN purge_at SET (pg_attver=49433128);

ALTER TABLE ONLY public.profiles FORCE ROW LEVEL SECURITY;


--
-- Name: provider_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    provider character varying(24) NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    scopes jsonb,
    account_label character varying(120),
    credential_ciphertext text,
    consented_at timestamp with time zone,
    revoked_at timestamp with time zone,
    last_sync_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN id SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN owner_id SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN provider SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN status SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN scopes SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN account_label SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN credential_ciphertext SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN consented_at SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN revoked_at SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN last_sync_at SET (pg_attver=45240568);
ALTER TABLE ONLY public.provider_connections ALTER COLUMN created_at SET (pg_attver=45240568);

ALTER TABLE ONLY public.provider_connections FORCE ROW LEVEL SECURITY;


--
-- Name: provider_consents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_consents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    provider character varying(24) NOT NULL,
    scopes jsonb,
    granted boolean,
    statement text,
    expires_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN id SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN owner_id SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN provider SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN scopes SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN granted SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN statement SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN expires_at SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN decided_at SET (pg_attver=45266992);
ALTER TABLE ONLY public.provider_consents ALTER COLUMN created_at SET (pg_attver=45266992);

ALTER TABLE ONLY public.provider_consents FORCE ROW LEVEL SECURITY;


--
-- Name: provider_syncs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_syncs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connection_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    provider character varying(24) NOT NULL,
    status character varying(16) NOT NULL,
    items integer DEFAULT 0 NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone
);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN id SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN connection_id SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN owner_id SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN provider SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN status SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN items SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN started_at SET (pg_attver=45290624);
ALTER TABLE ONLY public.provider_syncs ALTER COLUMN finished_at SET (pg_attver=45290624);

ALTER TABLE ONLY public.provider_syncs FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_ingredients (
    recipe_id uuid NOT NULL,
    line_order integer NOT NULL,
    ingredient_id uuid,
    name text,
    quantity numeric,
    unit text,
    group_header text,
    optional boolean DEFAULT false NOT NULL,
    ciphertext character varying(256)
);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN recipe_id SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN line_order SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN ingredient_id SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN name SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN quantity SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN unit SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN group_header SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN optional SET (pg_attver=38717784);
ALTER TABLE ONLY public.recipe_ingredients ALTER COLUMN ciphertext SET (pg_attver=38717784);

ALTER TABLE ONLY public.recipe_ingredients FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_key_envelopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_key_envelopes (
    recipe_id uuid NOT NULL,
    principal_type character varying(10) NOT NULL,
    principal_id uuid NOT NULL,
    wrapped_rck bytea NOT NULL,
    algorithm text DEFAULT 'xchacha20poly1305+curve25519box'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    key_epoch integer DEFAULT 1 NOT NULL
);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN recipe_id SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN principal_type SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN principal_id SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN wrapped_rck SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN algorithm SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN created_by SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN created_at SET (pg_attver=46258192);
ALTER TABLE ONLY public.recipe_key_envelopes ALTER COLUMN key_epoch SET (pg_attver=48370256);

ALTER TABLE ONLY public.recipe_key_envelopes FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipe_id uuid NOT NULL,
    kind character varying(10) NOT NULL,
    r2_key text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    encrypted boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN id SET (pg_attver=38734840);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN recipe_id SET (pg_attver=38734840);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN kind SET (pg_attver=38734840);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN r2_key SET (pg_attver=38734840);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN "position" SET (pg_attver=38734840);
ALTER TABLE ONLY public.recipe_media ALTER COLUMN encrypted SET (pg_attver=38734840);

ALTER TABLE ONLY public.recipe_media FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_steps (
    recipe_id uuid NOT NULL,
    step_order integer NOT NULL,
    text text NOT NULL,
    timer_seconds integer,
    media_url text,
    expected_state text,
    reference_timestamp_s numeric,
    ciphertext character varying(256)
);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN recipe_id SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN step_order SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN text SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN timer_seconds SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN media_url SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN expected_state SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN reference_timestamp_s SET (pg_attver=38758440);
ALTER TABLE ONLY public.recipe_steps ALTER COLUMN ciphertext SET (pg_attver=38758440);

ALTER TABLE ONLY public.recipe_steps FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_vault_archives; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_vault_archives (
    recipe_id uuid NOT NULL,
    archive_ciphertext text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.recipe_vault_archives ALTER COLUMN recipe_id SET (pg_attver=48377448);
ALTER TABLE ONLY public.recipe_vault_archives ALTER COLUMN archive_ciphertext SET (pg_attver=48377448);
ALTER TABLE ONLY public.recipe_vault_archives ALTER COLUMN created_by SET (pg_attver=48377448);
ALTER TABLE ONLY public.recipe_vault_archives ALTER COLUMN created_at SET (pg_attver=48377448);

ALTER TABLE ONLY public.recipe_vault_archives FORCE ROW LEVEL SECURITY;


--
-- Name: recipe_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipe_versions (
    recipe_id uuid NOT NULL,
    version integer NOT NULL,
    body jsonb,
    body_ciphertext text,
    diff_summary text,
    created_by uuid,
    agent_run_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    diff jsonb
);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN recipe_id SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN version SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN body SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN body_ciphertext SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN diff_summary SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN created_by SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN agent_run_id SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN created_at SET (pg_attver=38774384);
ALTER TABLE ONLY public.recipe_versions ALTER COLUMN diff SET (pg_attver=48367576);

ALTER TABLE ONLY public.recipe_versions FORCE ROW LEVEL SECURITY;


--
-- Name: recipes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.recipes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    workspace_id uuid,
    created_by uuid NOT NULL,
    source_type character varying(20) DEFAULT 'manual'::character varying NOT NULL,
    source_url text,
    source_attribution jsonb,
    title text,
    title_ciphertext character varying(256),
    body_ciphertext text,
    body jsonb,
    vault_encrypted boolean DEFAULT false NOT NULL,
    servings numeric,
    serving_prediction jsonb,
    cuisine text,
    course text,
    diet_tags text[],
    prep_minutes integer,
    cook_minutes integer,
    thumbnail_url text,
    language text DEFAULT 'en'::text NOT NULL,
    confidence numeric,
    last_cooked_at timestamp with time zone,
    cook_count integer DEFAULT 0 NOT NULL,
    community_post_id uuid,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vault_encrypted_at timestamp with time zone,
    current_version integer DEFAULT 1 NOT NULL,
    tags text[],
    title_source character varying(12) DEFAULT 'generated'::character varying NOT NULL,
    search_tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, ((COALESCE(title, ''::text) || ' '::text) || COALESCE(cuisine, ''::text)))) STORED,
    flagged_content boolean DEFAULT false NOT NULL,
    fork_session_id uuid,
    parent_recipe_id uuid
);
ALTER TABLE ONLY public.recipes ALTER COLUMN id SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN owner_id SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN workspace_id SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN created_by SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN source_type SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN source_url SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN source_attribution SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN title SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN title_ciphertext SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN body_ciphertext SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN body SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN vault_encrypted SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN servings SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN serving_prediction SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN cuisine SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN course SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN diet_tags SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN prep_minutes SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN cook_minutes SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN thumbnail_url SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN language SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN confidence SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN last_cooked_at SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN cook_count SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN community_post_id SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN deleted_at SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN created_at SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN updated_at SET (pg_attver=38791304);
ALTER TABLE ONLY public.recipes ALTER COLUMN vault_encrypted_at SET (pg_attver=47877592);
ALTER TABLE ONLY public.recipes ALTER COLUMN current_version SET (pg_attver=48327776);
ALTER TABLE ONLY public.recipes ALTER COLUMN tags SET (pg_attver=48606384);
ALTER TABLE ONLY public.recipes ALTER COLUMN title_source SET (pg_attver=48857128);
ALTER TABLE ONLY public.recipes ALTER COLUMN search_tsv SET (pg_attver=48939480);
ALTER TABLE ONLY public.recipes ALTER COLUMN flagged_content SET (pg_attver=49439440);
ALTER TABLE ONLY public.recipes ALTER COLUMN fork_session_id SET (pg_attver=49441920);
ALTER TABLE ONLY public.recipes ALTER COLUMN parent_recipe_id SET (pg_attver=49442560);

ALTER TABLE ONLY public.recipes FORCE ROW LEVEL SECURITY;


--
-- Name: reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    target_type character varying(10) NOT NULL,
    target_id uuid NOT NULL,
    reason character varying(20) NOT NULL,
    details text,
    state character varying(10) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.reports ALTER COLUMN id SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN reporter_id SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN target_type SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN target_id SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN reason SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN details SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN state SET (pg_attver=46091128);
ALTER TABLE ONLY public.reports ALTER COLUMN created_at SET (pg_attver=46091128);

ALTER TABLE ONLY public.reports FORCE ROW LEVEL SECURITY;


--
-- Name: saml_configurations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.saml_configurations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    org text NOT NULL,
    idp_entity_id text NOT NULL,
    idp_sso_url text NOT NULL,
    idp_certificate text NOT NULL,
    attribute_mappings jsonb DEFAULT '{}'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN id SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN org SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN idp_entity_id SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN idp_sso_url SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN idp_certificate SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN attribute_mappings SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN enabled SET (pg_attver=47738200);
ALTER TABLE ONLY public.saml_configurations ALTER COLUMN created_at SET (pg_attver=47738200);

ALTER TABLE ONLY public.saml_configurations FORCE ROW LEVEL SECURITY;


--
-- Name: savings_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.savings_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    period_start date NOT NULL,
    period_kind character varying(10) DEFAULT 'monthly'::character varying NOT NULL,
    food_saved_minor integer DEFAULT 0 NOT NULL,
    waste_lost_minor integer DEFAULT 0 NOT NULL,
    meals_cooked integer DEFAULT 0 NOT NULL,
    ordering_baseline_minor integer DEFAULT 0 NOT NULL,
    streak_weeks integer DEFAULT 0 NOT NULL,
    breakdown jsonb,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN id SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN user_id SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN period_start SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN period_kind SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN food_saved_minor SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN waste_lost_minor SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN meals_cooked SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN ordering_baseline_minor SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN streak_weeks SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN breakdown SET (pg_attver=46671024);
ALTER TABLE ONLY public.savings_snapshots ALTER COLUMN computed_at SET (pg_attver=46671024);

ALTER TABLE ONLY public.savings_snapshots FORCE ROW LEVEL SECURITY;


--
-- Name: session_compliance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_compliance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    recipe_id uuid,
    cook_user_id uuid NOT NULL,
    on_path_rate numeric,
    task_deviations jsonb,
    duration_delta_sec integer,
    substitution_count integer DEFAULT 0 NOT NULL,
    score numeric,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN id SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN session_id SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN workspace_id SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN recipe_id SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN cook_user_id SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN on_path_rate SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN task_deviations SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN duration_delta_sec SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN substitution_count SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN score SET (pg_attver=46992840);
ALTER TABLE ONLY public.session_compliance ALTER COLUMN computed_at SET (pg_attver=46992840);

ALTER TABLE ONLY public.session_compliance FORCE ROW LEVEL SECURITY;


--
-- Name: session_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    kind character varying(20) NOT NULL,
    payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.session_events ALTER COLUMN id SET (pg_attver=38986504);
ALTER TABLE ONLY public.session_events ALTER COLUMN session_id SET (pg_attver=38986504);
ALTER TABLE ONLY public.session_events ALTER COLUMN kind SET (pg_attver=38986504);
ALTER TABLE ONLY public.session_events ALTER COLUMN payload SET (pg_attver=38986504);
ALTER TABLE ONLY public.session_events ALTER COLUMN created_at SET (pg_attver=38986504);

ALTER TABLE ONLY public.session_events FORCE ROW LEVEL SECURITY;


--
-- Name: session_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_tasks (
    session_id uuid NOT NULL,
    task_order integer NOT NULL,
    kind character varying(20) NOT NULL,
    label text NOT NULL,
    step_ref integer,
    depends_on integer[],
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    completed_by character varying(10),
    completed_at timestamp with time zone,
    replan_generation integer DEFAULT 0 NOT NULL,
    payload jsonb
);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN session_id SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN task_order SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN kind SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN label SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN step_ref SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN depends_on SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN status SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN completed_by SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN completed_at SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN replan_generation SET (pg_attver=39010736);
ALTER TABLE ONLY public.session_tasks ALTER COLUMN payload SET (pg_attver=39010736);

ALTER TABLE ONLY public.session_tasks FORCE ROW LEVEL SECURITY;


--
-- Name: session_timers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_timers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    label text NOT NULL,
    duration_s integer NOT NULL,
    fires_at timestamp with time zone,
    state character varying(10) DEFAULT 'running'::character varying NOT NULL
);
ALTER TABLE ONLY public.session_timers ALTER COLUMN id SET (pg_attver=39033184);
ALTER TABLE ONLY public.session_timers ALTER COLUMN session_id SET (pg_attver=39033184);
ALTER TABLE ONLY public.session_timers ALTER COLUMN label SET (pg_attver=39033184);
ALTER TABLE ONLY public.session_timers ALTER COLUMN duration_s SET (pg_attver=39033184);
ALTER TABLE ONLY public.session_timers ALTER COLUMN fires_at SET (pg_attver=39033184);
ALTER TABLE ONLY public.session_timers ALTER COLUMN state SET (pg_attver=39033184);

ALTER TABLE ONLY public.session_timers FORCE ROW LEVEL SECURITY;


--
-- Name: share_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.share_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipe_id uuid NOT NULL,
    token_hash bytea NOT NULL,
    permission character varying(20) NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_by uuid NOT NULL,
    view_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    preview_blob text,
    preview_key_salt bytea
);
ALTER TABLE ONLY public.share_links ALTER COLUMN id SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN recipe_id SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN token_hash SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN permission SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN expires_at SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN revoked_at SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN created_by SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN view_count SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN created_at SET (pg_attver=46283712);
ALTER TABLE ONLY public.share_links ALTER COLUMN preview_blob SET (pg_attver=48372440);
ALTER TABLE ONLY public.share_links ALTER COLUMN preview_key_salt SET (pg_attver=48373312);

ALTER TABLE ONLY public.share_links FORCE ROW LEVEL SECURITY;


--
-- Name: shopping_cart_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shopping_cart_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    name text NOT NULL,
    ingredient_id uuid,
    quantity numeric NOT NULL,
    unit text NOT NULL,
    unit_price_minor integer,
    available boolean DEFAULT true NOT NULL,
    substitution_of text,
    quotes jsonb
);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN id SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN cart_id SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN name SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN ingredient_id SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN quantity SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN unit SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN unit_price_minor SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN available SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN substitution_of SET (pg_attver=39252544);
ALTER TABLE ONLY public.shopping_cart_items ALTER COLUMN quotes SET (pg_attver=48611864);

ALTER TABLE ONLY public.shopping_cart_items FORCE ROW LEVEL SECURITY;


--
-- Name: COLUMN shopping_cart_items.quotes; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.shopping_cart_items.quotes IS 'Per-platform quotes for this line: [{platform,title,priceInr,available,deepLink?}]. NULL means not fetched yet.';


--
-- Name: shopping_carts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.shopping_carts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid,
    workspace_id uuid,
    agent_run_id uuid,
    provider text,
    state character varying(10) DEFAULT 'draft'::character varying NOT NULL,
    subtotal_minor integer,
    currency character varying(3) DEFAULT 'INR'::character varying NOT NULL,
    price_checked_at timestamp with time zone,
    checkout_deeplink text,
    ondc_order_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN id SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN owner_id SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN workspace_id SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN agent_run_id SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN provider SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN state SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN subtotal_minor SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN currency SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN price_checked_at SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN checkout_deeplink SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN ondc_order_id SET (pg_attver=39276176);
ALTER TABLE ONLY public.shopping_carts ALTER COLUMN created_at SET (pg_attver=39276176);

ALTER TABLE ONLY public.shopping_carts FORCE ROW LEVEL SECURITY;


--
-- Name: subscription_invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscription_invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subscription_id uuid NOT NULL,
    rail text NOT NULL,
    rail_invoice_id text NOT NULL,
    amount_minor integer NOT NULL,
    currency text DEFAULT 'INR'::text NOT NULL,
    status text NOT NULL,
    invoice_url text,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    gst_invoice text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN id SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN subscription_id SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN rail SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN rail_invoice_id SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN amount_minor SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN currency SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN status SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN invoice_url SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN period_start SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN period_end SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN gst_invoice SET (pg_attver=47795944);
ALTER TABLE ONLY public.subscription_invoices ALTER COLUMN created_at SET (pg_attver=47795944);

ALTER TABLE ONLY public.subscription_invoices FORCE ROW LEVEL SECURITY;


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    workspace_id uuid,
    plan_tier character varying(20) NOT NULL,
    rail character varying(20) NOT NULL,
    rail_customer_id text,
    rail_subscription_id text,
    status character varying(10) NOT NULL,
    term character varying(10) NOT NULL,
    current_period_end timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    grace_period_ends_at timestamp with time zone,
    grace_reminder_sent_at timestamp with time zone
);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN id SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN user_id SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN workspace_id SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN plan_tier SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN rail SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN rail_customer_id SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN rail_subscription_id SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN status SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN term SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN current_period_end SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN created_at SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN updated_at SET (pg_attver=46180496);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN cancel_at_period_end SET (pg_attver=48854512);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN grace_period_ends_at SET (pg_attver=48863560);
ALTER TABLE ONLY public.subscriptions ALTER COLUMN grace_reminder_sent_at SET (pg_attver=48864024);

ALTER TABLE ONLY public.subscriptions FORCE ROW LEVEL SECURITY;


--
-- Name: substitution_votes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.substitution_votes (
    substitution_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.substitution_votes ALTER COLUMN substitution_id SET (pg_attver=46765264);
ALTER TABLE ONLY public.substitution_votes ALTER COLUMN user_id SET (pg_attver=46765264);
ALTER TABLE ONLY public.substitution_votes ALTER COLUMN created_at SET (pg_attver=46765264);

ALTER TABLE ONLY public.substitution_votes FORCE ROW LEVEL SECURITY;


--
-- Name: substitutions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.substitutions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    from_key text NOT NULL,
    to_key text NOT NULL,
    ratio_text text,
    technique_delta text,
    flavor_note text,
    source character varying(12) DEFAULT 'community'::character varying NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    use_count integer DEFAULT 0 NOT NULL,
    upvotes integer DEFAULT 0 NOT NULL,
    submitted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.substitutions ALTER COLUMN id SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN from_key SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN to_key SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN ratio_text SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN technique_delta SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN flavor_note SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN source SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN status SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN use_count SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN upvotes SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN submitted_by SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN created_at SET (pg_attver=46773960);
ALTER TABLE ONLY public.substitutions ALTER COLUMN updated_at SET (pg_attver=46773960);

ALTER TABLE ONLY public.substitutions FORCE ROW LEVEL SECURITY;


--
-- Name: team_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    created_by uuid NOT NULL,
    assigned_to uuid,
    title text NOT NULL,
    description text,
    kind character varying(20) DEFAULT 'prep'::character varying NOT NULL,
    priority character varying(10) DEFAULT 'normal'::character varying NOT NULL,
    status character varying(20) DEFAULT 'todo'::character varying NOT NULL,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    source_run_id uuid,
    payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN id SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN workspace_id SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN created_by SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN assigned_to SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN title SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN description SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN kind SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN priority SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN status SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN due_at SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN completed_at SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN source_run_id SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN payload SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN created_at SET (pg_attver=49604264);
ALTER TABLE ONLY public.team_tasks ALTER COLUMN updated_at SET (pg_attver=49604264);


--
-- Name: technique_stats; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.technique_stats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    recipe_id uuid NOT NULL,
    times_cooked integer DEFAULT 0 NOT NULL,
    total_sessions integer DEFAULT 0 NOT NULL,
    avg_session_seconds numeric,
    per_task_durations jsonb,
    substitution_count integer DEFAULT 0 NOT NULL,
    vision_on_path_rate numeric,
    avg_rating numeric,
    last_cooked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN id SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN user_id SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN recipe_id SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN times_cooked SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN total_sessions SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN avg_session_seconds SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN per_task_durations SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN substitution_count SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN vision_on_path_rate SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN avg_rating SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN last_cooked_at SET (pg_attver=46703992);
ALTER TABLE ONLY public.technique_stats ALTER COLUMN updated_at SET (pg_attver=46703992);

ALTER TABLE ONLY public.technique_stats FORCE ROW LEVEL SECURITY;


--
-- Name: usage_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usage_counters (
    user_id uuid NOT NULL,
    workspace_id uuid,
    period_start timestamp with time zone NOT NULL,
    period_kind character varying(10) NOT NULL,
    imports_count integer DEFAULT 0 NOT NULL,
    voice_notes_count integer DEFAULT 0 NOT NULL,
    chat_msgs_count integer DEFAULT 0 NOT NULL,
    partner_minutes_used numeric DEFAULT '0'::numeric NOT NULL,
    agent_runs jsonb DEFAULT '{}'::jsonb NOT NULL,
    shopping_drafts_count integer DEFAULT 0 NOT NULL,
    addon_minutes_balance numeric DEFAULT '0'::numeric NOT NULL,
    extra jsonb,
    substitution_lookups_count integer DEFAULT 0 NOT NULL,
    heirloom_count integer DEFAULT 0 NOT NULL
);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN user_id SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN workspace_id SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN period_start SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN period_kind SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN imports_count SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN voice_notes_count SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN chat_msgs_count SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN partner_minutes_used SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN agent_runs SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN shopping_drafts_count SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN addon_minutes_balance SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN extra SET (pg_attver=46206488);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN substitution_lookups_count SET (pg_attver=47048616);
ALTER TABLE ONLY public.usage_counters ALTER COLUMN heirloom_count SET (pg_attver=47051272);

ALTER TABLE ONLY public.usage_counters FORCE ROW LEVEL SECURITY;


--
-- Name: COLUMN usage_counters.extra; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.usage_counters.extra IS 'Ad-hoc plan balances. extraWorkspaces: integer, decremented when a workspace is created on a plan without canCreateWorkspace.';


--
-- Name: user_blocks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_blocks (
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.user_blocks ALTER COLUMN blocker_id SET (pg_attver=47925392);
ALTER TABLE ONLY public.user_blocks ALTER COLUMN blocked_id SET (pg_attver=47925392);
ALTER TABLE ONLY public.user_blocks ALTER COLUMN created_at SET (pg_attver=47925392);

ALTER TABLE ONLY public.user_blocks FORCE ROW LEVEL SECURITY;


--
-- Name: user_key_backups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_key_backups (
    user_id uuid NOT NULL,
    salt bytea NOT NULL,
    wrapped_umk bytea NOT NULL,
    wrapped_identity_privkey bytea NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    dek_wrapped_b64 text,
    verify_tag text
);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN user_id SET (pg_attver=46311656);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN salt SET (pg_attver=46311656);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN wrapped_umk SET (pg_attver=46311656);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN wrapped_identity_privkey SET (pg_attver=46311656);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN version SET (pg_attver=46311656);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN dek_wrapped_b64 SET (pg_attver=48374616);
ALTER TABLE ONLY public.user_key_backups ALTER COLUMN verify_tag SET (pg_attver=49433928);

ALTER TABLE ONLY public.user_key_backups FORCE ROW LEVEL SECURITY;


--
-- Name: user_public_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_public_keys (
    user_id uuid NOT NULL,
    box_pubkey bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.user_public_keys ALTER COLUMN user_id SET (pg_attver=46336376);
ALTER TABLE ONLY public.user_public_keys ALTER COLUMN box_pubkey SET (pg_attver=46336376);
ALTER TABLE ONLY public.user_public_keys ALTER COLUMN created_at SET (pg_attver=46336376);

ALTER TABLE ONLY public.user_public_keys FORCE ROW LEVEL SECURITY;


--
-- Name: user_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_settings (
    user_id uuid NOT NULL,
    ui_locale text DEFAULT 'en'::text NOT NULL,
    ai_voice_locale text DEFAULT 'en'::text NOT NULL,
    units text DEFAULT 'metric'::text NOT NULL,
    dietary_prefs jsonb DEFAULT '[]'::jsonb NOT NULL,
    skill_level text DEFAULT 'beginner'::text NOT NULL,
    expiry_warning_days integer DEFAULT 3 NOT NULL,
    memory_toggles jsonb DEFAULT '{"preferences": true, "cook_history": true, "session_summaries": true}'::jsonb NOT NULL,
    dark_mode text DEFAULT 'auto'::text NOT NULL,
    partner_mode_sheet_seen boolean DEFAULT false NOT NULL,
    last_frame_mode character varying(16)
);
ALTER TABLE ONLY public.user_settings ALTER COLUMN user_id SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN ui_locale SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN ai_voice_locale SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN units SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN dietary_prefs SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN skill_level SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN expiry_warning_days SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN memory_toggles SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN dark_mode SET (pg_attver=38658008);
ALTER TABLE ONLY public.user_settings ALTER COLUMN partner_mode_sheet_seen SET (pg_attver=48871736);
ALTER TABLE ONLY public.user_settings ALTER COLUMN last_frame_mode SET (pg_attver=48873928);

ALTER TABLE ONLY public.user_settings FORCE ROW LEVEL SECURITY;


--
-- Name: voice_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voice_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    purpose character varying(20) NOT NULL,
    r2_key text NOT NULL,
    transcript text,
    locale text,
    stt_provider text,
    duration_s numeric,
    recipe_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN id SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN owner_id SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN purpose SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN r2_key SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN transcript SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN locale SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN stt_provider SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN duration_s SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN recipe_id SET (pg_attver=39055248);
ALTER TABLE ONLY public.voice_notes ALTER COLUMN created_at SET (pg_attver=39055248);

ALTER TABLE ONLY public.voice_notes FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN id SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN workspace_id SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN actor_id SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN action SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN target SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN ip SET (pg_attver=39309224);
ALTER TABLE ONLY public.workspace_audit_log ALTER COLUMN created_at SET (pg_attver=39309224);

ALTER TABLE ONLY public.workspace_audit_log FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned (
    id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
)
PARTITION BY RANGE (created_at);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN id SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN workspace_id SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN actor_id SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN action SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN target SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN ip SET (pg_attver=47851008);
ALTER TABLE ONLY public.workspace_audit_log_partitioned ALTER COLUMN created_at SET (pg_attver=47851008);

ALTER TABLE ONLY public.workspace_audit_log_partitioned FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_default; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_default (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN id SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN workspace_id SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN actor_id SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN action SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN target SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN ip SET (pg_attver=47861568);
ALTER TABLE ONLY public.workspace_audit_log_default ALTER COLUMN created_at SET (pg_attver=47861568);

ALTER TABLE ONLY public.workspace_audit_log_default FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2026_11; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2026_11 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN id SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN workspace_id SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN actor_id SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN action SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN target SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN ip SET (pg_attver=47954104);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 ALTER COLUMN created_at SET (pg_attver=47954104);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_11 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2026_12; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2026_12 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN id SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN workspace_id SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN actor_id SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN action SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN target SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN ip SET (pg_attver=47971248);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 ALTER COLUMN created_at SET (pg_attver=47971248);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2026_12 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_01; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_01 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN id SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN workspace_id SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN actor_id SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN action SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN target SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN ip SET (pg_attver=47988520);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 ALTER COLUMN created_at SET (pg_attver=47988520);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_01 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_02; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_02 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN id SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN workspace_id SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN actor_id SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN action SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN target SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN ip SET (pg_attver=48006872);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 ALTER COLUMN created_at SET (pg_attver=48006872);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_02 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_03; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_03 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN id SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN workspace_id SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN actor_id SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN action SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN target SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN ip SET (pg_attver=48024368);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 ALTER COLUMN created_at SET (pg_attver=48024368);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_03 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_04; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_04 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN id SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN workspace_id SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN actor_id SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN action SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN target SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN ip SET (pg_attver=48042200);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 ALTER COLUMN created_at SET (pg_attver=48042200);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_04 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_05; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_05 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN id SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN workspace_id SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN actor_id SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN action SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN target SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN ip SET (pg_attver=48059536);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 ALTER COLUMN created_at SET (pg_attver=48059536);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_05 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_06; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_06 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN id SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN workspace_id SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN actor_id SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN action SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN target SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN ip SET (pg_attver=48081616);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 ALTER COLUMN created_at SET (pg_attver=48081616);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_06 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_07; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_07 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN id SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN workspace_id SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN actor_id SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN action SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN target SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN ip SET (pg_attver=48098688);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 ALTER COLUMN created_at SET (pg_attver=48098688);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_07 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_08; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_08 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN id SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN workspace_id SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN actor_id SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN action SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN target SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN ip SET (pg_attver=48115720);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 ALTER COLUMN created_at SET (pg_attver=48115720);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_08 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_09; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_09 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN id SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN workspace_id SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN actor_id SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN action SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN target SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN ip SET (pg_attver=48136736);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 ALTER COLUMN created_at SET (pg_attver=48136736);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_09 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_10; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_10 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN id SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN workspace_id SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN actor_id SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN action SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN target SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN ip SET (pg_attver=48156024);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 ALTER COLUMN created_at SET (pg_attver=48156024);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_10 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_11; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_11 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN id SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN workspace_id SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN actor_id SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN action SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN target SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN ip SET (pg_attver=48176856);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 ALTER COLUMN created_at SET (pg_attver=48176856);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_11 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2027_12; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2027_12 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN id SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN workspace_id SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN actor_id SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN action SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN target SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN ip SET (pg_attver=48194032);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 ALTER COLUMN created_at SET (pg_attver=48194032);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2027_12 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_partitioned_2028_01; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_audit_log_partitioned_2028_01 (
    id uuid CONSTRAINT workspace_audit_log_partitioned_id_not_null NOT NULL,
    workspace_id uuid CONSTRAINT workspace_audit_log_partitioned_workspace_id_not_null NOT NULL,
    actor_id uuid,
    action text CONSTRAINT workspace_audit_log_partitioned_action_not_null NOT NULL,
    target jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() CONSTRAINT workspace_audit_log_partitioned_created_at_not_null NOT NULL
);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN id SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN workspace_id SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN actor_id SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN action SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN target SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN ip SET (pg_attver=48211112);
ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 ALTER COLUMN created_at SET (pg_attver=48211112);

ALTER TABLE ONLY public.workspace_audit_log_partitioned_2028_01 FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_dek_envelopes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_dek_envelopes (
    workspace_id uuid NOT NULL,
    principal_id uuid NOT NULL,
    wrapped_dek text NOT NULL,
    algorithm text DEFAULT 'xchacha20poly1305+curve25519box'::text NOT NULL,
    key_epoch integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN workspace_id SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN principal_id SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN wrapped_dek SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN algorithm SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN key_epoch SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN created_at SET (pg_attver=47661688);
ALTER TABLE ONLY public.workspace_dek_envelopes ALTER COLUMN updated_at SET (pg_attver=47661688);

ALTER TABLE ONLY public.workspace_dek_envelopes FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    email public.citext NOT NULL,
    invited_by uuid NOT NULL,
    role_key text DEFAULT 'member'::text NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    token_hash text,
    expires_at timestamp with time zone NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN id SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN workspace_id SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN email SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN invited_by SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN role_key SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN status SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN token_hash SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN expires_at SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN resolved_at SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN resolved_by SET (pg_attver=45795496);
ALTER TABLE ONLY public.workspace_invites ALTER COLUMN created_at SET (pg_attver=45795496);

ALTER TABLE ONLY public.workspace_invites FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_join_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_join_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    requester_id uuid NOT NULL,
    message text,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN id SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN workspace_id SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN requester_id SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN message SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN status SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN resolved_by SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN resolved_at SET (pg_attver=45824560);
ALTER TABLE ONLY public.workspace_join_requests ALTER COLUMN created_at SET (pg_attver=45824560);

ALTER TABLE ONLY public.workspace_join_requests FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_key_rotation_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_key_rotation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    from_epoch integer NOT NULL,
    to_epoch integer NOT NULL,
    rewrapped_count integer NOT NULL,
    failed_count integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN id SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN workspace_id SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN actor_id SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN from_epoch SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN to_epoch SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN rewrapped_count SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN failed_count SET (pg_attver=47688712);
ALTER TABLE ONLY public.workspace_key_rotation_log ALTER COLUMN created_at SET (pg_attver=47688712);

ALTER TABLE ONLY public.workspace_key_rotation_log FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_members (
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_key text DEFAULT 'member'::text NOT NULL,
    invited_by uuid,
    joined_via character varying(20) DEFAULT 'invite'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN workspace_id SET (pg_attver=45848272);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN user_id SET (pg_attver=45848272);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN role_key SET (pg_attver=45848272);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN invited_by SET (pg_attver=45848272);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN joined_via SET (pg_attver=45848272);
ALTER TABLE ONLY public.workspace_members ALTER COLUMN created_at SET (pg_attver=45848272);

ALTER TABLE ONLY public.workspace_members FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_roles (
    workspace_id uuid NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    permissions text[] DEFAULT '{}'::text[] NOT NULL,
    is_builtin boolean DEFAULT false NOT NULL
);
ALTER TABLE ONLY public.workspace_roles ALTER COLUMN workspace_id SET (pg_attver=45868016);
ALTER TABLE ONLY public.workspace_roles ALTER COLUMN key SET (pg_attver=45868016);
ALTER TABLE ONLY public.workspace_roles ALTER COLUMN name SET (pg_attver=45868016);
ALTER TABLE ONLY public.workspace_roles ALTER COLUMN permissions SET (pg_attver=45868016);
ALTER TABLE ONLY public.workspace_roles ALTER COLUMN is_builtin SET (pg_attver=45868016);

ALTER TABLE ONLY public.workspace_roles FORCE ROW LEVEL SECURITY;


--
-- Name: workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    type character varying(20) NOT NULL,
    avatar_url text,
    owner_id uuid NOT NULL,
    seats_included integer DEFAULT 2 NOT NULL,
    plan_tier character varying(20) DEFAULT 'free'::character varying NOT NULL,
    searchable boolean DEFAULT true NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vault_key_epoch integer DEFAULT 1 NOT NULL,
    audit_retention_days integer,
    CONSTRAINT workspaces_audit_retention_days_check CHECK (((audit_retention_days IS NULL) OR (audit_retention_days = ANY (ARRAY[365, 730, 1825, 2555]))))
);
ALTER TABLE ONLY public.workspaces ALTER COLUMN id SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN name SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN type SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN avatar_url SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN owner_id SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN seats_included SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN plan_tier SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN searchable SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN deleted_at SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN created_at SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN updated_at SET (pg_attver=45886416);
ALTER TABLE ONLY public.workspaces ALTER COLUMN vault_key_epoch SET (pg_attver=48368072);
ALTER TABLE ONLY public.workspaces ALTER COLUMN audit_retention_days SET (pg_attver=48398936);

ALTER TABLE ONLY public.workspaces FORCE ROW LEVEL SECURITY;


--
-- Name: workspace_audit_log_default; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_default DEFAULT;


--
-- Name: workspace_audit_log_partitioned_2026_11; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2026_11 FOR VALUES FROM ('2026-11-01 00:00:00+00') TO ('2026-12-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2026_12; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2026_12 FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_01; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_01 FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_02; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_02 FOR VALUES FROM ('2027-02-01 00:00:00+00') TO ('2027-03-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_03; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_03 FOR VALUES FROM ('2027-03-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_04; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_04 FOR VALUES FROM ('2027-04-01 00:00:00+00') TO ('2027-05-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_05; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_05 FOR VALUES FROM ('2027-05-01 00:00:00+00') TO ('2027-06-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_06; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_06 FOR VALUES FROM ('2027-06-01 00:00:00+00') TO ('2027-07-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_07; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_07 FOR VALUES FROM ('2027-07-01 00:00:00+00') TO ('2027-08-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_08; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_08 FOR VALUES FROM ('2027-08-01 00:00:00+00') TO ('2027-09-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_09; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_09 FOR VALUES FROM ('2027-09-01 00:00:00+00') TO ('2027-10-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_10; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_10 FOR VALUES FROM ('2027-10-01 00:00:00+00') TO ('2027-11-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_11; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_11 FOR VALUES FROM ('2027-11-01 00:00:00+00') TO ('2027-12-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2027_12; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2027_12 FOR VALUES FROM ('2027-12-01 00:00:00+00') TO ('2028-01-01 00:00:00+00');


--
-- Name: workspace_audit_log_partitioned_2028_01; Type: TABLE ATTACH; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log_partitioned ATTACH PARTITION public.workspace_audit_log_partitioned_2028_01 FOR VALUES FROM ('2028-01-01 00:00:00+00') TO ('2028-02-01 00:00:00+00');


--
-- Name: __drizzle_migrations id; Type: DEFAULT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations ALTER COLUMN id SET DEFAULT nextval('drizzle.__drizzle_migrations_id_seq'::regclass);


--
-- Name: __drizzle_migrations __drizzle_migrations_pkey; Type: CONSTRAINT; Schema: drizzle; Owner: -
--

ALTER TABLE ONLY drizzle.__drizzle_migrations
    ADD CONSTRAINT __drizzle_migrations_pkey PRIMARY KEY (id);


--
-- Name: account account_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);


--
-- Name: invitation invitation_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.invitation
    ADD CONSTRAINT invitation_pkey PRIMARY KEY (id);


--
-- Name: jwks jwks_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.jwks
    ADD CONSTRAINT jwks_pkey PRIMARY KEY (id);


--
-- Name: member member_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.member
    ADD CONSTRAINT member_pkey PRIMARY KEY (id);


--
-- Name: organization organization_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.organization
    ADD CONSTRAINT organization_pkey PRIMARY KEY (id);


--
-- Name: organization organization_slug_key; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.organization
    ADD CONSTRAINT organization_slug_key UNIQUE (slug);


--
-- Name: project_config project_config_endpoint_id_key; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.project_config
    ADD CONSTRAINT project_config_endpoint_id_key UNIQUE (endpoint_id);


--
-- Name: project_config project_config_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.project_config
    ADD CONSTRAINT project_config_pkey PRIMARY KEY (id);


--
-- Name: session session_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);


--
-- Name: session session_token_key; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.session
    ADD CONSTRAINT session_token_key UNIQUE (token);


--
-- Name: user user_email_key; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth."user"
    ADD CONSTRAINT user_email_key UNIQUE (email);


--
-- Name: user user_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth."user"
    ADD CONSTRAINT user_pkey PRIMARY KEY (id);


--
-- Name: verification verification_pkey; Type: CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.verification
    ADD CONSTRAINT verification_pkey PRIMARY KEY (id);


--
-- Name: addon_purchases addon_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addon_purchases
    ADD CONSTRAINT addon_purchases_pkey PRIMARY KEY (id);


--
-- Name: agent_runs agent_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_runs
    ADD CONSTRAINT agent_runs_pkey PRIMARY KEY (id);


--
-- Name: ai_chat_messages ai_chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_chat_messages
    ADD CONSTRAINT ai_chat_messages_pkey PRIMARY KEY (id);


--
-- Name: ai_chats ai_chats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_chats
    ADD CONSTRAINT ai_chats_pkey PRIMARY KEY (id);


--
-- Name: ai_proposals ai_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_proposals
    ADD CONSTRAINT ai_proposals_pkey PRIMARY KEY (id);


--
-- Name: autobuy_settings autobuy_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.autobuy_settings
    ADD CONSTRAINT autobuy_settings_pkey PRIMARY KEY (user_id);


--
-- Name: billing_events billing_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_events
    ADD CONSTRAINT billing_events_pkey PRIMARY KEY (id);


--
-- Name: billing_events billing_events_rail_event_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_events
    ADD CONSTRAINT billing_events_rail_event_id_unique UNIQUE (rail_event_id);


--
-- Name: budget_entries budget_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.budget_entries
    ADD CONSTRAINT budget_entries_pkey PRIMARY KEY (id);


--
-- Name: budget_settings budget_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.budget_settings
    ADD CONSTRAINT budget_settings_pkey PRIMARY KEY (user_id);


--
-- Name: calendar_entries calendar_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_entries
    ADD CONSTRAINT calendar_entries_pkey PRIMARY KEY (id);


--
-- Name: calendar_exceptions calendar_exceptions_entry_id_occurrence_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_exceptions
    ADD CONSTRAINT calendar_exceptions_entry_id_occurrence_date_key UNIQUE (entry_id, occurrence_date);


--
-- Name: calendar_exceptions calendar_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_exceptions
    ADD CONSTRAINT calendar_exceptions_pkey PRIMARY KEY (id);


--
-- Name: calendar_reminders calendar_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_reminders
    ADD CONSTRAINT calendar_reminders_pkey PRIMARY KEY (id);


--
-- Name: cert_pins cert_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cert_pins
    ADD CONSTRAINT cert_pins_pkey PRIMARY KEY (id);


--
-- Name: channel_bans channel_bans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_bans
    ADD CONSTRAINT channel_bans_pkey PRIMARY KEY (channel_id, user_id);


--
-- Name: channels channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (id);


--
-- Name: channels channels_slug_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_slug_unique UNIQUE (slug);


--
-- Name: co_edit_proposals co_edit_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.co_edit_proposals
    ADD CONSTRAINT co_edit_proposals_pkey PRIMARY KEY (id);


--
-- Name: collections collections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collections
    ADD CONSTRAINT collections_pkey PRIMARY KEY (id);


--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);


--
-- Name: cook_along_events cook_along_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_along_events
    ADD CONSTRAINT cook_along_events_pkey PRIMARY KEY (id);


--
-- Name: cook_together_messages cook_together_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_messages
    ADD CONSTRAINT cook_together_messages_pkey PRIMARY KEY (id);


--
-- Name: cook_together_participants cook_together_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_participants
    ADD CONSTRAINT cook_together_participants_pkey PRIMARY KEY (id);


--
-- Name: cook_together_participants cook_together_participants_session_id_guest_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_participants
    ADD CONSTRAINT cook_together_participants_session_id_guest_token_hash_key UNIQUE (session_id, guest_token_hash);


--
-- Name: cook_together_participants cook_together_participants_session_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_participants
    ADD CONSTRAINT cook_together_participants_session_id_user_id_key UNIQUE (session_id, user_id);


--
-- Name: cook_together_sessions cook_together_sessions_join_code_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_sessions
    ADD CONSTRAINT cook_together_sessions_join_code_unique UNIQUE (join_code);


--
-- Name: cook_together_sessions cook_together_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_sessions
    ADD CONSTRAINT cook_together_sessions_pkey PRIMARY KEY (id);


--
-- Name: creator_earnings creator_earnings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_earnings
    ADD CONSTRAINT creator_earnings_pkey PRIMARY KEY (id);


--
-- Name: creator_earnings creator_earnings_purchase_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_earnings
    ADD CONSTRAINT creator_earnings_purchase_id_unique UNIQUE (purchase_id);


--
-- Name: creator_products creator_products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_products
    ADD CONSTRAINT creator_products_pkey PRIMARY KEY (id);


--
-- Name: creator_profiles creator_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_profiles
    ADD CONSTRAINT creator_profiles_pkey PRIMARY KEY (id);


--
-- Name: creator_profiles creator_profiles_user_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_profiles
    ADD CONSTRAINT creator_profiles_user_id_unique UNIQUE (user_id);


--
-- Name: creator_purchases creator_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_purchases
    ADD CONSTRAINT creator_purchases_pkey PRIMARY KEY (id);


--
-- Name: creator_purchases creator_purchases_provider_order_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_purchases
    ADD CONSTRAINT creator_purchases_provider_order_id_unique UNIQUE (provider_order_id);


--
-- Name: devices devices_expo_push_token_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_expo_push_token_unique UNIQUE (expo_push_token);


--
-- Name: devices devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_pkey PRIMARY KEY (id);


--
-- Name: dietary_profiles dietary_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dietary_profiles
    ADD CONSTRAINT dietary_profiles_pkey PRIMARY KEY (id);


--
-- Name: dish_cost_snapshots dish_cost_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_cost_snapshots
    ADD CONSTRAINT dish_cost_snapshots_pkey PRIMARY KEY (id);


--
-- Name: eval_history eval_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.eval_history
    ADD CONSTRAINT eval_history_pkey PRIMARY KEY (id);


--
-- Name: follows follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (follower_id, followee_id);


--
-- Name: heirloom_recordings heirloom_recordings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.heirloom_recordings
    ADD CONSTRAINT heirloom_recordings_pkey PRIMARY KEY (id);


--
-- Name: imports imports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.imports
    ADD CONSTRAINT imports_pkey PRIMARY KEY (id);


--
-- Name: inbox_items inbox_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inbox_items
    ADD CONSTRAINT inbox_items_pkey PRIMARY KEY (id);


--
-- Name: ingredients ingredients_canonical_key_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_canonical_key_unique UNIQUE (canonical_key);


--
-- Name: ingredients ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_pkey PRIMARY KEY (id);


--
-- Name: linked_accounts linked_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.linked_accounts
    ADD CONSTRAINT linked_accounts_pkey PRIMARY KEY (id);


--
-- Name: memories memories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: ondc_bap_configs ondc_bap_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ondc_bap_configs
    ADD CONSTRAINT ondc_bap_configs_pkey PRIMARY KEY (id);


--
-- Name: ondc_bap_configs ondc_bap_configs_subscriber_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ondc_bap_configs
    ADD CONSTRAINT ondc_bap_configs_subscriber_id_key UNIQUE (subscriber_id);


--
-- Name: organization_outlets organization_outlets_workspace_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_outlets
    ADD CONSTRAINT organization_outlets_workspace_id_unique UNIQUE (workspace_id);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: pantry_items pantry_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pantry_items
    ADD CONSTRAINT pantry_items_pkey PRIMARY KEY (id);


--
-- Name: pantry_transactions pantry_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pantry_transactions
    ADD CONSTRAINT pantry_transactions_pkey PRIMARY KEY (id);


--
-- Name: partner_sessions partner_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.partner_sessions
    ADD CONSTRAINT partner_sessions_pkey PRIMARY KEY (id);


--
-- Name: plans plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (tier);


--
-- Name: posts posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: provider_connections provider_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_connections
    ADD CONSTRAINT provider_connections_pkey PRIMARY KEY (id);


--
-- Name: provider_consents provider_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_consents
    ADD CONSTRAINT provider_consents_pkey PRIMARY KEY (id);


--
-- Name: provider_syncs provider_syncs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_syncs
    ADD CONSTRAINT provider_syncs_pkey PRIMARY KEY (id);


--
-- Name: recipe_media recipe_media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_media
    ADD CONSTRAINT recipe_media_pkey PRIMARY KEY (id);


--
-- Name: recipe_vault_archives recipe_vault_archives_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_vault_archives
    ADD CONSTRAINT recipe_vault_archives_pkey PRIMARY KEY (recipe_id);


--
-- Name: recipes recipes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT recipes_pkey PRIMARY KEY (id);


--
-- Name: recipes recipes_tags_count_guard; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.recipes
    ADD CONSTRAINT recipes_tags_count_guard CHECK (((tags IS NULL) OR (COALESCE(array_length(tags, 1), 0) <= 20))) NOT VALID;


--
-- Name: recipes recipes_tags_total_len_guard; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.recipes
    ADD CONSTRAINT recipes_tags_total_len_guard CHECK (((tags IS NULL) OR (length(array_to_string(tags, ''::text)) <= 1200))) NOT VALID;


--
-- Name: reports reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_pkey PRIMARY KEY (id);


--
-- Name: saml_configurations saml_configurations_org_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saml_configurations
    ADD CONSTRAINT saml_configurations_org_key UNIQUE (org);


--
-- Name: saml_configurations saml_configurations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.saml_configurations
    ADD CONSTRAINT saml_configurations_pkey PRIMARY KEY (id);


--
-- Name: savings_snapshots savings_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.savings_snapshots
    ADD CONSTRAINT savings_snapshots_pkey PRIMARY KEY (id);


--
-- Name: session_compliance session_compliance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_pkey PRIMARY KEY (id);


--
-- Name: session_compliance session_compliance_session_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_session_id_unique UNIQUE (session_id);


--
-- Name: session_events session_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_events
    ADD CONSTRAINT session_events_pkey PRIMARY KEY (id);


--
-- Name: session_timers session_timers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_timers
    ADD CONSTRAINT session_timers_pkey PRIMARY KEY (id);


--
-- Name: share_links share_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_pkey PRIMARY KEY (id);


--
-- Name: share_links share_links_token_hash_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_token_hash_unique UNIQUE (token_hash);


--
-- Name: shopping_cart_items shopping_cart_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_pkey PRIMARY KEY (id);


--
-- Name: shopping_cart_items shopping_cart_items_quotes_shape_guard; Type: CHECK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_quotes_shape_guard CHECK (((quotes IS NULL) OR (jsonb_typeof(quotes) = 'array'::text))) NOT VALID;


--
-- Name: shopping_carts shopping_carts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_carts
    ADD CONSTRAINT shopping_carts_pkey PRIMARY KEY (id);


--
-- Name: subscription_invoices subscription_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_invoices
    ADD CONSTRAINT subscription_invoices_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: substitutions substitutions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.substitutions
    ADD CONSTRAINT substitutions_pkey PRIMARY KEY (id);


--
-- Name: team_tasks team_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_pkey PRIMARY KEY (id);


--
-- Name: technique_stats technique_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.technique_stats
    ADD CONSTRAINT technique_stats_pkey PRIMARY KEY (id);


--
-- Name: user_blocks user_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_pkey PRIMARY KEY (blocker_id, blocked_id);


--
-- Name: user_key_backups user_key_backups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_key_backups
    ADD CONSTRAINT user_key_backups_pkey PRIMARY KEY (user_id);


--
-- Name: user_public_keys user_public_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_public_keys
    ADD CONSTRAINT user_public_keys_pkey PRIMARY KEY (user_id);


--
-- Name: user_settings user_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_pkey PRIMARY KEY (user_id);


--
-- Name: voice_notes voice_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_notes
    ADD CONSTRAINT voice_notes_pkey PRIMARY KEY (id);


--
-- Name: workspace_audit_log workspace_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log
    ADD CONSTRAINT workspace_audit_log_pkey PRIMARY KEY (id);


--
-- Name: workspace_dek_envelopes workspace_dek_envelopes_workspace_id_principal_id_pk; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_dek_envelopes
    ADD CONSTRAINT workspace_dek_envelopes_workspace_id_principal_id_pk PRIMARY KEY (workspace_id, principal_id);


--
-- Name: workspace_invites workspace_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_pkey PRIMARY KEY (id);


--
-- Name: workspace_join_requests workspace_join_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_pkey PRIMARY KEY (id);


--
-- Name: workspace_key_rotation_log workspace_key_rotation_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_key_rotation_log
    ADD CONSTRAINT workspace_key_rotation_log_pkey PRIMARY KEY (id);


--
-- Name: workspaces workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);


--
-- Name: account_userId_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX "account_userId_idx" ON neon_auth.account USING btree ("userId");


--
-- Name: invitation_email_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX invitation_email_idx ON neon_auth.invitation USING btree (email);


--
-- Name: invitation_organizationId_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX "invitation_organizationId_idx" ON neon_auth.invitation USING btree ("organizationId");


--
-- Name: member_organizationId_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX "member_organizationId_idx" ON neon_auth.member USING btree ("organizationId");


--
-- Name: member_userId_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX "member_userId_idx" ON neon_auth.member USING btree ("userId");


--
-- Name: organization_slug_uidx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE UNIQUE INDEX organization_slug_uidx ON neon_auth.organization USING btree (slug);


--
-- Name: session_userId_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX "session_userId_idx" ON neon_auth.session USING btree ("userId");


--
-- Name: verification_identifier_idx; Type: INDEX; Schema: neon_auth; Owner: -
--

CREATE INDEX verification_identifier_idx ON neon_auth.verification USING btree (identifier);


--
-- Name: addon_purchases_provider_ref_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX addon_purchases_provider_ref_uniq ON public.addon_purchases USING btree (user_id, addon, provider_reference) WHERE (provider_reference IS NOT NULL);


--
-- Name: agent_runs_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_runs_owner_idx ON public.agent_runs USING btree (owner_id, created_at DESC);


--
-- Name: agent_runs_type_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX agent_runs_type_status_idx ON public.agent_runs USING btree (agent_type, status);


--
-- Name: ai_chat_messages_chat_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_chat_messages_chat_idx ON public.ai_chat_messages USING btree (chat_id, created_at);


--
-- Name: budget_entries_owner_spent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX budget_entries_owner_spent_idx ON public.budget_entries USING btree (owner_id, spent_at DESC);


--
-- Name: calendar_entries_owner_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_entries_owner_date_idx ON public.calendar_entries USING btree (owner_id, date);


--
-- Name: calendar_exceptions_entry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX calendar_exceptions_entry_idx ON public.calendar_exceptions USING btree (entry_id);


--
-- Name: cook_together_messages_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cook_together_messages_session_idx ON public.cook_together_messages USING btree (session_id, created_at DESC);


--
-- Name: creator_earnings_purchase_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX creator_earnings_purchase_uniq ON public.creator_earnings USING btree (purchase_id);


--
-- Name: dish_cost_snapshots_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX dish_cost_snapshots_uniq ON public.dish_cost_snapshots USING btree (workspace_id, recipe_id, period_start);


--
-- Name: follows_followee_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX follows_followee_idx ON public.follows USING btree (followee_id);


--
-- Name: imports_owner_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX imports_owner_created_idx ON public.imports USING btree (owner_id, created_at DESC);


--
-- Name: imports_owner_idem_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX imports_owner_idem_idx ON public.imports USING btree (owner_id, idempotency_key);


--
-- Name: imports_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX imports_status_idx ON public.imports USING btree (status);


--
-- Name: inbox_items_user_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inbox_items_user_created_idx ON public.inbox_items USING btree (user_id, created_at DESC);


--
-- Name: inbox_items_user_unread_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inbox_items_user_unread_idx ON public.inbox_items USING btree (user_id) WHERE (read_at IS NULL);


--
-- Name: ingredient_names_name_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredient_names_name_trgm_idx ON public.ingredient_names USING gin (lower(name) public.gin_trgm_ops);


--
-- Name: ingredients_canonical_key_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredients_canonical_key_idx ON public.ingredients USING btree (canonical_key);


--
-- Name: memories_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX memories_expires_idx ON public.memories USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: organization_members_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX organization_members_uniq ON public.organization_members USING btree (org_id, user_id);


--
-- Name: organization_outlets_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX organization_outlets_uniq ON public.organization_outlets USING btree (org_id, workspace_id);


--
-- Name: pantry_items_owner_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pantry_items_owner_expiry_idx ON public.pantry_items USING btree (owner_id, expiry_date);


--
-- Name: pantry_items_owner_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pantry_items_owner_status_idx ON public.pantry_items USING btree (owner_id, status);


--
-- Name: pantry_items_workspace_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pantry_items_workspace_status_idx ON public.pantry_items USING btree (workspace_id, status);


--
-- Name: partner_sessions_owner_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX partner_sessions_owner_idx ON public.partner_sessions USING btree (owner_id, created_at DESC);


--
-- Name: partner_sessions_recipe_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX partner_sessions_recipe_idx ON public.partner_sessions USING btree (recipe_id);


--
-- Name: posts_channel_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX posts_channel_created_idx ON public.posts USING btree (channel_id, created_at DESC);


--
-- Name: profiles_clerk_id_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_clerk_id_unique ON public.profiles USING btree (clerk_id);


--
-- Name: profiles_purge_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_purge_due_idx ON public.profiles USING btree (purge_at) WHERE (purge_at IS NOT NULL);


--
-- Name: provider_connections_owner_provider_uq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX provider_connections_owner_provider_uq ON public.provider_connections USING btree (owner_id, provider);


--
-- Name: recipe_ingredients_ingredient_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipe_ingredients_ingredient_idx ON public.recipe_ingredients USING btree (ingredient_id);


--
-- Name: recipe_key_envelopes_unique_grant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX recipe_key_envelopes_unique_grant ON public.recipe_key_envelopes USING btree (recipe_id, principal_type, principal_id);


--
-- Name: recipes_owner_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipes_owner_created_idx ON public.recipes USING btree (owner_id, created_at DESC);


--
-- Name: recipes_search_tsv_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipes_search_tsv_idx ON public.recipes USING gin (search_tsv);


--
-- Name: recipes_source_url_dedupe_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipes_source_url_dedupe_idx ON public.recipes USING btree (owner_id, source_url) WHERE (source_url IS NOT NULL);


--
-- Name: recipes_title_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipes_title_trgm_idx ON public.recipes USING gin (title public.gin_trgm_ops) WHERE (vault_encrypted = false);


--
-- Name: recipes_workspace_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX recipes_workspace_created_idx ON public.recipes USING btree (workspace_id, created_at DESC);


--
-- Name: savings_snapshots_user_period_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX savings_snapshots_user_period_uniq ON public.savings_snapshots USING btree (user_id, period_start, period_kind);


--
-- Name: session_events_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX session_events_session_idx ON public.session_events USING btree (session_id, created_at);


--
-- Name: session_tasks_session_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX session_tasks_session_status_idx ON public.session_tasks USING btree (session_id, status);


--
-- Name: subscriptions_grace_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscriptions_grace_due_idx ON public.subscriptions USING btree (grace_period_ends_at) WHERE ((status)::text = 'past_due'::text);


--
-- Name: subscriptions_period_end_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX subscriptions_period_end_idx ON public.subscriptions USING btree (current_period_end) WHERE ((status)::text = ANY ((ARRAY['active'::character varying, 'trialing'::character varying])::text[]));


--
-- Name: substitution_votes_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX substitution_votes_uniq ON public.substitution_votes USING btree (substitution_id, user_id);


--
-- Name: substitutions_pair_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX substitutions_pair_uniq ON public.substitutions USING btree (from_key, to_key);


--
-- Name: technique_stats_user_recipe_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX technique_stats_user_recipe_uniq ON public.technique_stats USING btree (user_id, recipe_id);


--
-- Name: user_blocks_blocked_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_blocks_blocked_idx ON public.user_blocks USING btree (blocked_id);


--
-- Name: workspace_audit_log_partitioned_ws_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_ws_created_idx ON ONLY public.workspace_audit_log_partitioned USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_default_workspace_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_default_workspace_id_created_at_idx ON public.workspace_audit_log_default USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_202_workspace_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_202_workspace_id_created_at_idx ON public.workspace_audit_log_partitioned_2026_11 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx1 ON public.workspace_audit_log_partitioned_2026_12 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx2; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx2 ON public.workspace_audit_log_partitioned_2027_01 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx3; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx3 ON public.workspace_audit_log_partitioned_2027_02 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx4; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx4 ON public.workspace_audit_log_partitioned_2027_03 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx5; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx5 ON public.workspace_audit_log_partitioned_2027_04 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx6; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx6 ON public.workspace_audit_log_partitioned_2027_05 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx7; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx7 ON public.workspace_audit_log_partitioned_2027_06 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx8; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx8 ON public.workspace_audit_log_partitioned_2027_07 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx9; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_20_workspace_id_created_at_idx9 ON public.workspace_audit_log_partitioned_2027_08 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx10; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_2_workspace_id_created_at_idx10 ON public.workspace_audit_log_partitioned_2027_09 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx11; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_2_workspace_id_created_at_idx11 ON public.workspace_audit_log_partitioned_2027_10 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx12; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_2_workspace_id_created_at_idx12 ON public.workspace_audit_log_partitioned_2027_11 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx13; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_2_workspace_id_created_at_idx13 ON public.workspace_audit_log_partitioned_2027_12 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx14; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspace_audit_log_partitioned_2_workspace_id_created_at_idx14 ON public.workspace_audit_log_partitioned_2028_01 USING btree (workspace_id, created_at DESC);


--
-- Name: workspace_roles_workspace_id_key_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX workspace_roles_workspace_id_key_uidx ON public.workspace_roles USING btree (workspace_id, key);


--
-- Name: workspaces_audit_retention_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX workspaces_audit_retention_idx ON public.workspaces USING btree (audit_retention_days) WHERE (audit_retention_days IS NOT NULL);


--
-- Name: workspace_audit_log_default_workspace_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_default_workspace_id_created_at_idx;


--
-- Name: workspace_audit_log_partitioned_202_workspace_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_202_workspace_id_created_at_idx;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx1; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx1;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx2; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx2;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx3; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx3;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx4; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx4;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx5; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx5;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx6; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx6;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx7; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx7;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx8; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx8;


--
-- Name: workspace_audit_log_partitioned_20_workspace_id_created_at_idx9; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_20_workspace_id_created_at_idx9;


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx10; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_2_workspace_id_created_at_idx10;


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx11; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_2_workspace_id_created_at_idx11;


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx12; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_2_workspace_id_created_at_idx12;


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx13; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_2_workspace_id_created_at_idx13;


--
-- Name: workspace_audit_log_partitioned_2_workspace_id_created_at_idx14; Type: INDEX ATTACH; Schema: public; Owner: -
--

ALTER INDEX public.workspace_audit_log_partitioned_ws_created_idx ATTACH PARTITION public.workspace_audit_log_partitioned_2_workspace_id_created_at_idx14;


--
-- Name: account account_userId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.account
    ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES neon_auth."user"(id) ON DELETE CASCADE;


--
-- Name: invitation invitation_inviterId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.invitation
    ADD CONSTRAINT "invitation_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES neon_auth."user"(id) ON DELETE CASCADE;


--
-- Name: invitation invitation_organizationId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.invitation
    ADD CONSTRAINT "invitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES neon_auth.organization(id) ON DELETE CASCADE;


--
-- Name: member member_organizationId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.member
    ADD CONSTRAINT "member_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES neon_auth.organization(id) ON DELETE CASCADE;


--
-- Name: member member_userId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.member
    ADD CONSTRAINT "member_userId_fkey" FOREIGN KEY ("userId") REFERENCES neon_auth."user"(id) ON DELETE CASCADE;


--
-- Name: session session_userId_fkey; Type: FK CONSTRAINT; Schema: neon_auth; Owner: -
--

ALTER TABLE ONLY neon_auth.session
    ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES neon_auth."user"(id) ON DELETE CASCADE;


--
-- Name: addon_purchases addon_purchases_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addon_purchases
    ADD CONSTRAINT addon_purchases_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: addon_purchases addon_purchases_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.addon_purchases
    ADD CONSTRAINT addon_purchases_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: agent_runs agent_runs_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.agent_runs
    ADD CONSTRAINT agent_runs_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: ai_chat_messages ai_chat_messages_chat_id_ai_chats_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_chat_messages
    ADD CONSTRAINT ai_chat_messages_chat_id_ai_chats_id_fk FOREIGN KEY (chat_id) REFERENCES public.ai_chats(id);


--
-- Name: ai_chats ai_chats_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_chats
    ADD CONSTRAINT ai_chats_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: ai_proposals ai_proposals_accepted_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_proposals
    ADD CONSTRAINT ai_proposals_accepted_recipe_id_recipes_id_fk FOREIGN KEY (accepted_recipe_id) REFERENCES public.recipes(id);


--
-- Name: ai_proposals ai_proposals_chat_id_ai_chats_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_proposals
    ADD CONSTRAINT ai_proposals_chat_id_ai_chats_id_fk FOREIGN KEY (chat_id) REFERENCES public.ai_chats(id);


--
-- Name: ai_proposals ai_proposals_message_id_ai_chat_messages_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_proposals
    ADD CONSTRAINT ai_proposals_message_id_ai_chat_messages_id_fk FOREIGN KEY (message_id) REFERENCES public.ai_chat_messages(id);


--
-- Name: autobuy_settings autobuy_settings_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.autobuy_settings
    ADD CONSTRAINT autobuy_settings_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: calendar_entries calendar_entries_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_entries
    ADD CONSTRAINT calendar_entries_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: calendar_entries calendar_entries_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_entries
    ADD CONSTRAINT calendar_entries_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: calendar_reminders calendar_reminders_entry_id_calendar_entries_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.calendar_reminders
    ADD CONSTRAINT calendar_reminders_entry_id_calendar_entries_id_fk FOREIGN KEY (entry_id) REFERENCES public.calendar_entries(id);


--
-- Name: channel_members channel_members_channel_id_channels_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_channel_id_channels_id_fk FOREIGN KEY (channel_id) REFERENCES public.channels(id);


--
-- Name: channel_members channel_members_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channel_members
    ADD CONSTRAINT channel_members_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: channels channels_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: collection_recipes collection_recipes_collection_id_collections_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_recipes
    ADD CONSTRAINT collection_recipes_collection_id_collections_id_fk FOREIGN KEY (collection_id) REFERENCES public.collections(id);


--
-- Name: collection_recipes collection_recipes_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.collection_recipes
    ADD CONSTRAINT collection_recipes_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: comments comments_author_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_author_id_profiles_id_fk FOREIGN KEY (author_id) REFERENCES public.profiles(id);


--
-- Name: comments comments_post_id_posts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comments
    ADD CONSTRAINT comments_post_id_posts_id_fk FOREIGN KEY (post_id) REFERENCES public.posts(id);


--
-- Name: cook_together_messages cook_together_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_messages
    ADD CONSTRAINT cook_together_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id);


--
-- Name: cook_together_messages cook_together_messages_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_messages
    ADD CONSTRAINT cook_together_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.cook_together_sessions(id);


--
-- Name: cook_together_sessions cook_together_sessions_host_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_sessions
    ADD CONSTRAINT cook_together_sessions_host_user_id_profiles_id_fk FOREIGN KEY (host_user_id) REFERENCES public.profiles(id);


--
-- Name: cook_together_sessions cook_together_sessions_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_sessions
    ADD CONSTRAINT cook_together_sessions_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: cook_together_sessions cook_together_sessions_share_link_id_share_links_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cook_together_sessions
    ADD CONSTRAINT cook_together_sessions_share_link_id_share_links_id_fk FOREIGN KEY (share_link_id) REFERENCES public.share_links(id);


--
-- Name: creator_earnings creator_earnings_creator_id_creator_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_earnings
    ADD CONSTRAINT creator_earnings_creator_id_creator_profiles_id_fk FOREIGN KEY (creator_id) REFERENCES public.creator_profiles(id);


--
-- Name: creator_earnings creator_earnings_purchase_id_creator_purchases_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_earnings
    ADD CONSTRAINT creator_earnings_purchase_id_creator_purchases_id_fk FOREIGN KEY (purchase_id) REFERENCES public.creator_purchases(id);


--
-- Name: creator_products creator_products_collection_id_collections_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_products
    ADD CONSTRAINT creator_products_collection_id_collections_id_fk FOREIGN KEY (collection_id) REFERENCES public.collections(id);


--
-- Name: creator_products creator_products_cookalong_id_cook_along_events_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_products
    ADD CONSTRAINT creator_products_cookalong_id_cook_along_events_id_fk FOREIGN KEY (cookalong_id) REFERENCES public.cook_along_events(id);


--
-- Name: creator_products creator_products_creator_id_creator_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_products
    ADD CONSTRAINT creator_products_creator_id_creator_profiles_id_fk FOREIGN KEY (creator_id) REFERENCES public.creator_profiles(id);


--
-- Name: creator_profiles creator_profiles_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_profiles
    ADD CONSTRAINT creator_profiles_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: creator_purchases creator_purchases_buyer_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_purchases
    ADD CONSTRAINT creator_purchases_buyer_id_profiles_id_fk FOREIGN KEY (buyer_id) REFERENCES public.profiles(id);


--
-- Name: creator_purchases creator_purchases_product_id_creator_products_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creator_purchases
    ADD CONSTRAINT creator_purchases_product_id_creator_products_id_fk FOREIGN KEY (product_id) REFERENCES public.creator_products(id);


--
-- Name: devices devices_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.devices
    ADD CONSTRAINT devices_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: dietary_profiles dietary_profiles_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dietary_profiles
    ADD CONSTRAINT dietary_profiles_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: dish_cost_snapshots dish_cost_snapshots_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_cost_snapshots
    ADD CONSTRAINT dish_cost_snapshots_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: dish_cost_snapshots dish_cost_snapshots_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_cost_snapshots
    ADD CONSTRAINT dish_cost_snapshots_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: heirloom_recordings heirloom_recordings_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.heirloom_recordings
    ADD CONSTRAINT heirloom_recordings_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: import_jobs import_jobs_import_id_imports_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_jobs
    ADD CONSTRAINT import_jobs_import_id_imports_id_fk FOREIGN KEY (import_id) REFERENCES public.imports(id);


--
-- Name: imports imports_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.imports
    ADD CONSTRAINT imports_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: imports imports_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.imports
    ADD CONSTRAINT imports_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: inbox_items inbox_items_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inbox_items
    ADD CONSTRAINT inbox_items_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: ingredient_names ingredient_names_ingredient_id_ingredients_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_names
    ADD CONSTRAINT ingredient_names_ingredient_id_ingredients_id_fk FOREIGN KEY (ingredient_id) REFERENCES public.ingredients(id);


--
-- Name: likes likes_post_id_posts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_post_id_posts_id_fk FOREIGN KEY (post_id) REFERENCES public.posts(id);


--
-- Name: likes likes_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.likes
    ADD CONSTRAINT likes_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: linked_accounts linked_accounts_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.linked_accounts
    ADD CONSTRAINT linked_accounts_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: memories memories_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memories
    ADD CONSTRAINT memories_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: notification_preferences notification_preferences_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: organization_members organization_members_org_id_organizations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_org_id_organizations_id_fk FOREIGN KEY (org_id) REFERENCES public.organizations(id);


--
-- Name: organization_members organization_members_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_members
    ADD CONSTRAINT organization_members_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: organization_outlets organization_outlets_org_id_organizations_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_outlets
    ADD CONSTRAINT organization_outlets_org_id_organizations_id_fk FOREIGN KEY (org_id) REFERENCES public.organizations(id);


--
-- Name: organization_outlets organization_outlets_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization_outlets
    ADD CONSTRAINT organization_outlets_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: organizations organizations_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organizations
    ADD CONSTRAINT organizations_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: pantry_items pantry_items_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pantry_items
    ADD CONSTRAINT pantry_items_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: pantry_transactions pantry_transactions_pantry_item_id_pantry_items_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pantry_transactions
    ADD CONSTRAINT pantry_transactions_pantry_item_id_pantry_items_id_fk FOREIGN KEY (pantry_item_id) REFERENCES public.pantry_items(id);


--
-- Name: partner_sessions partner_sessions_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.partner_sessions
    ADD CONSTRAINT partner_sessions_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: partner_sessions partner_sessions_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.partner_sessions
    ADD CONSTRAINT partner_sessions_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: posts posts_author_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_author_id_profiles_id_fk FOREIGN KEY (author_id) REFERENCES public.profiles(id);


--
-- Name: posts posts_channel_id_channels_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_channel_id_channels_id_fk FOREIGN KEY (channel_id) REFERENCES public.channels(id);


--
-- Name: posts posts_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.posts
    ADD CONSTRAINT posts_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: provider_connections provider_connections_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_connections
    ADD CONSTRAINT provider_connections_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: recipe_ingredients recipe_ingredients_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_ingredients
    ADD CONSTRAINT recipe_ingredients_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipe_key_envelopes recipe_key_envelopes_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_key_envelopes
    ADD CONSTRAINT recipe_key_envelopes_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipe_media recipe_media_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_media
    ADD CONSTRAINT recipe_media_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipe_steps recipe_steps_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_steps
    ADD CONSTRAINT recipe_steps_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipe_vault_archives recipe_vault_archives_recipe_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_vault_archives
    ADD CONSTRAINT recipe_vault_archives_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipe_versions recipe_versions_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipe_versions
    ADD CONSTRAINT recipe_versions_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: recipes recipes_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT recipes_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: recipes recipes_parent_recipe_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.recipes
    ADD CONSTRAINT recipes_parent_recipe_id_fkey FOREIGN KEY (parent_recipe_id) REFERENCES public.recipes(id);


--
-- Name: reports reports_reporter_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reports
    ADD CONSTRAINT reports_reporter_id_profiles_id_fk FOREIGN KEY (reporter_id) REFERENCES public.profiles(id);


--
-- Name: savings_snapshots savings_snapshots_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.savings_snapshots
    ADD CONSTRAINT savings_snapshots_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: session_compliance session_compliance_cook_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_cook_user_id_profiles_id_fk FOREIGN KEY (cook_user_id) REFERENCES public.profiles(id);


--
-- Name: session_compliance session_compliance_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: session_compliance session_compliance_session_id_partner_sessions_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_session_id_partner_sessions_id_fk FOREIGN KEY (session_id) REFERENCES public.partner_sessions(id);


--
-- Name: session_compliance session_compliance_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_compliance
    ADD CONSTRAINT session_compliance_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: session_events session_events_session_id_partner_sessions_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_events
    ADD CONSTRAINT session_events_session_id_partner_sessions_id_fk FOREIGN KEY (session_id) REFERENCES public.partner_sessions(id);


--
-- Name: session_tasks session_tasks_session_id_partner_sessions_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_tasks
    ADD CONSTRAINT session_tasks_session_id_partner_sessions_id_fk FOREIGN KEY (session_id) REFERENCES public.partner_sessions(id);


--
-- Name: session_timers session_timers_session_id_partner_sessions_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_timers
    ADD CONSTRAINT session_timers_session_id_partner_sessions_id_fk FOREIGN KEY (session_id) REFERENCES public.partner_sessions(id);


--
-- Name: share_links share_links_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_links
    ADD CONSTRAINT share_links_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: shopping_cart_items shopping_cart_items_cart_id_shopping_carts_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_cart_id_shopping_carts_id_fk FOREIGN KEY (cart_id) REFERENCES public.shopping_carts(id);


--
-- Name: shopping_carts shopping_carts_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.shopping_carts
    ADD CONSTRAINT shopping_carts_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: subscription_invoices subscription_invoices_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscription_invoices
    ADD CONSTRAINT subscription_invoices_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id);


--
-- Name: subscriptions subscriptions_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: subscriptions subscriptions_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: substitution_votes substitution_votes_substitution_id_substitutions_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.substitution_votes
    ADD CONSTRAINT substitution_votes_substitution_id_substitutions_id_fk FOREIGN KEY (substitution_id) REFERENCES public.substitutions(id);


--
-- Name: substitution_votes substitution_votes_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.substitution_votes
    ADD CONSTRAINT substitution_votes_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: substitutions substitutions_submitted_by_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.substitutions
    ADD CONSTRAINT substitutions_submitted_by_profiles_id_fk FOREIGN KEY (submitted_by) REFERENCES public.profiles(id);


--
-- Name: team_tasks team_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id);


--
-- Name: team_tasks team_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);


--
-- Name: team_tasks team_tasks_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: technique_stats technique_stats_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.technique_stats
    ADD CONSTRAINT technique_stats_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: technique_stats technique_stats_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.technique_stats
    ADD CONSTRAINT technique_stats_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: user_blocks user_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.profiles(id);


--
-- Name: user_blocks user_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.profiles(id);


--
-- Name: user_key_backups user_key_backups_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_key_backups
    ADD CONSTRAINT user_key_backups_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: user_public_keys user_public_keys_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_public_keys
    ADD CONSTRAINT user_public_keys_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: user_settings user_settings_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_settings
    ADD CONSTRAINT user_settings_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: voice_notes voice_notes_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_notes
    ADD CONSTRAINT voice_notes_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: voice_notes voice_notes_recipe_id_recipes_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voice_notes
    ADD CONSTRAINT voice_notes_recipe_id_recipes_id_fk FOREIGN KEY (recipe_id) REFERENCES public.recipes(id);


--
-- Name: workspace_audit_log workspace_audit_log_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_audit_log
    ADD CONSTRAINT workspace_audit_log_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_invites workspace_invites_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_invites
    ADD CONSTRAINT workspace_invites_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_join_requests workspace_join_requests_requester_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_requester_id_profiles_id_fk FOREIGN KEY (requester_id) REFERENCES public.profiles(id);


--
-- Name: workspace_join_requests workspace_join_requests_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_join_requests
    ADD CONSTRAINT workspace_join_requests_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_members workspace_members_user_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_user_id_profiles_id_fk FOREIGN KEY (user_id) REFERENCES public.profiles(id);


--
-- Name: workspace_members workspace_members_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspace_roles workspace_roles_workspace_id_workspaces_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_roles
    ADD CONSTRAINT workspace_roles_workspace_id_workspaces_id_fk FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id);


--
-- Name: workspaces workspaces_owner_id_profiles_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_owner_id_profiles_id_fk FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: addon_purchases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.addon_purchases ENABLE ROW LEVEL SECURITY;

--
-- Name: addon_purchases addon_purchases_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY addon_purchases_insert_own ON public.addon_purchases FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: addon_purchases addon_purchases_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY addon_purchases_select_own ON public.addon_purchases FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: agent_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.agent_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: agent_runs agent_runs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY agent_runs_insert ON public.agent_runs FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: agent_runs agent_runs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY agent_runs_select ON public.agent_runs FOR SELECT USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = agent_runs.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: agent_runs agent_runs_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY agent_runs_update ON public.agent_runs FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: ai_chat_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_chat_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_chat_messages ai_chat_messages_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chat_messages_select ON public.ai_chat_messages FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.ai_chats
  WHERE ((ai_chats.id = ai_chat_messages.chat_id) AND (ai_chats.owner_id = public.app_current_user_id())))));


--
-- Name: ai_chat_messages ai_chat_messages_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chat_messages_update ON public.ai_chat_messages FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.ai_chats
  WHERE ((ai_chats.id = ai_chat_messages.chat_id) AND (ai_chats.owner_id = public.app_current_user_id())))));


--
-- Name: ai_chats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_chats ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_chats ai_chats_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chats_delete ON public.ai_chats FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: ai_chats ai_chats_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chats_insert ON public.ai_chats FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: ai_chats ai_chats_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chats_select ON public.ai_chats FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: ai_chats ai_chats_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_chats_update ON public.ai_chats FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: ai_proposals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_proposals ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_proposals ai_proposals_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_proposals_insert ON public.ai_proposals FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.ai_chats
  WHERE ((ai_chats.id = ai_proposals.chat_id) AND (ai_chats.owner_id = public.app_current_user_id())))));


--
-- Name: ai_proposals ai_proposals_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_proposals_select ON public.ai_proposals FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.ai_chats
  WHERE ((ai_chats.id = ai_proposals.chat_id) AND (ai_chats.owner_id = public.app_current_user_id())))));


--
-- Name: ai_proposals ai_proposals_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_proposals_update ON public.ai_proposals FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.ai_chats
  WHERE ((ai_chats.id = ai_proposals.chat_id) AND (ai_chats.owner_id = public.app_current_user_id())))));


--
-- Name: autobuy_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.autobuy_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: autobuy_settings autobuy_settings_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY autobuy_settings_insert ON public.autobuy_settings FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: autobuy_settings autobuy_settings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY autobuy_settings_select ON public.autobuy_settings FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: autobuy_settings autobuy_settings_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY autobuy_settings_update ON public.autobuy_settings FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: billing_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_events billing_events_insert_webhook; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_events_insert_webhook ON public.billing_events FOR INSERT WITH CHECK (((rail IS NOT NULL) AND (rail_event_id IS NOT NULL)));


--
-- Name: billing_events billing_events_select_webhook; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY billing_events_select_webhook ON public.billing_events FOR SELECT USING ((rail IS NOT NULL));


--
-- Name: budget_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.budget_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: budget_entries budget_entries_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_entries_delete_self ON public.budget_entries FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: budget_entries budget_entries_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_entries_insert_self ON public.budget_entries FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: budget_entries budget_entries_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_entries_select_self ON public.budget_entries FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: budget_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.budget_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: budget_settings budget_settings_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_settings_select_self ON public.budget_settings FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: budget_settings budget_settings_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_settings_update_self ON public.budget_settings FOR UPDATE USING ((user_id = public.app_current_user_id()));


--
-- Name: budget_settings budget_settings_write_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY budget_settings_write_self ON public.budget_settings FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: calendar_exceptions cal_exc_select_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cal_exc_select_member ON public.calendar_exceptions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.calendar_entries ce
  WHERE ((ce.id = calendar_exceptions.entry_id) AND ((ce.owner_id = public.app_current_user_id()) OR (ce.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: calendar_exceptions cal_exc_write_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cal_exc_write_member ON public.calendar_exceptions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.calendar_entries ce
  WHERE ((ce.id = calendar_exceptions.entry_id) AND (ce.owner_id = public.app_current_user_id())))));


--
-- Name: calendar_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_entries calendar_entries_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_entries_delete ON public.calendar_entries FOR DELETE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = calendar_entries.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: calendar_entries calendar_entries_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_entries_insert ON public.calendar_entries FOR INSERT WITH CHECK ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL) AND (workspace_id IS NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = calendar_entries.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: calendar_entries calendar_entries_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_entries_select ON public.calendar_entries FOR SELECT USING ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = calendar_entries.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: calendar_entries calendar_entries_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_entries_update ON public.calendar_entries FOR UPDATE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = calendar_entries.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: calendar_exceptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_exceptions ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.calendar_reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: calendar_reminders calendar_reminders_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_reminders_delete ON public.calendar_reminders FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.calendar_entries
  WHERE ((calendar_entries.id = calendar_reminders.entry_id) AND ((calendar_entries.owner_id = public.app_current_user_id()) OR (calendar_entries.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: calendar_reminders calendar_reminders_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_reminders_insert ON public.calendar_reminders FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.calendar_entries
  WHERE ((calendar_entries.id = calendar_reminders.entry_id) AND ((calendar_entries.owner_id = public.app_current_user_id()) OR (calendar_entries.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: calendar_reminders calendar_reminders_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_reminders_select ON public.calendar_reminders FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.calendar_entries
  WHERE ((calendar_entries.id = calendar_reminders.entry_id) AND ((calendar_entries.owner_id = public.app_current_user_id()) OR (calendar_entries.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: calendar_reminders calendar_reminders_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY calendar_reminders_update ON public.calendar_reminders FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.calendar_entries
  WHERE ((calendar_entries.id = calendar_reminders.entry_id) AND ((calendar_entries.owner_id = public.app_current_user_id()) OR (calendar_entries.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id())))))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.calendar_entries
  WHERE ((calendar_entries.id = calendar_reminders.entry_id) AND ((calendar_entries.owner_id = public.app_current_user_id()) OR (calendar_entries.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: co_edit_proposals cep_insert_proposer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cep_insert_proposer ON public.co_edit_proposals FOR INSERT WITH CHECK ((proposed_by = public.app_current_user_id()));


--
-- Name: co_edit_proposals cep_select_party; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cep_select_party ON public.co_edit_proposals FOR SELECT USING (((proposed_by = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.recipes r
  WHERE ((r.id = co_edit_proposals.recipe_id) AND (r.owner_id = public.app_current_user_id()))))));


--
-- Name: co_edit_proposals cep_update_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cep_update_owner ON public.co_edit_proposals FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.recipes r
  WHERE ((r.id = co_edit_proposals.recipe_id) AND (r.owner_id = public.app_current_user_id())))));


--
-- Name: cert_pins; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cert_pins ENABLE ROW LEVEL SECURITY;

--
-- Name: channel_bans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.channel_bans ENABLE ROW LEVEL SECURITY;

--
-- Name: channel_bans channel_bans_insert_mod; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_bans_insert_mod ON public.channel_bans FOR INSERT WITH CHECK (((banned_by = public.app_current_user_id()) AND (EXISTS ( SELECT 1
   FROM public.channel_members cm
  WHERE ((cm.channel_id = channel_bans.channel_id) AND (cm.user_id = public.app_current_user_id()) AND ((cm.role)::text = ANY ((ARRAY['owner'::character varying, 'moderator'::character varying])::text[])))))));


--
-- Name: channel_bans channel_bans_select_mod; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_bans_select_mod ON public.channel_bans FOR SELECT USING (((EXISTS ( SELECT 1
   FROM public.channel_members cm
  WHERE ((cm.channel_id = channel_bans.channel_id) AND (cm.user_id = public.app_current_user_id()) AND ((cm.role)::text = ANY ((ARRAY['owner'::character varying, 'moderator'::character varying])::text[]))))) OR (user_id = public.app_current_user_id())));


--
-- Name: channel_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.channel_members ENABLE ROW LEVEL SECURITY;

--
-- Name: channel_members channel_members_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_delete ON public.channel_members FOR DELETE USING (((user_id = public.app_current_user_id()) OR public.is_channel_moderator(channel_id)));


--
-- Name: channel_members channel_members_delete_v2; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_delete_v2 ON public.channel_members FOR DELETE USING (((user_id = public.app_current_user_id()) OR public.is_channel_moderator(channel_id)));


--
-- Name: channel_members channel_members_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_insert ON public.channel_members FOR INSERT WITH CHECK ((((user_id = public.app_current_user_id()) AND ((role)::text = ANY ((ARRAY['member'::character varying, 'pending'::character varying])::text[]))) OR public.is_channel_moderator(channel_id)));


--
-- Name: channel_members channel_members_insert_v2; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_insert_v2 ON public.channel_members FOR INSERT WITH CHECK ((((user_id = public.app_current_user_id()) AND ((role)::text = ANY ((ARRAY['member'::character varying, 'pending'::character varying])::text[]))) OR public.is_channel_moderator(channel_id)));


--
-- Name: channel_members channel_members_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_select ON public.channel_members FOR SELECT USING (((user_id = public.app_current_user_id()) OR public.can_view_channel(channel_id)));


--
-- Name: channel_members channel_members_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channel_members_update ON public.channel_members FOR UPDATE USING (((user_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.channel_members cm2
  WHERE ((cm2.channel_id = channel_members.channel_id) AND (cm2.user_id = public.app_current_user_id()) AND ((cm2.role)::text = ANY ((ARRAY['owner'::character varying, 'moderator'::character varying])::text[])))))));


--
-- Name: channels; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.channels ENABLE ROW LEVEL SECURITY;

--
-- Name: channels channels_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channels_delete ON public.channels FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: channels channels_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channels_insert ON public.channels FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: channels channels_select_public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channels_select_public ON public.channels FOR SELECT USING ((((visibility)::text = 'public'::text) OR (owner_id = public.app_current_user_id()) OR public.can_view_channel(id)));


--
-- Name: channels channels_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY channels_update ON public.channels FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: co_edit_proposals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.co_edit_proposals ENABLE ROW LEVEL SECURITY;

--
-- Name: collection_recipes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collection_recipes ENABLE ROW LEVEL SECURITY;

--
-- Name: collection_recipes collection_recipes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collection_recipes_delete ON public.collection_recipes FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.collections
  WHERE ((collections.id = collection_recipes.collection_id) AND (collections.owner_id = public.app_current_user_id())))));


--
-- Name: collection_recipes collection_recipes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collection_recipes_insert ON public.collection_recipes FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.collections
  WHERE ((collections.id = collection_recipes.collection_id) AND (collections.owner_id = public.app_current_user_id())))));


--
-- Name: collection_recipes collection_recipes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collection_recipes_select ON public.collection_recipes FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.collections
  WHERE ((collections.id = collection_recipes.collection_id) AND (collections.owner_id = public.app_current_user_id())))));


--
-- Name: collections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.collections ENABLE ROW LEVEL SECURITY;

--
-- Name: collections collections_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collections_delete ON public.collections FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: collections collections_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collections_insert ON public.collections FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: collections collections_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collections_select ON public.collections FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: collections collections_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY collections_update ON public.collections FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

--
-- Name: comments comments_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_delete ON public.comments FOR DELETE USING ((author_id = public.app_current_user_id()));


--
-- Name: comments comments_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_insert ON public.comments FOR INSERT WITH CHECK (((author_id = public.app_current_user_id()) AND (EXISTS ( SELECT 1
   FROM public.posts p
  WHERE ((p.id = comments.post_id) AND public.can_view_channel(p.channel_id))))));


--
-- Name: comments comments_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY comments_select ON public.comments FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.posts p
  WHERE ((p.id = comments.post_id) AND public.can_view_channel(p.channel_id)))));


--
-- Name: cook_along_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_along_events ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_along_events cook_along_insert_host; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_along_insert_host ON public.cook_along_events FOR INSERT WITH CHECK ((host_user_id = public.app_current_user_id()));


--
-- Name: cook_along_events cook_along_update_host; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_along_update_host ON public.cook_along_events FOR UPDATE USING ((host_user_id = public.app_current_user_id()));


--
-- Name: cook_together_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_together_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_together_messages cook_together_messages_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_messages_delete ON public.cook_together_messages FOR DELETE USING (((sender_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.cook_together_sessions s
  WHERE ((s.id = cook_together_messages.session_id) AND (s.host_user_id = public.app_current_user_id()))))));


--
-- Name: cook_together_messages cook_together_messages_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_messages_insert ON public.cook_together_messages FOR INSERT WITH CHECK (((sender_id = public.app_current_user_id()) OR (sender_id IS NULL)));


--
-- Name: cook_together_messages cook_together_messages_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_messages_select ON public.cook_together_messages FOR SELECT USING (((EXISTS ( SELECT 1
   FROM public.cook_together_participants p
  WHERE ((p.session_id = cook_together_messages.session_id) AND ((p.user_id = public.app_current_user_id()) OR (p.guest_token_hash IS NOT NULL))))) OR (EXISTS ( SELECT 1
   FROM public.cook_together_sessions s
  WHERE ((s.id = cook_together_messages.session_id) AND (s.host_user_id = public.app_current_user_id()))))));


--
-- Name: cook_together_messages cook_together_messages_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_messages_update ON public.cook_together_messages FOR UPDATE USING ((sender_id = public.app_current_user_id()));


--
-- Name: cook_together_participants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_together_participants ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_together_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cook_together_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: cook_together_sessions cook_together_sessions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_sessions_insert ON public.cook_together_sessions FOR INSERT WITH CHECK ((host_user_id = public.app_current_user_id()));


--
-- Name: cook_together_sessions cook_together_sessions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_sessions_select ON public.cook_together_sessions FOR SELECT USING ((host_user_id = public.app_current_user_id()));


--
-- Name: cook_together_sessions cook_together_sessions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY cook_together_sessions_update ON public.cook_together_sessions FOR UPDATE USING ((host_user_id = public.app_current_user_id()));


--
-- Name: creator_earnings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creator_earnings ENABLE ROW LEVEL SECURITY;

--
-- Name: creator_earnings creator_earnings_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_earnings_select_self ON public.creator_earnings FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.creator_profiles cp
  WHERE ((cp.id = creator_earnings.creator_id) AND (cp.user_id = public.app_current_user_id())))));


--
-- Name: creator_products; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creator_products ENABLE ROW LEVEL SECURITY;

--
-- Name: creator_products creator_products_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_products_insert ON public.creator_products FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.creator_profiles cp
  WHERE ((cp.id = creator_products.creator_id) AND (cp.user_id = public.app_current_user_id())))));


--
-- Name: creator_products creator_products_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_products_select ON public.creator_products FOR SELECT TO authenticated USING (true);


--
-- Name: creator_products creator_products_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_products_update ON public.creator_products FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.creator_profiles cp
  WHERE ((cp.id = creator_products.creator_id) AND (cp.user_id = public.app_current_user_id()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM public.creator_profiles cp
  WHERE ((cp.id = creator_products.creator_id) AND (cp.user_id = public.app_current_user_id())))));


--
-- Name: creator_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creator_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: creator_profiles creator_profiles_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_profiles_insert_self ON public.creator_profiles FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: creator_profiles creator_profiles_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_profiles_select_self ON public.creator_profiles FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: creator_profiles creator_profiles_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_profiles_update_self ON public.creator_profiles FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: creator_purchases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creator_purchases ENABLE ROW LEVEL SECURITY;

--
-- Name: creator_purchases creator_purchases_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_purchases_insert_self ON public.creator_purchases FOR INSERT WITH CHECK ((buyer_id = public.app_current_user_id()));


--
-- Name: creator_purchases creator_purchases_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_purchases_select_self ON public.creator_purchases FOR SELECT USING ((buyer_id = public.app_current_user_id()));


--
-- Name: creator_purchases creator_purchases_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY creator_purchases_update_self ON public.creator_purchases FOR UPDATE USING ((buyer_id = public.app_current_user_id())) WITH CHECK ((buyer_id = public.app_current_user_id()));


--
-- Name: cook_together_participants ctp_insert_host; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ctp_insert_host ON public.cook_together_participants FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.cook_together_sessions cts
  WHERE ((cts.id = cook_together_participants.session_id) AND (cts.host_user_id = public.app_current_user_id())))));


--
-- Name: cook_together_participants ctp_select_member; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ctp_select_member ON public.cook_together_participants FOR SELECT USING (((user_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.cook_together_sessions cts
  WHERE ((cts.id = cook_together_participants.session_id) AND (cts.host_user_id = public.app_current_user_id())))) OR (EXISTS ( SELECT 1
   FROM public.cook_together_sessions cts
  WHERE (cts.id = cook_together_participants.session_id)))));


--
-- Name: devices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.devices ENABLE ROW LEVEL SECURITY;

--
-- Name: devices devices_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY devices_delete_self ON public.devices FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: devices devices_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY devices_insert_self ON public.devices FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: devices devices_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY devices_select_self ON public.devices FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: devices devices_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY devices_update_self ON public.devices FOR UPDATE USING ((user_id = public.app_current_user_id()));


--
-- Name: dietary_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dietary_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: dietary_profiles dietary_profiles_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dietary_profiles_delete ON public.dietary_profiles FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: dietary_profiles dietary_profiles_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dietary_profiles_insert ON public.dietary_profiles FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: dietary_profiles dietary_profiles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dietary_profiles_select ON public.dietary_profiles FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: dietary_profiles dietary_profiles_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dietary_profiles_update ON public.dietary_profiles FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: dish_cost_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dish_cost_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: dish_cost_snapshots dish_cost_snapshots_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dish_cost_snapshots_select ON public.dish_cost_snapshots FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = dish_cost_snapshots.workspace_id) AND (wm.user_id = public.app_current_user_id())))));


--
-- Name: eval_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.eval_history ENABLE ROW LEVEL SECURITY;

--
-- Name: follows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;

--
-- Name: follows follows_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY follows_delete_self ON public.follows FOR DELETE USING ((follower_id = public.app_current_user_id()));


--
-- Name: follows follows_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY follows_insert_self ON public.follows FOR INSERT WITH CHECK ((follower_id = public.app_current_user_id()));


--
-- Name: heirloom_recordings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.heirloom_recordings ENABLE ROW LEVEL SECURITY;

--
-- Name: heirloom_recordings heirloom_recordings_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY heirloom_recordings_delete ON public.heirloom_recordings FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: heirloom_recordings heirloom_recordings_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY heirloom_recordings_insert ON public.heirloom_recordings FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: heirloom_recordings heirloom_recordings_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY heirloom_recordings_select ON public.heirloom_recordings FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: heirloom_recordings heirloom_recordings_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY heirloom_recordings_update ON public.heirloom_recordings FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: import_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: import_jobs import_jobs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY import_jobs_select ON public.import_jobs FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.imports
  WHERE ((imports.id = import_jobs.import_id) AND (imports.owner_id = public.app_current_user_id())))));


--
-- Name: imports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.imports ENABLE ROW LEVEL SECURITY;

--
-- Name: imports imports_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY imports_delete ON public.imports FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: imports imports_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY imports_insert ON public.imports FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: imports imports_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY imports_select ON public.imports FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: imports imports_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY imports_update ON public.imports FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: inbox_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.inbox_items ENABLE ROW LEVEL SECURITY;

--
-- Name: inbox_items inbox_items_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inbox_items_insert ON public.inbox_items FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: inbox_items inbox_items_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inbox_items_select ON public.inbox_items FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: inbox_items inbox_items_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY inbox_items_update ON public.inbox_items FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: ingredient_names; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredient_names ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredient_names ingredient_names_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ingredient_names_delete_self ON public.ingredient_names FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: ingredient_names ingredient_names_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ingredient_names_insert_self ON public.ingredient_names FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: ingredient_names ingredient_names_select_canonical; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ingredient_names_select_canonical ON public.ingredient_names FOR SELECT USING (((is_user_defined = false) OR (owner_id = public.app_current_user_id())));


--
-- Name: ingredient_names ingredient_names_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ingredient_names_update_self ON public.ingredient_names FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredients ingredients_select_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ingredients_select_all ON public.ingredients FOR SELECT TO authenticated USING (true);


--
-- Name: likes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.likes ENABLE ROW LEVEL SECURITY;

--
-- Name: likes likes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_delete ON public.likes FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: likes likes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_insert ON public.likes FOR INSERT WITH CHECK (((user_id = public.app_current_user_id()) AND (EXISTS ( SELECT 1
   FROM public.posts p
  WHERE ((p.id = likes.post_id) AND public.can_view_channel(p.channel_id))))));


--
-- Name: likes likes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY likes_select ON public.likes FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.posts p
  WHERE ((p.id = likes.post_id) AND public.can_view_channel(p.channel_id)))));


--
-- Name: linked_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.linked_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: linked_accounts linked_accounts_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY linked_accounts_delete ON public.linked_accounts FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: linked_accounts linked_accounts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY linked_accounts_insert ON public.linked_accounts FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: linked_accounts linked_accounts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY linked_accounts_select ON public.linked_accounts FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: linked_accounts linked_accounts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY linked_accounts_update ON public.linked_accounts FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: memories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memories ENABLE ROW LEVEL SECURITY;

--
-- Name: memories memories_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memories_delete ON public.memories FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: memories memories_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memories_insert ON public.memories FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: memories memories_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memories_select ON public.memories FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: memories memories_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY memories_update ON public.memories FOR UPDATE USING ((owner_id = public.app_current_user_id())) WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: notification_preferences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_preferences notification_preferences_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_preferences_insert_self ON public.notification_preferences FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: notification_preferences notification_preferences_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_preferences_select_self ON public.notification_preferences FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: notification_preferences notification_preferences_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_preferences_update_self ON public.notification_preferences FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: ondc_bap_configs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ondc_bap_configs ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_members organization_members_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_members_delete ON public.organization_members FOR DELETE USING (((user_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_members.org_id) AND (o.owner_id = public.app_current_user_id()))))));


--
-- Name: organization_members organization_members_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_members_insert ON public.organization_members FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_members.org_id) AND (o.owner_id = public.app_current_user_id())))));


--
-- Name: organization_members organization_members_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_members_select ON public.organization_members FOR SELECT USING (((user_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_members.org_id) AND (o.owner_id = public.app_current_user_id())))) OR (EXISTS ( SELECT 1
   FROM public.organization_members om2
  WHERE ((om2.org_id = organization_members.org_id) AND (om2.user_id = public.app_current_user_id()))))));


--
-- Name: organization_outlets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.organization_outlets ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_outlets organization_outlets_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_outlets_delete ON public.organization_outlets FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_outlets.org_id) AND (o.owner_id = public.app_current_user_id())))));


--
-- Name: organization_outlets organization_outlets_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_outlets_insert ON public.organization_outlets FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_outlets.org_id) AND (o.owner_id = public.app_current_user_id())))));


--
-- Name: organization_outlets organization_outlets_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organization_outlets_select ON public.organization_outlets FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.organizations o
  WHERE ((o.id = organization_outlets.org_id) AND ((o.owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
           FROM public.organization_members om
          WHERE ((om.org_id = o.id) AND (om.user_id = public.app_current_user_id())))))))));


--
-- Name: organizations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

--
-- Name: organizations organizations_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organizations_delete ON public.organizations FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: organizations organizations_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organizations_insert ON public.organizations FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: organizations organizations_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organizations_select ON public.organizations FOR SELECT USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.organization_members om
  WHERE ((om.org_id = organizations.id) AND (om.user_id = public.app_current_user_id()))))));


--
-- Name: organizations organizations_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY organizations_update ON public.organizations FOR UPDATE USING ((owner_id = public.app_current_user_id())) WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: pantry_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pantry_items ENABLE ROW LEVEL SECURITY;

--
-- Name: pantry_items pantry_items_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_items_delete ON public.pantry_items FOR DELETE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = pantry_items.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: pantry_items pantry_items_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_items_insert ON public.pantry_items FOR INSERT WITH CHECK ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL) AND (workspace_id IS NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = pantry_items.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: pantry_items pantry_items_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_items_select ON public.pantry_items FOR SELECT USING ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = pantry_items.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: pantry_items pantry_items_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_items_update ON public.pantry_items FOR UPDATE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = pantry_items.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: pantry_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pantry_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: pantry_transactions pantry_transactions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_transactions_insert ON public.pantry_transactions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.pantry_items
  WHERE ((pantry_items.id = pantry_transactions.pantry_item_id) AND ((pantry_items.owner_id = public.app_current_user_id()) OR (pantry_items.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: pantry_transactions pantry_transactions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pantry_transactions_select ON public.pantry_transactions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.pantry_items
  WHERE ((pantry_items.id = pantry_transactions.pantry_item_id) AND ((pantry_items.owner_id = public.app_current_user_id()) OR (pantry_items.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: partner_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.partner_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: partner_sessions partner_sessions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY partner_sessions_insert ON public.partner_sessions FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: partner_sessions partner_sessions_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY partner_sessions_select ON public.partner_sessions FOR SELECT USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = partner_sessions.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: partner_sessions partner_sessions_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY partner_sessions_update ON public.partner_sessions FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;

--
-- Name: plans plans_select_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY plans_select_all ON public.plans FOR SELECT USING (true);


--
-- Name: posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;

--
-- Name: posts posts_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_delete ON public.posts FOR DELETE USING ((author_id = public.app_current_user_id()));


--
-- Name: posts posts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_insert ON public.posts FOR INSERT WITH CHECK (((author_id = public.app_current_user_id()) AND public.can_view_channel(channel_id)));


--
-- Name: posts posts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_select ON public.posts FOR SELECT USING (public.can_view_channel(channel_id));


--
-- Name: posts posts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY posts_update ON public.posts FOR UPDATE USING ((author_id = public.app_current_user_id()));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_self ON public.profiles FOR SELECT USING ((id = public.app_current_user_id()));


--
-- Name: profiles profiles_select_ws_members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_ws_members ON public.profiles FOR SELECT USING ((id IN ( SELECT wm.user_id
   FROM (public.workspace_members wm
     JOIN public.workspaces w ON ((w.id = wm.workspace_id)))
  WHERE (wm.user_id = public.app_current_user_id()))));


--
-- Name: profiles profiles_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE USING ((id = public.app_current_user_id()));


--
-- Name: provider_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_connections provider_connections_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_connections_delete ON public.provider_connections FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_connections provider_connections_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_connections_insert ON public.provider_connections FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: provider_connections provider_connections_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_connections_select ON public.provider_connections FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_connections provider_connections_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_connections_update ON public.provider_connections FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_consents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_consents ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_consents provider_consents_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_consents_insert ON public.provider_consents FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: provider_consents provider_consents_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_consents_select ON public.provider_consents FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_consents provider_consents_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_consents_update ON public.provider_consents FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_syncs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_syncs ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_syncs provider_syncs_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_syncs_insert ON public.provider_syncs FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: provider_syncs provider_syncs_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_syncs_select ON public.provider_syncs FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: provider_syncs provider_syncs_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_syncs_update ON public.provider_syncs FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- Name: recipe_ingredients recipe_children_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_delete ON public.recipe_ingredients FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_ingredients.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_media recipe_children_delete_media; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_delete_media ON public.recipe_media FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_media.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_steps recipe_children_delete_steps; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_delete_steps ON public.recipe_steps FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_steps.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_versions recipe_children_delete_versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_delete_versions ON public.recipe_versions FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_versions.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_ingredients recipe_children_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_insert ON public.recipe_ingredients FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_ingredients.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_media recipe_children_insert_media; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_insert_media ON public.recipe_media FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_media.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_steps recipe_children_insert_steps; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_insert_steps ON public.recipe_steps FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_steps.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_versions recipe_children_insert_versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_insert_versions ON public.recipe_versions FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_versions.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_ingredients recipe_children_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_select ON public.recipe_ingredients FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_ingredients.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_media recipe_children_select_media; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_select_media ON public.recipe_media FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_media.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_steps recipe_children_select_steps; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_select_steps ON public.recipe_steps FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_steps.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_versions recipe_children_select_versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_select_versions ON public.recipe_versions FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_versions.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_ingredients recipe_children_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_update ON public.recipe_ingredients FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_ingredients.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_media recipe_children_update_media; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_update_media ON public.recipe_media FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_media.recipe_id) AND (recipes.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_steps recipe_children_update_steps; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_update_steps ON public.recipe_steps FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_steps.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_versions recipe_children_update_versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_children_update_versions ON public.recipe_versions FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.recipes
  WHERE ((recipes.id = recipe_versions.recipe_id) AND ((recipes.owner_id = public.app_current_user_id()) OR (recipes.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: recipe_ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_key_envelopes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_key_envelopes ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_key_envelopes recipe_key_envelopes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_key_envelopes_select ON public.recipe_key_envelopes FOR SELECT USING (((((principal_type)::text = 'user'::text) AND (principal_id = public.app_current_user_id())) OR (((principal_type)::text = 'workspace'::text) AND (principal_id IN ( SELECT wm.workspace_id
   FROM public.workspace_members wm
  WHERE (wm.user_id = public.app_current_user_id()))))));


--
-- Name: recipe_media; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_media ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_steps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_steps ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_vault_archives; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_vault_archives ENABLE ROW LEVEL SECURITY;

--
-- Name: recipe_vault_archives recipe_vault_archives_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_vault_archives_insert ON public.recipe_vault_archives FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.recipes r
  WHERE ((r.id = recipe_vault_archives.recipe_id) AND (r.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_vault_archives recipe_vault_archives_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipe_vault_archives_select ON public.recipe_vault_archives FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.recipes r
  WHERE ((r.id = recipe_vault_archives.recipe_id) AND (r.owner_id = public.app_current_user_id())))));


--
-- Name: recipe_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipe_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: recipes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;

--
-- Name: recipes recipes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipes_delete ON public.recipes FOR DELETE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = recipes.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('recipes.delete'::text = ANY (r.permissions)))))));


--
-- Name: recipes recipes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipes_insert ON public.recipes FOR INSERT WITH CHECK ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL) AND (workspace_id IS NULL)) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = recipes.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('recipes.write'::text = ANY (r.permissions)))))));


--
-- Name: recipes recipes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipes_select ON public.recipes FOR SELECT USING ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = recipes.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: recipes recipes_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY recipes_update ON public.recipes FOR UPDATE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = recipes.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('recipes.write'::text = ANY (r.permissions)))))));


--
-- Name: reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

--
-- Name: saml_configurations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.saml_configurations ENABLE ROW LEVEL SECURITY;

--
-- Name: savings_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.savings_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: savings_snapshots savings_snapshots_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY savings_snapshots_delete ON public.savings_snapshots FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: savings_snapshots savings_snapshots_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY savings_snapshots_insert ON public.savings_snapshots FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: savings_snapshots savings_snapshots_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY savings_snapshots_select ON public.savings_snapshots FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: savings_snapshots savings_snapshots_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY savings_snapshots_update ON public.savings_snapshots FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: session_compliance; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_compliance ENABLE ROW LEVEL SECURITY;

--
-- Name: session_compliance session_compliance_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_compliance_insert ON public.session_compliance FOR INSERT WITH CHECK (((cook_user_id = public.app_current_user_id()) AND (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = session_compliance.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: session_compliance session_compliance_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_compliance_select ON public.session_compliance FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = session_compliance.workspace_id) AND (wm.user_id = public.app_current_user_id())))));


--
-- Name: session_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_events ENABLE ROW LEVEL SECURITY;

--
-- Name: session_events session_events_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_events_insert ON public.session_events FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_events.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_events session_events_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_events_select ON public.session_events FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_events.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: session_tasks session_tasks_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_tasks_insert ON public.session_tasks FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_tasks.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_tasks session_tasks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_tasks_select ON public.session_tasks FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_tasks.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_tasks session_tasks_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_tasks_update ON public.session_tasks FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_tasks.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_timers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_timers ENABLE ROW LEVEL SECURITY;

--
-- Name: session_timers session_timers_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_timers_delete ON public.session_timers FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_timers.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_timers session_timers_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_timers_insert ON public.session_timers FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_timers.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_timers session_timers_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_timers_select ON public.session_timers FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_timers.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: session_timers session_timers_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY session_timers_update ON public.session_timers FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.partner_sessions
  WHERE ((partner_sessions.id = session_timers.session_id) AND (partner_sessions.owner_id = public.app_current_user_id())))));


--
-- Name: share_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;

--
-- Name: share_links share_links_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY share_links_delete ON public.share_links FOR DELETE USING ((created_by = public.app_current_user_id()));


--
-- Name: share_links share_links_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY share_links_insert ON public.share_links FOR INSERT WITH CHECK ((created_by = public.app_current_user_id()));


--
-- Name: share_links share_links_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY share_links_select ON public.share_links FOR SELECT USING ((created_by = public.app_current_user_id()));


--
-- Name: share_links share_links_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY share_links_update ON public.share_links FOR UPDATE USING ((created_by = public.app_current_user_id()));


--
-- Name: shopping_cart_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shopping_cart_items ENABLE ROW LEVEL SECURITY;

--
-- Name: shopping_cart_items shopping_cart_items_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_cart_items_delete ON public.shopping_cart_items FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.shopping_carts
  WHERE ((shopping_carts.id = shopping_cart_items.cart_id) AND ((shopping_carts.owner_id = public.app_current_user_id()) OR (shopping_carts.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: shopping_cart_items shopping_cart_items_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_cart_items_insert ON public.shopping_cart_items FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.shopping_carts
  WHERE ((shopping_carts.id = shopping_cart_items.cart_id) AND ((shopping_carts.owner_id = public.app_current_user_id()) OR (shopping_carts.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: shopping_cart_items shopping_cart_items_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_cart_items_select ON public.shopping_cart_items FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.shopping_carts
  WHERE ((shopping_carts.id = shopping_cart_items.cart_id) AND ((shopping_carts.owner_id = public.app_current_user_id()) OR (shopping_carts.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: shopping_cart_items shopping_cart_items_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_cart_items_update ON public.shopping_cart_items FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.shopping_carts
  WHERE ((shopping_carts.id = shopping_cart_items.cart_id) AND ((shopping_carts.owner_id = public.app_current_user_id()) OR (shopping_carts.workspace_id IN ( SELECT wm.workspace_id
           FROM public.workspace_members wm
          WHERE (wm.user_id = public.app_current_user_id()))))))));


--
-- Name: shopping_carts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.shopping_carts ENABLE ROW LEVEL SECURITY;

--
-- Name: shopping_carts shopping_carts_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_carts_delete ON public.shopping_carts FOR DELETE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = shopping_carts.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: shopping_carts shopping_carts_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_carts_insert ON public.shopping_carts FOR INSERT WITH CHECK ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = shopping_carts.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: shopping_carts shopping_carts_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_carts_select ON public.shopping_carts FOR SELECT USING ((((owner_id = public.app_current_user_id()) AND (owner_id IS NOT NULL)) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = shopping_carts.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: shopping_carts shopping_carts_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY shopping_carts_update ON public.shopping_carts FOR UPDATE USING (((owner_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = shopping_carts.workspace_id) AND (wm.user_id = public.app_current_user_id()))))));


--
-- Name: subscription_invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscription_invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: subscriptions subscriptions_insert_webhook; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subscriptions_insert_webhook ON public.subscriptions FOR INSERT WITH CHECK ((user_id IS NOT NULL));


--
-- Name: subscriptions subscriptions_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subscriptions_select_own ON public.subscriptions FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: subscriptions subscriptions_update_webhook; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subscriptions_update_webhook ON public.subscriptions FOR UPDATE USING ((user_id IS NOT NULL)) WITH CHECK ((user_id IS NOT NULL));


--
-- Name: substitution_votes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.substitution_votes ENABLE ROW LEVEL SECURITY;

--
-- Name: substitution_votes substitution_votes_delete_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitution_votes_delete_self ON public.substitution_votes FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: substitution_votes substitution_votes_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitution_votes_insert_self ON public.substitution_votes FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: substitution_votes substitution_votes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitution_votes_select ON public.substitution_votes FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: substitutions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.substitutions ENABLE ROW LEVEL SECURITY;

--
-- Name: substitutions substitutions_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitutions_insert ON public.substitutions FOR INSERT WITH CHECK ((submitted_by = public.app_current_user_id()));


--
-- Name: substitutions substitutions_select_active; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitutions_select_active ON public.substitutions FOR SELECT TO authenticated USING (((status)::text = 'active'::text));


--
-- Name: substitutions substitutions_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitutions_select_own ON public.substitutions FOR SELECT USING ((submitted_by = public.app_current_user_id()));


--
-- Name: substitutions substitutions_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY substitutions_update_own ON public.substitutions FOR UPDATE USING ((submitted_by = public.app_current_user_id())) WITH CHECK ((submitted_by = public.app_current_user_id()));


--
-- Name: team_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.team_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: team_tasks team_tasks_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY team_tasks_delete ON public.team_tasks FOR DELETE USING ((EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = team_tasks.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('team.manage'::text = ANY (r.permissions))))));


--
-- Name: team_tasks team_tasks_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY team_tasks_insert ON public.team_tasks FOR INSERT WITH CHECK (((workspace_id IN ( SELECT wm.workspace_id
   FROM public.workspace_members wm
  WHERE (wm.user_id = public.app_current_user_id()))) AND (created_by = public.app_current_user_id())));


--
-- Name: team_tasks team_tasks_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY team_tasks_select ON public.team_tasks FOR SELECT USING ((workspace_id IN ( SELECT wm.workspace_id
   FROM public.workspace_members wm
  WHERE (wm.user_id = public.app_current_user_id()))));


--
-- Name: team_tasks team_tasks_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY team_tasks_update ON public.team_tasks FOR UPDATE USING (((assigned_to = public.app_current_user_id()) OR (created_by = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = team_tasks.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('team.manage'::text = ANY (r.permissions)))))));


--
-- Name: technique_stats; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.technique_stats ENABLE ROW LEVEL SECURITY;

--
-- Name: technique_stats technique_stats_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY technique_stats_delete ON public.technique_stats FOR DELETE USING ((user_id = public.app_current_user_id()));


--
-- Name: technique_stats technique_stats_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY technique_stats_insert ON public.technique_stats FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: technique_stats technique_stats_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY technique_stats_select ON public.technique_stats FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: technique_stats technique_stats_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY technique_stats_update ON public.technique_stats FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: usage_counters; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;

--
-- Name: usage_counters usage_counters_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY usage_counters_insert_own ON public.usage_counters FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: usage_counters usage_counters_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY usage_counters_select_own ON public.usage_counters FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: usage_counters usage_counters_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY usage_counters_update_own ON public.usage_counters FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: user_blocks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

--
-- Name: user_blocks user_blocks_self_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_blocks_self_delete ON public.user_blocks FOR DELETE USING ((blocker_id = public.app_current_user_id()));


--
-- Name: user_blocks user_blocks_self_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_blocks_self_insert ON public.user_blocks FOR INSERT WITH CHECK ((blocker_id = public.app_current_user_id()));


--
-- Name: user_blocks user_blocks_self_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_blocks_self_select ON public.user_blocks FOR SELECT USING ((blocker_id = public.app_current_user_id()));


--
-- Name: user_key_backups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_key_backups ENABLE ROW LEVEL SECURITY;

--
-- Name: user_key_backups user_key_backups_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_key_backups_select ON public.user_key_backups FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: user_key_backups user_key_backups_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_key_backups_update ON public.user_key_backups FOR UPDATE USING ((user_id = public.app_current_user_id()));


--
-- Name: user_key_backups user_key_backups_upsert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_key_backups_upsert ON public.user_key_backups FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: user_public_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_public_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: user_public_keys user_public_keys_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_public_keys_select ON public.user_public_keys FOR SELECT USING (true);


--
-- Name: user_public_keys user_public_keys_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_public_keys_update ON public.user_public_keys FOR UPDATE USING ((user_id = public.app_current_user_id()));


--
-- Name: user_public_keys user_public_keys_upsert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_public_keys_upsert ON public.user_public_keys FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: user_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: user_settings user_settings_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_settings_insert_self ON public.user_settings FOR INSERT WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: user_settings user_settings_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_settings_select_self ON public.user_settings FOR SELECT USING ((user_id = public.app_current_user_id()));


--
-- Name: user_settings user_settings_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_settings_update_self ON public.user_settings FOR UPDATE USING ((user_id = public.app_current_user_id())) WITH CHECK ((user_id = public.app_current_user_id()));


--
-- Name: voice_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.voice_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: voice_notes voice_notes_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY voice_notes_delete ON public.voice_notes FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: voice_notes voice_notes_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY voice_notes_insert ON public.voice_notes FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: voice_notes voice_notes_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY voice_notes_select ON public.voice_notes FOR SELECT USING ((owner_id = public.app_current_user_id()));


--
-- Name: workspace_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_default; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_default ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log workspace_audit_log_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_audit_log_insert ON public.workspace_audit_log FOR INSERT WITH CHECK (((EXISTS ( SELECT 1
   FROM public.workspace_members wm
  WHERE ((wm.workspace_id = workspace_audit_log.workspace_id) AND (wm.user_id = public.app_current_user_id())))) OR ((workspace_id = '00000000-0000-0000-0000-000000000000'::uuid) AND (actor_id = public.app_current_user_id()))));


--
-- Name: workspace_audit_log_partitioned; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2026_11; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2026_11 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2026_12; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2026_12 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_01; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_01 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_02; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_02 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_03; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_03 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_04; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_04 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_05; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_05 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_06; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_06 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_07; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_07 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_08; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_08 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_09; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_09 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_10; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_10 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_11; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_11 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2027_12; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2027_12 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log_partitioned_2028_01; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_audit_log_partitioned_2028_01 ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_audit_log workspace_audit_log_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_audit_log_select ON public.workspace_audit_log FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_audit_log.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('audit.read'::text = ANY (r.permissions))))));


--
-- Name: workspace_dek_envelopes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_dek_envelopes ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_dek_envelopes workspace_dek_envelopes_select_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_dek_envelopes_select_self ON public.workspace_dek_envelopes FOR SELECT USING ((principal_id = public.app_current_user_id()));


--
-- Name: workspace_dek_envelopes workspace_dek_envelopes_update_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_dek_envelopes_update_self ON public.workspace_dek_envelopes FOR UPDATE USING ((principal_id = public.app_current_user_id()));


--
-- Name: workspace_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_invites workspace_invites_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_invites_insert ON public.workspace_invites FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_invites.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('members.invite'::text = ANY (r.permissions))))));


--
-- Name: workspace_invites workspace_invites_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_invites_select ON public.workspace_invites FOR SELECT USING (((workspace_id IN ( SELECT wm.workspace_id
   FROM public.workspace_members wm
  WHERE (wm.user_id = public.app_current_user_id()))) OR ((email)::text = ( SELECT profiles.email
   FROM public.profiles
  WHERE (profiles.id = public.app_current_user_id())))));


--
-- Name: workspace_invites workspace_invites_update_resolve; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_invites_update_resolve ON public.workspace_invites FOR UPDATE USING ((((email)::text = ( SELECT profiles.email
   FROM public.profiles
  WHERE (profiles.id = public.app_current_user_id()))) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_invites.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('members.invite'::text = ANY (r.permissions)))))));


--
-- Name: workspace_join_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_join_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_join_requests workspace_join_requests_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_join_requests_insert ON public.workspace_join_requests FOR INSERT WITH CHECK ((requester_id = public.app_current_user_id()));


--
-- Name: workspace_join_requests workspace_join_requests_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_join_requests_select ON public.workspace_join_requests FOR SELECT USING (((requester_id = public.app_current_user_id()) OR (EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_join_requests.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('members.approve'::text = ANY (r.permissions)))))));


--
-- Name: workspace_join_requests workspace_join_requests_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_join_requests_update ON public.workspace_join_requests FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_join_requests.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('members.approve'::text = ANY (r.permissions))))));


--
-- Name: workspace_key_rotation_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_key_rotation_log ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_key_rotation_log workspace_key_rotation_log_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_key_rotation_log_select_admin ON public.workspace_key_rotation_log FOR SELECT USING ((EXISTS ( SELECT 1
   FROM (public.workspace_members wm
     JOIN public.workspace_roles r ON (((r.workspace_id = wm.workspace_id) AND (r.key = wm.role_key))))
  WHERE ((wm.workspace_id = workspace_key_rotation_log.workspace_id) AND (wm.user_id = public.app_current_user_id()) AND ('audit.read'::text = ANY (r.permissions))))));


--
-- Name: workspace_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_members ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_members workspace_members_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_members_delete ON public.workspace_members FOR DELETE USING ((public.has_workspace_permission(workspace_id, 'members.manage'::text) OR (user_id = public.app_current_user_id())));


--
-- Name: workspace_members workspace_members_insert_invite; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_members_insert_invite ON public.workspace_members FOR INSERT WITH CHECK (public.has_workspace_permission(workspace_id, 'members.invite'::text));


--
-- Name: workspace_members workspace_members_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_members_select ON public.workspace_members FOR SELECT USING (public.is_workspace_member(workspace_id));


--
-- Name: workspace_members workspace_members_update_manage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_members_update_manage ON public.workspace_members FOR UPDATE USING ((public.has_workspace_permission(workspace_id, 'members.manage'::text) OR (user_id = public.app_current_user_id())));


--
-- Name: workspace_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspace_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_roles workspace_roles_delete_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_roles_delete_owner ON public.workspace_roles FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = workspace_roles.workspace_id) AND (w.owner_id = public.app_current_user_id())))));


--
-- Name: workspace_roles workspace_roles_insert_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_roles_insert_owner ON public.workspace_roles FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = workspace_roles.workspace_id) AND (w.owner_id = public.app_current_user_id())))));


--
-- Name: workspace_roles workspace_roles_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_roles_select ON public.workspace_roles FOR SELECT USING ((workspace_id IN ( SELECT wm.workspace_id
   FROM public.workspace_members wm
  WHERE (wm.user_id = public.app_current_user_id()))));


--
-- Name: workspace_roles workspace_roles_update_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspace_roles_update_owner ON public.workspace_roles FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.workspaces w
  WHERE ((w.id = workspace_roles.workspace_id) AND (w.owner_id = public.app_current_user_id())))));


--
-- Name: workspaces; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;

--
-- Name: workspaces workspaces_delete_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspaces_delete_owner ON public.workspaces FOR DELETE USING ((owner_id = public.app_current_user_id()));


--
-- Name: workspaces workspaces_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspaces_insert ON public.workspaces FOR INSERT WITH CHECK ((owner_id = public.app_current_user_id()));


--
-- Name: workspaces workspaces_select_members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspaces_select_members ON public.workspaces FOR SELECT USING ((public.is_workspace_member(id) AND (deleted_at IS NULL)));


--
-- Name: workspaces workspaces_select_searchable; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspaces_select_searchable ON public.workspaces FOR SELECT USING (((searchable = true) AND (deleted_at IS NULL)));


--
-- Name: workspaces workspaces_update_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY workspaces_update_owner ON public.workspaces FOR UPDATE USING ((owner_id = public.app_current_user_id()));


--
-- PostgreSQL database dump complete
--

\unrestrict Z2o837VheEWn140GA087PzmMoqHpef97Jji074p9WcK0XBiBVsDt4vm6AySw10a

