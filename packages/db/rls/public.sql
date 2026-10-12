-- ── RLS: public share-link read path (docs/05-Data-Model §11, FR-6.1) ──
-- Share-link access goes through the security-definer function get_shared_recipe();
-- the token itself never touches the server (hash-only lookup, key in URL fragment).

-- Read-only projection for the public web viewer — returns only metadata +
-- the recipient envelope. Revoked/expired links excluded.
create or replace function get_shared_recipe(token_hash bytea)
returns table (
  recipe_id uuid,
  title text,
  thumbnail_url text,
  permission text,
  vault_encrypted boolean,
  body jsonb,
  wrapped_rck bytea
)
language sql security definer set search_path = public as $$
  select
    sl.recipe_id,
    r.title,
    r.thumbnail_url,
    sl.permission,
    r.vault_encrypted,
    case when r.vault_encrypted then null else r.body end as body,
    rke.wrapped_rck
  from share_links sl
  join recipes r on r.id = sl.recipe_id
  left join recipe_key_envelopes rke
    on rke.recipe_id = sl.recipe_id and rke.principal_type = 'link' and rke.principal_id = sl.id
  where sl.token_hash = get_shared_recipe.token_hash
    and sl.revoked_at is null
    and (sl.expires_at is null or sl.expires_at > now())
    and r.deleted_at is null
$$;

-- Voice-note playback (FR-1.6): the API verifies the HMAC playback token
-- first, then resolves the R2 object key through this definer function —
-- voice_notes itself stays self-only under RLS. Returning a bare object key
-- leaks nothing: the R2 credentials never leave the worker.
create or replace function get_voice_audio_key(p_note_id uuid)
returns text
language sql security definer set search_path = public as $$
  select r2_key from voice_notes where id = p_note_id and r2_key <> ''
$$;
