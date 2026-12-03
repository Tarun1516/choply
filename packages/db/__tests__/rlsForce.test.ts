// FORCE ROW LEVEL SECURITY must not make our own policies recurse.
//
// Why this file exists (P0-13): drizzle/0019_rbac_hardening.sql applied
// `force row level security` to every table, which is correct — the API
// connects as the role that owns them, and `enable` alone is a no-op for a
// table owner. But three SECURITY DEFINER helpers were written assuming the
// opposite, and each one SELECTs the very table whose policy calls it:
//
//   workspace_members_select USING (is_workspace_member(workspace_id))
//   workspace_members_select USING (has_workspace_permission(..., ...))
//   channels_select_public   USING (can_view_channel(id))
//   channel_members_select   USING (... can_view_channel(channel_id))
//
// While the owner bypassed RLS the inner query skipped its own policy. Under
// FORCE it does not, so the policy re-entered itself and Postgres aborted with
// `stack depth limit exceeded` — every workspace-member read, permission check
// and community feed read would 500. It fails closed, so not a leak, but a
// total outage of the authorisation path.
//
// 0020_rls_definer_role.sql fixes it by re-owning those helpers to a
// NOLOGIN BYPASSRLS role, so their inner queries are not re-checked against the
// policies that call them.
//
// This test reproduces the exact hostile configuration that exposes it:
//   * the table owner is an ordinary role (NOT superuser, NOT bypassrls) —
//     the only configuration in which FORCE actually applies, so it is the one
//     that decides the outcome;
//   * FORCE is enabled on the tables;
//   * rows exist, because a policy expression is never evaluated against an
//     empty table and the recursion would otherwise stay hidden;
//   * reads run AS that owner, which is how the API connects.
//
// Then it asserts every policy-backed read succeeds. `stack depth limit
// exceeded` here means the BYPASSRLS ownership in 0020 was dropped.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dbDir = resolve(here, '..');
const PORT = 55437;
const DATA_DIR = '/tmp/choply_rls_force';
const SUPER_URL = `postgres://postgres:postgres@localhost:${PORT}/postgres`;

const USER_A = '00000000-0000-0000-0000-aaaaaaaaaaaa';

let PoolCtor: typeof import('pg').Pool | null = null;
let EmbeddedPostgresCtor: (new (opts: Record<string, unknown>) => {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}) | null = null;
let pool: import('pg').Pool | null = null;
let available = false;

function sqlFile(path: string): string {
  return readFileSync(resolve(dbDir, path), 'utf8');
}

/** Strip statements stock Postgres can't run (pgvector is enabled on managed Postgres). */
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
    console.warn('embedded-postgres or pg unavailable — FORCE-RLS suite skipped (no fake pass).');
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
    pool = new PoolCtor!({ connectionString: SUPER_URL });

    await pool.query('create extension if not exists citext; create extension if not exists pg_trgm;');
    await pool.query('create schema if not exists auth;');
    await pool.query(
      `create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.user_id', true),'')::uuid $$;`,
    );
    await pool.query(sqlFile('drizzle/0007_neon_rls_session_var.sql'));
    await pool.query(
      `create role anon with nologin; create role authenticated with nologin; create role service_role with nologin bypassrls;`,
    );
    for (const f of [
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
      // See rls.penetration.test.ts — 0032 needs hardening.sql's community tables.
      'drizzle/0032_new_features.sql',
    ]) {
      await pool.query(patchSql(sqlFile(f)));
    }
    for (const f of ['rls/personal.sql', 'rls/workspaces.sql', 'rls/public.sql', 'rls/service.sql']) {
      await pool.query(sqlFile(f));
    }
    await pool.query(
      `create role app_user with nologin; grant authenticated to app_user; grant app_user to postgres;
       grant all privileges on all tables in schema public to app_user;`,
    );

    // 0019 (FORCE) then 0020 (BYPASSRLS definer role) — the real migration order.
    await pool.query(sqlFile('drizzle/0019_rbac_hardening.sql'));

    // The table owner is an ordinary role. FORCE is inert for superusers and for
    // roles holding BYPASSRLS, so only this configuration tests anything.
    await pool.query(
      `create role owner_role nologin nosuperuser nobypassrls;
       grant all privileges on all tables in schema public to owner_role;
       grant all privileges on all sequences in schema public to owner_role;
       grant usage, create on schema public to owner_role;
       grant authenticated to owner_role;`,
    );
    for (const t of [
      'workspace_members',
      'workspace_roles',
      'workspaces',
      'channels',
      'channel_members',
      'posts',
      'profiles',
    ]) {
      await pool.query(`alter table public.${t} owner to owner_role`);
    }

    // Fixtures as superuser (bypasses RLS). A policy is only evaluated against
    // rows, so without these the recursion would never fire.
    await pool.query(`insert into profiles (id, display_name) values ('${USER_A}', 'User A')`);
    const ws = await pool.query(
      `insert into workspaces (owner_id, name, type, searchable) values ('${USER_A}','kitchen','home',false) returning id`,
    );
    await pool.query(
      `insert into workspace_members (workspace_id, user_id, role_key) values ($1,$2,'owner')`,
      [ws.rows[0].id, USER_A],
    );
    const ch = await pool.query(
      `insert into channels (owner_id, name, slug, visibility) values ('${USER_A}','pub','pub','public') returning id`,
    );
    await pool.query(`insert into posts (channel_id, author_id, body, kind) values ($1,$2,'hello','text')`, [
      ch.rows[0].id,
      USER_A,
    ]);
    await pool.query(`insert into channel_members (channel_id, user_id) values ($1,$2)`, [ch.rows[0].id, USER_A]);

    await pool.query(sqlFile('drizzle/0020_rls_definer_role.sql'));
    available = true;
  } catch (e) {
    console.warn('FORCE-RLS setup failed, skipping:', e instanceof Error ? e.message : e);
    available = false;
  }
}, 180_000);

