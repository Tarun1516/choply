-- 0030_share_viewer_definer.sql — the public share-link viewer routes queried
-- share_links/recipes directly and got zero rows under RLS (the only SELECT
-- policy is creator-scoped), so every public link 404'd. They now go through
-- the get_shared_recipe() SECURITY DEFINER function — upgraded here to also
-- aggregate ingredients/steps from the child tables (the JSON viewer rendered
-- "(none listed)" because those live outside recipes.body) and to expose the
-- link state so revoked/expired still answer with their specific errors.
-- record_share_view() gives the viewer an RLS-safe way to bump view_count.

create or replace function get_shared_recipe(token_hash bytea)
returns table (
  link_id uuid,
  recipe_id uuid,
  title text,
  thumbnail_url text,
  cuisine text,
  permission text,
  vault_encrypted boolean,
  body jsonb,
  wrapped_rck bytea,
  preview_blob text,
  preview_key_salt bytea,
  state text
)
language sql security definer set search_path = public as $$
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

create or replace function record_share_view(p_link_id uuid)
returns void
language sql security definer set search_path = public as $$
  update share_links set view_count = view_count + 1 where id = p_link_id;
$$;
