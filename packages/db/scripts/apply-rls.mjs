#!/usr/bin/env node
// Apply packages/db/rls/*.sql to the deployed database.
//
// Drizzle's journal owns schema DDL, but the RLS policy files are deliberately
// outside it (they are also re-applied by the local stack). Production used to
// run only `drizzle-kit migrate`, leaving FORCE RLS tables with no policies —
// a deny-all outage. This script is idempotent: every `create policy` is
// preceded by `drop policy if exists`, so policy definitions can be updated on
// every deploy, and it exits non-zero if any RLS-enabled table is left without
// a policy.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const FILES = ['personal.sql', 'workspaces.sql', 'public.sql', 'service.sql', 'moderation.sql'];

// Load the repo-root .env the same way drizzle.config.ts does, so
// `pnpm db:rls` works against Neon (or the local stack) without exporting
// variables by hand. Shell-exported values still win.
const ENV_PATH = resolve(ROOT, '.env');
if (existsSync(ENV_PATH)) {
  for (const line of readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

// RLS DDL needs the owner role when the app role split has been applied.
const databaseUrl = (process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? '').trim();
if (!databaseUrl) {
  console.error('[rls] DATABASE_URL (or DATABASE_URL_OWNER) is required');
  process.exit(1);
}

const local = /(^|@)(localhost|127\.0\.0\.1)(:|\/)/.test(databaseUrl);
const pool = new pg.Pool({
  connectionString: databaseUrl,
  max: 1,
  ssl: local ? false : { rejectUnauthorized: true },
});

/** Add a drop before every policy so re-running updates instead of 42710s. */
function makeIdempotent(sql) {
  return sql
    .split('\n')
    .flatMap((line) => {
      const m = /^\s*create\s+policy\s+([a-z0-9_]+)\s+on\s+([a-z0-9_.]+)/i.exec(line);
      return m ? [`drop policy if exists ${m[1]} on ${m[2]};`, line] : [line];
    })
    .join('\n');
}

try {
  for (const file of FILES) {
    const sql = makeIdempotent(readFileSync(resolve(ROOT, 'packages/db/rls', file), 'utf8'));
    await pool.query('begin');
    try {
      await pool.query(sql);
      await pool.query('commit');
      console.log(`[rls] applied ${file}`);
    } catch (error) {
      await pool.query('rollback');
      throw new Error(`${file}: ${error.message}`);
    }
  }

  console.log(`[rls] ${FILES.length} RLS policy files applied`);

  const { rows } = await pool.query(`
    select c.relname as table,
           c.relrowsecurity as rls,
           c.relforcerowsecurity as forced,
           c.relispartition as partition,
           (select count(*)::int from pg_policies p
             where p.schemaname = 'public' and p.tablename = c.relname) as policies
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
     order by c.relname
  `);
  // Deny-all tables are intentional (service definer functions are the only
  // access path). Partitions inherit the parent's policy shape; an empty
  // default partition has no rows and no policy by design.
  const DENY_ALL = new Set([
    'billing_events', 'cert_pins', 'eval_history', 'ondc_bap_configs', 'reports',
    'saml_configurations', 'subscription_invoices',
  ]);
  const unprotected = rows.filter((r) => r.policies === 0 && !r.partition && !DENY_ALL.has(r.table));
  const intentional = rows.filter((r) => r.policies === 0 && (r.partition || DENY_ALL.has(r.table)));
  console.log(`[rls] ${rows.length} RLS tables, ${rows.reduce((n, r) => n + r.policies, 0)} policies`);
  if (intentional.length > 0) {
    console.log(`[rls] ${intentional.length} intentional deny-all/partition tables (no client policy)`);
  }
  if (unprotected.length > 0) {
    console.error('[rls] RLS-enabled tables with no policy:');
    for (const r of unprotected) console.error(`  - ${r.table}${r.forced ? ' (FORCE)' : ''}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error('[rls] failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
