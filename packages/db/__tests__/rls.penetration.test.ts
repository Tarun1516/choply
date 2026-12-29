// C5 — RLS penetration test (REAL, runs on embedded Postgres).
// Two live users: every assertion executes as one authenticated role with
// app.user_id set (the same identity the API binds per request after Clerk
// JWT verify — see apps/api/src/db.ts bindRlsUser and drizzle/
// 0007_neon_rls_session_var.sql), proving cross-user isolation row by row.
// No placeholders: a dropped policy fails loudly here.
//
// Runs anywhere (embedded-postgres is a devDependency, no DATABASE_URL or
// docker needed). If the embedded binary is unavailable the suite skips
// with a warning instead of faking a pass.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dbDir = resolve(here, '..');
const PORT = 55434;
const DATA_DIR = '/tmp/choply_rls_pen';
const SUPER_URL = `postgres://postgres:postgres@localhost:${PORT}/postgres`;

const USER_A = '00000000-0000-0000-0000-aaaaaaaaaaaa';
const USER_B = '00000000-0000-0000-0000-bbbbbbbbbbbb';

let PoolCtor: typeof import('pg').Pool | null = null;
let EmbeddedPostgresCtor: (new (opts: Record<string, unknown>) => {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}) | null = null;
let available = false;
let superPool: import('pg').Pool | null = null;

function sqlFile(path: string): string {
  return readFileSync(path, 'utf8');
}

/** Strip statements stock Postgres 18 can't run (pgvector is enabled on managed Postgres). */
function patchSql(sql: string): string {
  return sql
    .replace(/vector\(3072\)/g, 'text')
    .replace(/create extension if not exists vector;/gi, '')
    .replace(/create index if not exists memories_embedding_hnsw[\s\S]*?with \([^\n]*\n?\);/gi, '');
}