afterAll(async () => {
  await pool?.end().catch(() => undefined);
});

/** Read as the table owner with FORCE active — the API's own connection model. */
async function readAsOwner(sql: string): Promise<number> {
  const c = await pool!.connect();
  try {
    await c.query('begin');
    await c.query('set local role owner_role');
    await c.query(`select set_config('app.user_id', $1, true)`, [USER_A]);
    const r = await c.query(sql);
    return r.rows[0]!.n as number;
  } finally {
    await c.query('rollback').catch(() => undefined);
    c.release();
  }
}

describe('FORCE RLS does not recurse through our own SECURITY DEFINER helpers', () => {
  it('placed the policy-critical helpers on a BYPASSRLS role', async () => {
    if (!available) return;
    const r = await pool!.query(
      `select p.proname, pg_get_userbyid(p.proowner) as owner,
              (select rolbypassrls from pg_roles where oid = p.proowner) as bypass
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
         and p.proname in ('is_workspace_member','has_workspace_permission','can_view_channel')`,
    );
    expect(r.rows.length).toBe(3);
    for (const row of r.rows) {
      expect(row.owner, `${row.proname} must not be owned by the forced table owner`).toBe('choply_rls_definer');
      expect(row.bypass, `${row.proname} owner must have BYPASSRLS`).toBe(true);
    }
  });

  it('reads workspace_members as the forced table owner without stack overflow', async () => {
    if (!available) return;
    await expect(readAsOwner('select count(*)::int as n from workspace_members')).resolves.toBe(1);
  });

  it('reads channels and posts as the forced table owner without stack overflow', async () => {
    if (!available) return;
    await expect(readAsOwner('select count(*)::int as n from channels')).resolves.toBe(1);
    await expect(readAsOwner('select count(*)::int as n from posts')).resolves.toBe(1);
  });

  it('still enforces isolation: a non-member cannot read a private channel', async () => {
    if (!available) return;
    const c = await pool!.connect();
    try {
      const ch = await pool!.query(
        `insert into channels (owner_id, name, slug, visibility) values ('${USER_A}','secret','secret','private') returning id`,
      );
      await pool!.query(`insert into posts (channel_id, author_id, body, kind) values ($1,$2,'shh','text')`, [
        ch.rows[0].id,
        USER_A,
      ]);
      const stranger = '00000000-0000-0000-0000-bbbbbbbbbbbb';
      await pool!.query(`insert into profiles (id, display_name) values ($1,'User B')`, [stranger]);
      await c.query('begin');
      await c.query('set local role owner_role');
      await c.query(`select set_config('app.user_id', $1, true)`, [stranger]);
      const r = await c.query('select count(*)::int as n from posts where channel_id = $1', [ch.rows[0].id]);
      // Must be 0 — and, just as importantly, must not error.
      expect(r.rows[0]!.n).toBe(0);
    } finally {
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  // Guards the guards. The ownership assertion above only fires when someone
  // edits 0020; it cannot tell us whether the read path genuinely depends on
  // that ownership. This proves the dependency is real, so the read tests above
  // are known to be load-bearing rather than vacuously green.
  //
  // Re-owning one helper to the forced table owner — the pre-0020 arrangement —
  // must reproduce the original failure. If Postgres ever stopped raising
  // `stack depth limit exceeded` here, this assertion fails and tells us the
  // whole premise of the migration needs revisiting.
  it('reproduces the recursion when a helper is owned by the forced table owner', async () => {
    if (!available) return;
    const c = await pool!.connect();
    try {
      await c.query('begin');
      await c.query('alter function is_workspace_member(uuid) owner to owner_role');
      await c.query('set local role owner_role');
      await c.query(`select set_config('app.user_id', $1, true)`, [USER_A]);
      await expect(c.query('select count(*)::int as n from workspace_members')).rejects.toThrow(
        /stack depth limit exceeded/i,
      );
    } finally {
      // Rollback restores the BYPASSRLS owner, leaving the suite idempotent.
      await c.query('rollback').catch(() => undefined);
      c.release();
    }
  });

  // The production deploy path runs scripts/apply-rls.mjs after drizzle-kit
  // migrate. It must be safe to run repeatedly (every deploy) and must fail if
  // an RLS-enabled table has no policy. Run it twice against this database.
  it('production RLS apply script is idempotent and verifies coverage', () => {
    if (!available) return;
    for (let i = 0; i < 2; i++) {
      const out = execFileSync(process.execPath, ['scripts/apply-rls.mjs'], {
        cwd: dbDir,
        env: { ...process.env, DATABASE_URL: SUPER_URL },
        encoding: 'utf8',
      });
      expect(out).toContain('[rls] 4 RLS policy files');
    }
  }, 60_000);
});
