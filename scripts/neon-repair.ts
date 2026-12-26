#!/usr/bin/env -S npx tsx
/**
 * neon-repair.ts — repair the two database metadata layers that drizzle-kit
 * does not own, on whatever database `DATABASE_URL` (repo-root `.env`) points at.
 *
 * WHY THIS EXISTS
 * ---------------
 * The Neon database was once at "migration 0000 applied, nothing else". It was
 * repaired by replaying every `packages/db/drizzle/*.sql` in filename order with
 * tolerance for already-existing objects, which produced a correct *schema* but
 * left two pieces of metadata wrong:
 *
 *   1. THE MIGRATION LEDGER — `drizzle.__drizzle_migrations` was EMPTY while the
 *      schema it is supposed to describe was fully applied. drizzle-kit decides
 *      what to run from that table alone, so an empty ledger makes every
 *      migration "pending" and `npx drizzle-kit migrate` tries to replay 0000
 *      against tables that already exist.
 *
 *      The exact algorithm, read out of the installed packages rather than
 *      guessed (drizzle-orm@0.45.4 `pg-core/dialect.js#migrate` +
 *      `dist/migrator.js#readMigrationFiles`):
 *
 *        · each journal entry `<idx, when, tag>` maps to the file
 *          `<migrationsFolder>/<tag>.sql`;
 *        · `hash`       = sha256(hex) of the WHOLE FILE CONTENTS, utf-8;
 *        · `created_at` = the journal entry's `when` (folderMillis), bigint;
 *        · drizzle reads `... order by created_at desc limit 1` and applies a
 *          migration only when `lastDbMigration.created_at < entry.when`
 *          (or when the table is empty), then inserts `(hash, created_at)`.
 *
 *      So "nothing left to apply" == the ledger's max `created_at` is >= every
 *      journal `when`, and each row's hash matches its file. This tool writes
 *      exactly those rows (and nothing else) — it never invents timestamps.
 *
 *   2. THE RLS POLICY LAYER — `packages/db/rls/*.sql` is deliberately outside
 *      the drizzle journal (see the header of packages/db/scripts/apply-rls.mjs),
 *      so replaying the journal installs the FORCE-RLS flags from migrations
 *      0019/0025/0034/0036 but not the policies those flags depend on. The
 *      result is a pile of RLS-enabled tables whose only access path is a
 *      SECURITY DEFINER function. This tool applies the four policy files, in
 *      the same order and with the same idempotency rule as apply-rls.mjs.
 *
 * USAGE
 *   npx tsx scripts/neon-repair.ts backup            # pg_dump --schema-only + catalog JSON snapshot
 *   npx tsx scripts/neon-repair.ts migrations --dry-run   # re-apply half-done migration files
 *   npx tsx scripts/neon-repair.ts migrations --only 0034_rls_update_policies
 *   npx tsx scripts/neon-repair.ts ledger --dry-run  # show what would be written, then ROLLBACK
 *   npx tsx scripts/neon-repair.ts ledger --until 0030_daily_night_thrasher
 *   npx tsx scripts/neon-repair.ts ledger            # idempotent: inserts/updates only what is wrong
 *   npx tsx scripts/neon-repair.ts rls --dry-run
 *   npx tsx scripts/neon-repair.ts rls
 *   npx tsx scripts/neon-repair.ts verify            # read-only: ledger status + per-table RLS state
 *   npx tsx scripts/neon-repair.ts probe             # read/write/rollback test as the DATABASE_URL role
 *   npx tsx scripts/neon-repair.ts all               # backup -> migrations -> ledger -> rls -> verify -> probe
 *
 * Every mutating command runs inside ONE transaction and is safe to re-run:
 *   · migrations — replays only files whose sentinel object is missing.
 *   · ledger  — upserts the 38 journal rows; a second run reports every row "ok".
 *   · rls     — emits `drop policy if exists` before each `create policy`, so a
 *               policy can be redefined on every run instead of failing 42710.
 *
 * WHAT IT WILL NOT DO
 *   · No DROP TABLE / DROP COLUMN / TRUNCATE / DELETE of user data, ever.
 *   · No `force row level security` toggling (that is 0019/0025's job).
 *   · No new GRANTs beyond the ones already written in the migration/RLS files.
 *     The four RLS files contain no GRANT / ALTER DEFAULT PRIVILEGES statements
 *     at all — they only name the role `authenticated` in three
 *     `create policy ... to authenticated` clauses and three
 *     `revoke ... from authenticated` clauses, and 0034 ends with
 *     `grant execute on function public.resolve_report(...) to app_user`.
 *     Neither `authenticated` nor `app_user` exists on Neon (both are Supabase
 *     conventions), so this tool CREATES them as NOLOGIN/NOINHERIT: nothing can
 *     connect as them, they hold no schema USAGE and no table privileges, so
 *     those clauses are inert until a future app-role split deliberately grants
 *     them. Nothing was filtered out of the files — they are applied verbatim.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { parseEnv } from './parse-env';

// ─── paths ──────────────────────────────────────────────────────────────────
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const MIGRATIONS_DIR = resolve(ROOT, 'packages/db/drizzle');
const JOURNAL_PATH = resolve(MIGRATIONS_DIR, 'meta/_journal.json');
const RLS_DIR = resolve(ROOT, 'packages/db/rls');
/** Same order as packages/db/scripts/apply-rls.mjs — files depend on it. */
const RLS_FILES = ['personal.sql', 'workspaces.sql', 'public.sql', 'service.sql', 'moderation.sql'];
const BACKUP_DIR = resolve(HERE, 'backup');