beforeAll(async () => {
  try {
    ({ Pool: PoolCtor } = await import('pg'));
    ({ default: EmbeddedPostgresCtor } = await import('embedded-postgres'));
  } catch {
    console.warn('embedded-postgres or pg unavailable — RLS pen-test skipped (no fake pass).');
    return;
  }
  try {
    rmSync(DATA_DIR, { recursive: true, force: true });
    const pg = new EmbeddedPostgresCtor!({
      databaseDir: DATA_DIR,
      user: 'postgres',
      password: 'postgres',
      port: PORT,
      persistent: false,
    });
    await pg.initialise();
    await pg.start();
    (globalThis as Record<string, unknown>).__choply_pen_pg = pg;

    superPool = new PoolCtor!({ connectionString: SUPER_URL });
    // Stock-Postgres extensions the schema expects (managed Postgres pre-installs).
    await superPool.query('create extension if not exists citext; create extension if not exists pg_trgm;');
    // Legacy auth.uid() shim (older historical migrations may still
    // references it; current RLS uses app_current_user_id() instead — Neon
    // has no auth schema). Kept so the historical migration applies cleanly.
    await superPool.query('create schema if not exists auth');
    await superPool.query(`create or replace function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;`);
    // Neon RLS identity helper (drizzle/0007): reads app.user_id bound per
    // request by the API after Clerk verify. Fail-closed → NULL denies.
    await superPool.query(sqlFile(resolve(dbDir, 'drizzle/0007_neon_rls_session_var.sql')));
    // Managed-Postgres built-in roles: several policies are scoped `TO authenticated`,
    // which must exist at CREATE POLICY time and match via membership.
    await superPool.query(`create role anon with nologin;
      create role authenticated with nologin;
      create role service_role with nologin;`);
    // Schema: base + migrations + hardening (patched) + RLS.
    // Order matters: tables before policies that reference them.
    const files = [
      'drizzle/0000_fluffy_vertigo.sql',
      'drizzle/0001_vault_rotation_ingredient_idx.sql',
      'drizzle/0002_enterprise_m6.sql',
      'drizzle/0003_cook_together_messages.sql',
      'drizzle/0004_user_blocks.sql',
      'drizzle/0005_minutes_budget.sql',
      'drizzle/0008_profiles_clerk_id.sql',
      'drizzle/0012_schema_drift_columns.sql',
      'drizzle/0014_vault_archives.sql',
      'sql/hardening.sql',
      // 0021 adds addon_purchases.provider_reference (+ its unique index) and
      // is referenced by rls/service.sql's invoice-ownership definer, so the
      // abbreviated harness list must include it or the RLS apply aborts.
      'drizzle/0021_addon_purchase_crediting.sql',
      // 0032 references community tables (cook_along_events FK) that the
      // abbreviated harness list only creates via hardening.sql — so it runs
      // AFTER hardening here. In production the full migration set (0025)
      // creates those tables, so journal order is fine.
      'drizzle/0032_new_features.sql',
      // 0037 creates the provider-connection tables. The harness applies every
      // rls/*.sql file below, and personal.sql carries policies for these
      // tables — without the migration here the `alter table … enable row
      // level security` fails and the whole boot aborts.
      'drizzle/0037_provider_connections.sql',
      // 0039 adds communities / community_members and the channel kind/community
      // columns the community-spaces routes write to. personal.sql now guards
      // the community policies with to_regclass, so this is also safe on an
      // older database.
      'drizzle/0039_community_spaces.sql',
      // 0036 defines can_view_channel / is_channel_moderator (the harness
      // otherwise only gets them from personal.sql, which runs after these
      // migrations) and 0047's policies call can_view_channel, so the helpers
      // must exist first. 0036 is idempotent (create or replace / if exists).
      'drizzle/0036_community_rls.sql',
      // 0047 adds channels.paid and the subscription tables that
      // can_view_channel's paid gate (in personal.sql) now reads: without it
      // the gate function fails to compile and the whole RLS apply aborts.
      'drizzle/0047_creator_subscriptions.sql',
      // 0045 creates community_invites and notifications; 0050's
      // accept_community_invite()/notify_* functions reference them.
      'drizzle/0045_community_social.sql',
      // 0050 adds profiles.username, the channel/community role settings and
      // the channel_invites / dm_requests / member_removal_requests tables
      // that personal.sql's newest block policies. It must run before the RLS
      // files (which guard on to_regclass but need the tables to test the new
      // policies against real rows).
      'drizzle/0050_community_roles_dm_privacy.sql',
      // 0057 creates the automation tables personal.sql writes policies for.
      'drizzle/0057_automations.sql',
    ];
    for (const f of files) {
      await superPool.query(patchSql(sqlFile(resolve(dbDir, f))));
    }
    // Roles BEFORE the RLS files: rls/service.sql grants EXECUTE on its
    // definer functions to app_user, and personal.sql sets column grants for
    // app_user / app_user_privileged, so both roles must already exist (in
    // production the login roles are created before migrations run).
    await superPool.query(`create role app_user with nologin;
      grant authenticated to app_user;
      grant app_user to postgres;
      create role app_user_privileged with nologin noinherit;
      grant authenticated to app_user_privileged;
      grant app_user to app_user_privileged;
      grant app_user_privileged to postgres;`);
    for (const f of ['rls/personal.sql', 'rls/workspaces.sql', 'rls/public.sql', 'rls/service.sql']) {
      await superPool.query(sqlFile(resolve(dbDir, f)));
    }
    // The app role's table grants normally come from neon-app-role.ts BEFORE
    // db:rls (which then narrows profiles). Re-apply the same order here so
    // the harness cannot mask a column-privilege bug by granting after.
    await superPool.query(`grant all privileges on all tables in schema public to app_user;
      grant all privileges on all tables in schema public to app_user_privileged;`);
    await superPool.query(`revoke select on profiles from app_user;`);
    await superPool.query(`do $$
      declare cols text;
      begin
        select string_agg(quote_ident(attname), ', ' order by attnum) into cols
        from pg_attribute
        where attrelid = 'public.profiles'::regclass and attnum > 0 and not attisdropped and attname <> 'email';
        execute format('grant select (%s) on profiles to app_user', cols);
      end $$;`);
    await superPool.query(`grant insert, update, delete on profiles to app_user;
      grant select on profiles to app_user_privileged;`);

    // Seed as superuser (bypasses RLS — exactly what we want for fixtures).
    await superPool.query(`insert into profiles (id, display_name) values ('${USER_A}', 'User A'), ('${USER_B}', 'User B');`);
    await superPool.query(`insert into recipes (owner_id, created_by, title) values ('${USER_A}', '${USER_A}', 'A secret recipe');`);
    await superPool.query(`insert into pantry_items (owner_id, quantity, unit, custom_name) values ('${USER_A}', 2, 'kg', 'A onions');`);
    await superPool.query(`insert into memories (owner_id, kind, content, occurred_at) values ('${USER_A}', 'cook', 'A cooked dal', now());`);
    await superPool.query(`insert into inbox_items (user_id, type) values ('${USER_A}', 'activity');`);
    await superPool.query(`insert into workspaces (owner_id, name, type, searchable) values ('${USER_A}', 'A kitchen', 'home', false) returning id;`);
    await superPool.query(`insert into workspace_members (workspace_id, user_id, role_key)
      select id, '${USER_A}', 'owner' from workspaces where name = 'A kitchen';`);
    available = true;
  } catch (e) {
    console.warn('RLS pen-test setup failed, skipping:', e instanceof Error ? e.message : e);
    available = false;
  }
}, 180000);