/**
 * Roles the RLS files reference that are Supabase conventions, not Postgres
 * built-ins. Created NOLOGIN so the `create policy ... to <role>` /
 * `revoke ... from <role>` statements parse; nothing connects as them.
 */
const SUPABASE_STYLE_ROLES = new Set(['authenticated', 'anon', 'service_role', 'app_user']);

/** Tables that are intentionally policy-free (deny-all; definer functions are
 *  the only access path) or are partitions, which inherit the parent's shape. */
const DENY_ALL_TABLES = new Set([
  'ai_chats', 'ai_proposals', 'billing_events', 'calendar_entries', 'calendar_reminders',
  'cert_pins', 'channels', 'collection_recipes', 'collections', 'comments',
  'cook_together_messages', 'creator_earnings', 'creator_products', 'creator_profiles',
  'creator_purchases', 'devices', 'dietary_profiles', 'dish_cost_snapshots', 'eval_history',
  'heirloom_recordings', 'import_jobs', 'inbox_items', 'ingredient_names', 'ingredients',
  'likes', 'linked_accounts', 'memories', 'notification_preferences',
  'ondc_bap_configs', 'organization_members', 'organization_outlets', 'organizations',
  'pantry_items', 'pantry_transactions', 'partner_sessions', 'plans', 'posts', 'profiles',
  'recipe_key_envelopes', 'recipe_vault_archives', 'recipes', 'reports',
  'saml_configurations', 'savings_snapshots', 'session_compliance', 'session_events',
  'session_tasks', 'session_timers', 'shopping_cart_items', 'shopping_carts',
  'subscription_invoices', 'subscriptions', 'substitution_votes', 'substitutions',
  'technique_stats', 'usage_counters', 'user_blocks', 'user_key_backups',
  'user_public_keys', 'user_settings', 'voice_notes', 'workspace_audit_log',
  'workspace_dek_envelopes', 'workspace_invites', 'workspace_join_requests',
  'workspace_key_rotation_log', 'workspace_members', 'workspace_roles', 'workspaces',
]);

// ─── tiny cli helpers ───────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const command = argv[0] ?? 'verify';
const flag = (name: string): boolean => argv.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