afterAll(async () => {
  await superPool?.end().catch(() => undefined);
  const pg = (globalThis as Record<string, unknown>).__choply_pen_pg as { stop(): Promise<void> } | undefined;
  await pg?.stop().catch(() => undefined);
  rmSync(DATA_DIR, { recursive: true, force: true });
}, 60000);

/** Run fn as an authenticated app user (RLS enforced, like API Clerk JWT binding).
 *  Uses SET ROLE (superuser pool grants membership once) so no role-login
 *  credentials are needed; RLS applies to app_user as a non-superuser. */
async function asUser<T>(userId: string, fn: (q: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) => Promise<T>): Promise<T> {
  return asRole('app_user', userId, fn);
}

/** Like asUser but on the privileged sibling (email column readable). */
async function asPrivileged<T>(userId: string, fn: (q: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) => Promise<T>): Promise<T> {
  return asRole('app_user_privileged', userId, fn);
}

async function asRole<T>(role: string, userId: string, fn: (q: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>) => Promise<T>): Promise<T> {
  const client = await superPool!.connect();
  try {
    await client.query(`SET ROLE ${role}`);
    await client.query(`SELECT set_config('app.user_id', '${userId}', false)`);
    return await fn(async (text, params) => {
      const r = await client.query(text, (params ?? []) as unknown[]);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.rowCount };
    });
  } finally {
    // Pooled connections carry session state — reset before release or the
    // next superPool borrower would still be ROLE app_user with B's identity.
    await client.query('RESET ROLE; SELECT set_config(\'app.user_id\', \'\', false);').catch(() => undefined);
    client.release();
  }
}

describe('RLS penetration (C5) — live cross-user isolation on embedded Postgres', () => {
  it('pen-test harness booted embedded Postgres (fail-loud, never a silent skip)', () => {
    expect(available).toBe(true);
  });

  it('user B cannot read user A recipes', async () => {
    const rows = await asUser(USER_B, async (q) => (await q(`select id from recipes where owner_id = '${USER_A}'`)).rows);
    expect(rows).toHaveLength(0);
  });

  it('user A reads own recipe', async () => {
    const rows = await asUser(USER_A, async (q) => (await q(`select id from recipes where owner_id = '${USER_A}'`)).rows);
    expect(rows).toHaveLength(1);
  });

  it('user B cannot insert a recipe owned by A (42501)', async () => {
    await expect(
      asUser(USER_B, async (q) => q(`insert into recipes (owner_id, created_by, title) values ('${USER_A}', '${USER_B}', 'stolen')`)),
    ).rejects.toThrow(/42501|policy|permission/i);
  });

  it('user B update of A pantry item touches 0 rows', async () => {
    const r = await asUser(USER_B, async (q) => q(`update pantry_items set quantity = 99 where owner_id = '${USER_A}'`));
    expect(r.rowCount).toBe(0);
    const still = await asUser(USER_A, async (q) => (await q(`select quantity::text as q from pantry_items where owner_id = '${USER_A}'`)).rows);
    expect(still[0]!.q).toBe('2');
  });

  it('user B delete of A memory touches 0 rows', async () => {
    const r = await asUser(USER_B, async (q) => q(`delete from memories where owner_id = '${USER_A}'`));
    expect(r.rowCount).toBe(0);
    const still = await asUser(USER_A, async (q) => (await q(`select id from memories where owner_id = '${USER_A}'`)).rows);
    expect(still).toHaveLength(1);
  });

  it('user B cannot read A profile or inbox', async () => {
    const prof = await asUser(USER_B, async (q) => (await q(`select id from profiles where id = '${USER_A}'`)).rows);
    expect(prof).toHaveLength(0);
    const inbox = await asUser(USER_B, async (q) => (await q(`select id from inbox_items where user_id = '${USER_A}'`)).rows);
    expect(inbox).toHaveLength(0);
  });

  it('profile email is a column privilege: ordinary role denied, privileged role allowed', async () => {
    // Even a caller who can read the row (here: their own) cannot select email
    // on the ordinary connection...
    await expect(
      asUser(USER_A, async (q) => q(`select email from profiles where id = '${USER_A}'`)),
    ).rejects.toThrow(/permission denied/i);
    // ...but the non-email columns still work...
    const safe = await asUser(USER_A, async (q) => (await q(`select id, display_name from profiles where id = '${USER_A}'`)).rows);
    expect(safe).toHaveLength(1);
    // ...and the privileged role (SCIM/admin/billing) may read email.
    const privileged = await asPrivileged(USER_A, async (q) => (await q(`select email from profiles where id = '${USER_A}'`)).rows);
    expect(privileged).toHaveLength(1);
  });

  it('workspace isolation: non-member B sees nothing, member B reads but cannot delete', async () => {
    const ws = await asUser(USER_A, async (q) => (await q(`select id from workspaces where owner_id = '${USER_A}'`)).rows);
    expect(ws).toHaveLength(1);
    const wsId = ws[0]!.id as string;
    const blind = await asUser(USER_B, async (q) => (await q(`select id from workspaces where id = '${wsId}'`)).rows);
    expect(blind).toHaveLength(0);
    // Owner adds B as a member (superuser bypasses RLS for the fixture write).
    await superPool!.query(`insert into workspace_members (workspace_id, user_id, role_key) values ('${wsId}', '${USER_B}', 'member')`);
    const member = await asUser(USER_B, async (q) => (await q(`select id from workspaces where id = '${wsId}'`)).rows);
    expect(member).toHaveLength(1);
    const del = await asUser(USER_B, async (q) => q(`delete from workspaces where id = '${wsId}'`));
    expect(del.rowCount).toBe(0);
  });

  it('searchable workspaces are visible to non-members (join-request discovery)', async () => {
    await superPool!.query(
      `insert into workspaces (owner_id, name, type, searchable) values ('${USER_A}', 'Open kitchen', 'home', true)`,
    );
    const seen = await asUser(USER_B, async (q) => (await q(`select id from workspaces where name = 'Open kitchen'`)).rows);
    expect(seen).toHaveLength(1);
  });
});