function die(message: string): never {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

// ─── env / connection ───────────────────────────────────────────────────────
function loadEnv(): void {
  // Same parser and the same precedence as drizzle.config.ts: a shell-exported
  // value wins, then the repo-root .env.
  for (const file of [resolve(HERE, '.env'), resolve(ROOT, '.env')]) {
    if (!existsSync(file)) continue;
    for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}

function databaseUrl(): string {
  const url = process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL?.trim();
  if (!url) die('DATABASE_URL is required — set it in the repo-root .env or export it.');
  return url;
}

function isLocalUrl(url: string): boolean {
  return /(^|@)(localhost|127\.0\.0\.1)(:|\/)/.test(url);
}

async function connect(): Promise<pg.Client> {
  const url = databaseUrl();
  const client = new pg.Client({
    connectionString: url,
    // Neon requires TLS; a local embedded Postgres does not speak it.
    ssl: isLocalUrl(url) ? false : { rejectUnauthorized: true },
  });
  await client.connect();
  await client.query(`set statement_timeout = '120s'`);
  return client;
}

/** Describe the target without leaking the password. */
function describeTarget(url: string): string {
  try {
    const u = new URL(url);
    return `${u.username}@${u.hostname}${u.pathname}`;
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

// ─── journal ────────────────────────────────────────────────────────────────
interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

/** Read the journal and the migration files exactly the way drizzle does. */
function readMigrations(): { entries: JournalEntry[]; hashOf: (tag: string) => string } {
  const journal = JSON.parse(readFileSync(JOURNAL_PATH, 'utf8')) as { entries: JournalEntry[] };
  const entries = journal.entries.slice().sort((a, b) => a.idx - b.idx);
  const seen = new Set<number>();
  for (const e of entries) {
    if (seen.has(e.when)) {
      // drizzle keys "already applied" off created_at alone, so duplicate
      // `when` values would make the ledger ambiguous. Fail loudly instead.
      die(`journal entries share the same \`when\` (${e.when}); the ledger cannot be keyed on it.`);
    }
    seen.add(e.when);
  }
  const hashOf = (tag: string): string => {
    const file = resolve(MIGRATIONS_DIR, `${tag}.sql`);
    if (!existsSync(file)) die(`journal entry ${tag} has no backing file ${file}`);
    // sha256 over the raw utf-8 file contents — drizzle-orm/migrator.js.
    return createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex');
  };
  return { entries, hashOf };
}

/**
 * Objects whose existence proves a given migration really ran. Used by `ledger`
 * and `verify` so the ledger is not merely "made clean" but *checked against the
 * schema it claims to describe*. `null` = no cheap sentinel for that entry.
 */
const SENTINELS: Record<string, { kind: 'table' | 'column' | 'function' | 'index' | 'role'; name: string }> = {
  '0007_neon_rls_session_var': { kind: 'function', name: 'app_current_user_id' },
  '0013_vault_dek_backup': { kind: 'column', name: 'user_key_backups.dek_wrapped_b64' },
  '0014_vault_archives': { kind: 'table', name: 'recipe_vault_archives' },
  '0015_audit_retention_policy': { kind: 'column', name: 'workspaces.audit_retention_days' },
  '0016_webhook_principal_lookup': { kind: 'function', name: 'resolve_billing_principal' },
  '0018_submit_report': { kind: 'function', name: 'submit_report' },
  '0019_rbac_hardening': { kind: 'index', name: 'workspace_roles_workspace_id_key_uidx' },
  '0020_rls_definer_role': { kind: 'role', name: 'choply_rls_definer' },
  '0021_addon_purchase_crediting': { kind: 'column', name: 'addon_purchases.provider_reference' },
  '0022_recipe_tags': { kind: 'column', name: 'recipes.tags' },
  '0023_cart_item_quotes': { kind: 'column', name: 'shopping_cart_items.quotes' },
  '0024_calendar_exception_slot': { kind: 'table', name: 'calendar_exceptions' },
  '0025_hardening_objects': { kind: 'column', name: 'profiles.purge_at' },
  '0026_subscription_cancel_at_period_end': { kind: 'column', name: 'subscriptions.cancel_at_period_end' },
  '0027_recipe_title_source_partner_burn': { kind: 'column', name: 'recipes.title_source' },
  '0028_subscription_dunning_grace': { kind: 'column', name: 'subscriptions.grace_period_ends_at' },
  '0029_profile_vault_enabled_at': { kind: 'column', name: 'profiles.vault_enabled_at' },
  '0030_daily_night_thrasher': { kind: 'column', name: 'user_settings.partner_mode_sheet_seen' },
  '0031_share_viewer_definer': { kind: 'function', name: 'record_share_view' },
  '0032_new_features': { kind: 'table', name: 'savings_snapshots' },
  '0033_stormy_marrow': { kind: 'table', name: 'substitutions' },
  '0034_rls_update_policies': { kind: 'function', name: 'resolve_report' },
  '0035_recipe_search_tsv': { kind: 'column', name: 'recipes.search_tsv' },
  '0036_community_rls': { kind: 'function', name: 'is_channel_moderator' },
  '0037_provider_connections': { kind: 'table', name: 'provider_consents' },
};

async function sentinelExists(client: pg.Client, tag: string): Promise<boolean | null> {
  const sentinel = SENTINELS[tag];
  if (!sentinel) return null;
  let sql: string;
  switch (sentinel.kind) {
    case 'table':
      sql = `select 1 from information_schema.tables where table_schema='public' and table_name=$1`;
      return ((await client.query(sql, [sentinel.name])).rowCount ?? 0) > 0;
    case 'column': {
      const [table, column] = sentinel.name.split('.');
      sql = `select 1 from information_schema.columns where table_schema='public' and table_name=$1 and column_name=$2`;
      return ((await client.query(sql, [table, column])).rowCount ?? 0) > 0;
    }
    case 'function':
      sql = `select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname='public' and p.proname=$1`;
      return ((await client.query(sql, [sentinel.name])).rowCount ?? 0) > 0;
    case 'index':
      sql = `select 1 from pg_indexes where schemaname='public' and indexname=$1`;
      return ((await client.query(sql, [sentinel.name])).rowCount ?? 0) > 0;
    case 'role':
      sql = `select 1 from pg_roles where rolname=$1`;
      return ((await client.query(sql, [sentinel.name])).rowCount ?? 0) > 0;
  }
}

// ─── 1. backup ──────────────────────────────────────────────────────────────
function cmdBackup(): void {
  const url = databaseUrl();
  mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = resolve(BACKUP_DIR, `neon-schema-${stamp}.sql`);
  // --schema-only: DDL + policy + role-independent state, never row data.
  // --no-owner/--no-privileges: the dump must be re-loadable by a role that is
  // not neondb_owner/neon_service. Ownership is re-derived on restore.
  const args = [url, '--schema-only', '--no-owner', '--no-privileges', '-f', file];
  console.log(`[backup] pg_dump ${describeTarget(url)} --schema-only --no-owner --no-privileges -f ${file}`);
  const result = spawnSync('pg_dump', args, { encoding: 'utf8' });
  if (result.error) die(`pg_dump could not be executed: ${result.error.message}`);
  if (result.status !== 0) die(`pg_dump failed (exit ${result.status}):\n${result.stderr}`);
  console.log(`[backup] wrote ${file} (${readFileSync(file, 'utf8').length} bytes)`);
}

// ─── 2. ledger ──────────────────────────────────────────────────────────────
async function cmdLedger(dryRun: boolean): Promise<void> {
  const { entries, hashOf } = readMigrations();
  const until = opt('until');
  const upTo = until ? entries.findIndex((e) => e.tag === until) : entries.length - 1;
  if (until && upTo < 0) die(`--until ${until} is not a journal tag`);
  const targets = entries.slice(0, upTo + 1);

  const client = await connect();
  try {
    await client.query('begin');
    // Identical to pg-core/dialect.js — CREATE TABLE IF NOT EXISTS so this is
    // safe on a database drizzle has never touched.
    await client.query('create schema if not exists drizzle');
    await client.query(`create table if not exists drizzle.__drizzle_migrations (
      id serial primary key, hash text not null, created_at bigint
    )`);

    const before = await client.query<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations');
    const beforeCount = before.rows[0]?.n ?? 0;
    const existing = await client.query<{ id: number; hash: string; created_at: string | null }>(
      'select id, hash, created_at from drizzle.__drizzle_migrations',
    );
    const byCreatedAt = new Map<string, { id: number; hash: string }>();
    for (const row of existing.rows) {
      if (row.created_at !== null) byCreatedAt.set(String(row.created_at), { id: row.id, hash: row.hash });
    }

    console.log(`[ledger] target ${describeTarget(databaseUrl())}`);
    console.log(`[ledger] ${entries.length} journal entries, ${targets.length} in scope, ${beforeCount} ledger rows before`);
    console.log(`[ledger] ${dryRun ? 'DRY RUN — every write will be rolled back' : 'applying'}\n`);

    let inserted = 0;
    let hashFixed = 0;
    let alreadyOk = 0;
    const missingSchema: string[] = [];

    for (const entry of targets) {
      const hash = hashOf(entry.tag);
      const applied = await sentinelExists(client, entry.tag);
      if (applied === false) {
        // The journal row claims this migration, but its own sentinel object is
        // absent — do NOT launder that into "applied". Leave it pending so
        // drizzle-kit (or a human) has to deal with it.
        missingSchema.push(entry.tag);
        console.log(`  ✗ ${entry.tag.padEnd(46)} sentinel object MISSING — left pending`);
        continue;
      }

      const key = String(entry.when);
      const row = byCreatedAt.get(key);
      if (!row) {
        await client.query(
          'insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)',
          [hash, entry.when],
        );
        inserted += 1;
        console.log(`  + ${entry.tag.padEnd(46)} inserted  created_at=${entry.when} hash=${hash.slice(0, 12)}…`);
      } else if (row.hash !== hash) {
        await client.query('update drizzle.__drizzle_migrations set hash = $1 where id = $2', [hash, row.id]);
        hashFixed += 1;
        console.log(`  ~ ${entry.tag.padEnd(46)} hash corrected ${row.hash.slice(0, 12)}… -> ${hash.slice(0, 12)}…`);
      } else {
        alreadyOk += 1;
        console.log(`  = ${entry.tag.padEnd(46)} ok`);
      }
    }

    // Rows whose created_at is not a journal `when`: either a hand-edited
    // ledger or a migration file that was deleted. Report, never delete —
    // removing ledger rows silently is how a database forgets what it applied.
    const journalWhens = new Set(entries.map((e) => String(e.when)));
    const orphans = existing.rows.filter((r) => r.created_at === null || !journalWhens.has(String(r.created_at)));

    const after = await client.query<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations');
    console.log(
      `\n[ledger] inserted=${inserted} hashFixed=${hashFixed} alreadyOk=${alreadyOk} ` +
        `unappliedSentinel=${missingSchema.length} orphans=${orphans.length}`,
    );
    for (const o of orphans) console.log(`[ledger] orphan row id=${o.id} created_at=${o.created_at} (left in place)`);
    console.log(`[ledger] ledger rows ${beforeCount} -> ${after.rows[0]?.n ?? 0}`);

    if (dryRun) {
      await client.query('rollback');
      console.log('[ledger] rolled back — database unchanged');
    } else {
      await client.query('commit');
      console.log('[ledger] committed');
    }
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

// ─── 2b. migrations left half-applied by the tolerant replay ────────────────
/**
 * Re-apply whole migration files that the tolerant replay left half-done.
 *
 * The rule is evidence-driven, not "replay everything": a file is a candidate
 * only when the journal says it is applied AND the object it is supposed to
 * create is absent (`SENTINELS`), or when it is named with `--only <tag>`.
 *
 * Each file is executed VERBATIM as a single transaction inside a savepoint.
 * There is deliberately no per-statement tolerance here — tolerant
 * statement-level replay is exactly what produced the half-applied migration in
 * the first place. A file must be replay-safe on its own (the RLS policy files
 * already wrap every `create policy` in `drop policy if exists`; 0034 does). If
 * it is not, the savepoint is rolled back and the failing statement is
 * reported, so the database never ends up in a second half-state.
 */
async function cmdMigrations(dryRun: boolean): Promise<void> {
  const { entries } = readMigrations();
  const only = opt('only');
  const client = await connect();
  try {
    const candidates: string[] = [];
    for (const entry of entries) {
      if (only) {
        if (entry.tag === only) candidates.push(entry.tag);
        continue;
      }
      if ((await sentinelExists(client, entry.tag)) === false) candidates.push(entry.tag);
    }
    if (only && candidates.length === 0) die(`--only ${only} is not a journal tag`);
    if (candidates.length === 0) {
      console.log('[migrations] no migration is missing its sentinel object — nothing to re-apply');
      return;
    }

    console.log(`[migrations] ${candidates.length} file(s) to re-apply: ${candidates.join(', ')}\n`);
    await client.query('begin');
    for (const tag of candidates) {
      const sql = readFileSync(resolve(MIGRATIONS_DIR, `${tag}.sql`), 'utf8');

      // Roles named by GRANT / REVOKE / CREATE POLICY ... TO in this file.
      for (const role of [...referencedRoles(sql)].sort()) {
        if (!SUPABASE_STYLE_ROLES.has(role)) continue;
        const exists = await client.query('select 1 from pg_roles where rolname = $1', [role]);
        if ((exists.rowCount ?? 0) === 0) {
          await client.query(`create role "${role}" nologin noinherit`);
          console.log(`[migrations] created role "${role}" (nologin noinherit) — required by ${tag}`);
        }
      }

      await client.query('savepoint migrate');
      try {
        await client.query(sql);
        await client.query('release savepoint migrate');
        console.log(`[migrations] re-applied ${tag}`);
        const ok = await sentinelExists(client, tag);
        console.log(
          `[migrations] sentinel for ${tag}: ${ok === null ? 'none defined' : ok ? 'present' : 'STILL MISSING'}`,
        );
      } catch (error) {
        await client.query('rollback to savepoint migrate');
        console.error(`[migrations] ✗ ${tag} could not be re-applied cleanly: ${(error as Error).message}`);
        console.error('[migrations] rolled back this file — database unchanged for it');
        process.exitCode = 1;
      }
    }
    if (dryRun) {
      await client.query('rollback');
      console.log('\n[migrations] rolled back — database unchanged');
    } else {
      await client.query('commit');
      console.log('\n[migrations] committed');
    }
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

// ─── 3. rls ─────────────────────────────────────────────────────────────────
/** Add `drop policy if exists` before every `create policy`, exactly as
 *  packages/db/scripts/apply-rls.mjs does, so re-runs redefine instead of 42710. */
function makeIdempotent(sql: string): string {
  return sql
    .split('\n')
    .flatMap((line) => {
      const m = /^\s*create\s+policy\s+([a-z0-9_]+)\s+on\s+([a-z0-9_.]+)/i.exec(line);
      return m ? [`drop policy if exists ${m[1]} on ${m[2]};`, line] : [line];
    })
    .join('\n');
}

/** Role names the files name in `create policy ... to X` / `revoke ... from X`. */
function referencedRoles(sql: string): Set<string> {
  const roles = new Set<string>();
  for (const line of sql.split('\n')) {
    const m = /^\s*(?:create\s+policy|grant|revoke)\b.*?\b(?:to|from)\s+([a-z_][a-z0-9_]*)/i.exec(line);
    if (!m) continue;
    const role = m[1].toLowerCase();
    if (role !== 'public') roles.add(role);
  }
  return roles;
}

async function rlsSnapshot(client: pg.Client): Promise<{ tables: any[]; policies: any[]; createdRoles: string[] }> {
  const tables = (
    await client.query(
      `select c.relname as table,
              c.relrowsecurity as rls,
              c.relforcerowsecurity as forced,
              c.relispartition as partition,
              pg_get_userbyid(c.relowner) as owner,
              (select count(*)::int from pg_policies p
                where p.schemaname = 'public' and p.tablename = c.relname) as policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r'
        order by c.relname`,
    )
  ).rows;
  const policies = (
    await client.query(
      `select tablename, policyname, cmd, permissive, roles::text as roles
         from pg_policies where schemaname = 'public' order by tablename, policyname`,
    )
  ).rows;
  return { tables, policies, createdRoles: [] };
}

async function cmdRls(dryRun: boolean): Promise<void> {
  const client = await connect();
  try {
    const sqlByFile = RLS_FILES.map((f) => ({ file: f, sql: readFileSync(resolve(RLS_DIR, f), 'utf8') }));
    const wanted = new Set<string>();
    for (const { sql } of sqlByFile) for (const r of referencedRoles(sql)) wanted.add(r);

    console.log(`[rls] target ${describeTarget(databaseUrl())}`);
    console.log(`[rls] ${dryRun ? 'DRY RUN — every statement will be rolled back' : 'applying'} 4 files from packages/db/rls\n`);
    console.log(`[rls] roles referenced by the policy files: ${[...wanted].sort().join(', ')}`);

    await client.query('begin');

    // Roles first: `create policy ... to <role>` is a hard error if the role is
    // absent (42704), and every one of these is a Supabase convention that a
    // stock Postgres / Neon does not have.
    const missing: string[] = [];
    for (const role of [...wanted].sort()) {
      const exists = await client.query('select 1 from pg_roles where rolname = $1', [role]);
      if ((exists.rowCount ?? 0) > 0) continue;
      if (!SUPABASE_STYLE_ROLES.has(role)) {
        die(
          `policy files reference role "${role}", which does not exist and is not a known ` +
            `Supabase-style role (${[...SUPABASE_STYLE_ROLES].join(', ')}). Refusing to invent it.`,
        );
      }
      await client.query(`create role "${role}" nologin noinherit`);
      missing.push(role);
      console.log(`[rls] created role "${role}" (nologin noinherit — no grants, cannot connect)`);
    }
    if (missing.length === 0) console.log('[rls] all referenced roles already exist');

    const before = await rlsSnapshot(client);

    for (const { file, sql } of sqlByFile) {
      const body = makeIdempotent(sql);
      await client.query('savepoint file');
      try {
        await client.query(body); // multi-statement simple query, one tx
        await client.query('release savepoint file');
        const created = (body.match(/^\s*create\s+policy\b/gim) ?? []).length;
        console.log(`[rls] applied ${file.padEnd(15)} ${created} create-policy statements`);
      } catch (error) {
        await client.query('rollback to savepoint file');
        throw new Error(`${file}: ${(error as Error).message}`);
      }
    }

    const after = await rlsSnapshot(client);
    const beforeNames = new Set(before.policies.map((p) => `${p.tablename}.${p.policyname}`));
    const added = after.policies.filter((p) => !beforeNames.has(`${p.tablename}.${p.policyname}`));
    const dropped = before.policies.filter(
      (p) => !after.policies.some((q) => q.tablename === p.tablename && q.policyname === p.policyname),
    );

    console.log(
      `\n[rls] policies ${before.policies.length} -> ${after.policies.length} ` +
        `(+${added.length} created, -${dropped.length} dropped/replaced)`,
    );

    const enabled = after.tables.filter((t) => t.rls);
    const forced = enabled.filter((t) => t.forced);
    console.log(`[rls] tables with relrowsecurity=true: ${enabled.length} / ${after.tables.length}`);
    console.log(`[rls] tables with relforcerowsecurity=true: ${forced.length}`);
    console.log(`[rls] table owners: ${[...new Set(after.tables.map((t) => t.owner))].join(', ')}`);

    const unprotected = enabled.filter(
      (t) => t.policies === 0 && !t.partition && !DENY_ALL_TABLES.has(t.table),
    );
    const withPolicy = enabled.filter((t) => t.policies > 0);
    const intentional = enabled.filter(
      (t) => t.policies === 0 && (t.partition || DENY_ALL_TABLES.has(t.table)),
    );
    console.log(
      `[rls] RLS-enabled with a policy: ${withPolicy.length}   ` +
        `intentional deny-all/partition: ${intentional.length}`,
    );
    if (unprotected.length > 0) {
      console.log('[rls] ⚠ RLS-enabled with NO policy and not on the intentional allow-list:');
      for (const t of unprotected) console.log(`  - ${t.table}${t.forced ? ' (FORCE)' : ''}`);
    } else {
      console.log('[rls] every RLS-enabled table either has a policy or is an intentional deny-all');
    }

    if (dryRun) {
      await client.query('rollback');
      console.log('\n[rls] rolled back — database unchanged');
    } else {
      await client.query('commit');
      console.log('\n[rls] committed');
    }
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

// ─── 4. verify ──────────────────────────────────────────────────────────────
async function cmdVerify(): Promise<void> {
  const { entries, hashOf } = readMigrations();
  const client = await connect();
  try {
    console.log(`[verify] target ${describeTarget(databaseUrl())}\n`);

    const legacy = await client.query<{ hash: string; created_at: string | null }>(
      'select hash, created_at from drizzle.__drizzle_migrations order by created_at',
    );
    const rows = legacy.rows;
    const ledgerByWhen = new Map<string, string>();
    for (const r of rows) if (r.created_at !== null) ledgerByWhen.set(String(r.created_at), r.hash);

    // drizzle-kit's view of the world: `order by created_at desc limit 1`.
    const last = rows.reduce<null | { hash: string; created_at: number }>((acc, r) => {
      if (r.created_at === null) return acc;
      const when = Number(r.created_at);
      return !acc || when > acc.created_at ? { hash: r.hash, created_at: when } : acc;
    }, null);

    const pending = entries.filter((e) => !last || last.created_at < e.when);
    const hashMismatch = entries.filter((e) => {
      const stored = ledgerByWhen.get(String(e.when));
      return stored !== undefined && stored !== hashOf(e.tag);
    });
    const unverified: string[] = [];
    for (const e of entries) {
      const ok = await sentinelExists(client, e.tag);
      if (ok === false) unverified.push(e.tag);
    }

    console.log(`[verify] ledger rows: ${rows.length} / ${entries.length} journal entries`);
    console.log(`[verify] ledger max created_at: ${last ? last.created_at : '(empty ledger)'}`);
    console.log(`[verify] journal max when:     ${Math.max(...entries.map((e) => e.when))}`);
    console.log(
      `[verify] drizzle-kit would apply ${pending.length} migration(s)` +
        (pending.length ? `: ${pending.map((e) => e.tag).join(', ')}` : ' — nothing left to apply'),
    );
    console.log(`[verify] ledger rows whose hash does not match the file: ${hashMismatch.length}` +
      (hashMismatch.length ? ` (${hashMismatch.map((e) => e.tag).join(', ')})` : ''));
    console.log(`[verify] migrations whose sentinel object is missing: ${unverified.length}` +
      (unverified.length ? ` (${unverified.join(', ')})` : ''));

    const snap = await rlsSnapshot(client);
    const enabled = snap.tables.filter((t) => t.rls);
    const forced = enabled.filter((t) => t.forced);
    const plain = snap.tables.filter((t) => !t.rls);
    console.log(`\n[verify] public tables: ${snap.tables.length}`);
    console.log(`[verify] relrowsecurity = true: ${enabled.length}   relforcerowsecurity = true: ${forced.length}`);
    console.log(`[verify] relrowsecurity = false: ${plain.length}` +
      (plain.length ? ` (${plain.map((t) => t.table).join(', ')})` : ''));
    console.log(`[verify] policies installed: ${snap.policies.length}`);

    const unprotected = enabled.filter((t) => t.policies === 0 && !t.partition && !DENY_ALL_TABLES.has(t.table));
    if (unprotected.length) {
      console.log(`[verify] ⚠ RLS-enabled but policy-free and NOT on the intentional allow-list:`);
      for (const t of unprotected) console.log(`  - ${t.table}${t.forced ? ' (FORCE)' : ''}`);
    }

    const roles = await client.query<{ rolname: string; rolbypassrls: boolean; rolsuper: boolean }>(
      `select rolname, rolbypassrls, rolsuper from pg_roles where rolname not like 'pg\\_%' order by 1`,
    );
    console.log('\n[verify] roles (BYPASSRLS defeats both relrowsecurity and relforcerowsecurity):');
    for (const r of roles.rows) {
      console.log(`  ${r.rolname.padEnd(20)} superuser=${r.rolsuper} bypassrls=${r.rolbypassrls}`);
    }

    const failing = pending.length + hashMismatch.length + unverified.length + unprotected.length;
    if (failing === 0) console.log('\n[verify] OK — ledger, hashes and RLS layer are consistent');
    else console.log(`\n[verify] ${failing} problem(s) above`);
  } finally {
    await client.end();
  }
}

// ─── 5. probe ───────────────────────────────────────────────────────────────
/**
 * Read/write proof as the role the API actually uses (the DATABASE_URL role).
 *
 * Everything happens inside one transaction and is rolled back, so the row is
 * never visible outside this connection — nothing is left to delete and a
 * concurrent API request can never observe it. It also binds app.user_id to
 * emulate apps/api/src/db.ts#bindRlsUser and checks the helper round-trips it.
 */
async function cmdProbe(): Promise<void> {
  const client = await connect();
  const userId = '00000000-0000-4000-8000-00000000dead';
  try {
    const who = await client.query<{ u: string; d: string }>('select current_user as u, current_database() as d');
    console.log(`[probe] connected as ${who.rows[0]?.u} to ${who.rows[0]?.d}`);

    const bypass = await client.query<{ b: boolean }>(
      `select rolbypassrls as b from pg_roles where rolname = current_user`,
    );
    console.log(`[probe] current role rolbypassrls=${bypass.rows[0]?.b} (true => RLS is bypassed entirely)`);

    // Does BYPASSRLS really defeat `force row level security`? Build a table
    // with both and a deny-all policy, then read it as this role. This is the
    // difference between "RLS hides every row from the app" and "RLS is not
    // enforced on the app at all" — on Neon it is the second one.
    await client.query('begin');
    await client.query('create temp table rls_probe (id int)');
    await client.query('insert into rls_probe values (1), (2)');
    await client.query('alter table rls_probe enable row level security');
    await client.query('alter table rls_probe force row level security');
    await client.query('create policy rls_probe_deny on rls_probe for select using (false)');
    const visible = await client.query<{ n: number }>('select count(*)::int as n from rls_probe');
    console.log(
      `[probe] FORCE RLS + deny-all policy, rows visible to this role: ${visible.rows[0]?.n} / 2 ` +
        `${visible.rows[0]?.n === 2 ? '(BYPASSRLS wins over FORCE — RLS is inert for the app role)' : '(RLS is enforced on the app role)'}`,
    );
    await client.query('rollback');

    await client.query('begin');
    // Emulates the API binding the internal user uuid for the request.
    await client.query(`select set_config('app.user_id', $1, true)`, [userId]);
    const bound = await client.query<{ id: string | null }>('select app_current_user_id() as id');
    console.log(`[probe] app_current_user_id() = ${bound.rows[0]?.id} (set via app.user_id)`);

    const existing = await client.query('select 1 from profiles where id = $1', [userId]);
    if ((existing.rowCount ?? 0) > 0) die('throwaway user id already exists in profiles — refusing to touch it');

    const ins = await client.query(
      `insert into profiles (id, clerk_id, display_name, email) values ($1, $2, $3, $4) returning id, display_name`,
      [userId, 'user_neon_repair_probe', 'neon-repair probe', 'probe@invalid.invalid'],
    );
    console.log(`[probe] INSERT profiles ok: ${JSON.stringify(ins.rows[0])}`);

    const settings = await client.query(
      `insert into user_settings (user_id, ui_locale) values ($1, 'en') returning user_id, ui_locale`,
      [userId],
    );
    console.log(`[probe] INSERT user_settings ok: ${JSON.stringify(settings.rows[0])}`);

    const upd = await client.query(
      `update profiles set display_name = $2 where id = $1 returning display_name`,
      [userId, 'neon-repair probe (updated)'],
    );
    console.log(`[probe] UPDATE profiles ok: ${JSON.stringify(upd.rows[0])}`);

    const read = await client.query(
      `select p.id, p.display_name, s.ui_locale from profiles p
         left join user_settings s on s.user_id = p.id where p.id = $1`,
      [userId],
    );
    console.log(`[probe] SELECT join ok: ${JSON.stringify(read.rows[0])}`);

    // Rollback: the row must vanish, proving the write path is real and that
    // this probe leaves no residue.
    await client.query('rollback');
    const gone = await client.query('select 1 from profiles where id = $1', [userId]);
    console.log(`[probe] after rollback, profiles row present: ${(gone.rowCount ?? 0) > 0}`);
    if ((gone.rowCount ?? 0) > 0) die('rollback did not remove the probe row — investigate before continuing');
    console.log('[probe] OK — the DATABASE_URL role can read and write its own rows, and left nothing behind');
  } finally {
    await client.end();
  }
}

// ─── dispatch ───────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  loadEnv();
  const dryRun = flag('dry-run');
  switch (command) {
    case 'backup':
      cmdBackup();
      break;
    case 'ledger':
      await cmdLedger(dryRun);
      break;
    case 'migrations':
      await cmdMigrations(dryRun);
      break;
    case 'rls':
      await cmdRls(dryRun);
      break;
    case 'verify':
      await cmdVerify();
      break;
    case 'probe':
      await cmdProbe();
      break;
    case 'all':
      cmdBackup();
      await cmdMigrations(false);
      await cmdLedger(false);
      await cmdRls(false);
      await cmdVerify();
      await cmdProbe();
      break;
    default:
      die(`unknown command "${command}" — use backup | migrations | ledger | rls | verify | probe | all`);
  }
}

main().catch((error: unknown) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
