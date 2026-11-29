#!/usr/bin/env tsx
// Local development stack: embedded Postgres + seeded schema + real API server.
// Runs the full Choply API against a local ephemeral database with RLS enforced,
// REAL Clerk authentication, and fail-closed placeholders for external services.
//
// Usage: pnpm tsx scripts/local-stack.ts
// Server: http://localhost:8787/v1/health
//
// Configuration comes from the repo-root `.env` (create it from .env.example):
//   DATABASE_URL  — OPTIONAL. Set it to your Neon pooled string to run against
//                   Neon instead of the embedded local Postgres (run
//                   `pnpm db:migrate` against it yourself; the stack then only
//                   starts the API).
//   CLERK_ISSUER  — REQUIRED for authenticated calls (e.g.
//                   https://your-app.clerk.accounts.dev). The API verifies real
//                   Clerk session JWTs against the issuer's published JWKS —
//                   there is no dev backdoor. Missing → every authenticated
//                   endpoint fails closed with CLERK_NOT_CONFIGURED.
//
// The mobile app signs in through @clerk/expo (EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY
// in apps/mobile/.env) and its session tokens verify here unchanged.

import { createServer } from 'node:http';
import { readFileSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalKv } from './local-kv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

/** Load the repo-root .env into process.env (shell-exported vars still win).
 *  Deliberately dependency-free: KEY=VALUE lines, optional quotes, no export
 *  prefix, # comments. Missing file is fine — env vars or defaults apply. */
function loadRootEnv(): void {
  let raw: string;
  try {
    raw = readFileSync(resolve(ROOT, '.env'), 'utf8');
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1]!;
    let value = m[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value === '') continue;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadRootEnv();

// Overridable so two developers (or agent sessions) can run parallel local
// stacks without fighting over the ports, e.g. LOCAL_STACK_PORT=8790
// LOCAL_STACK_PG_PORT=55440.
const PORT = Number(process.env.LOCAL_STACK_PORT) || 8787;
const PG_PORT = Number(process.env.LOCAL_STACK_PG_PORT) || 55435;
// An external DATABASE_URL (e.g. the Neon pooled string from .env) skips the
// embedded Postgres entirely — the stack then only starts the API.
const EXTERNAL_DATABASE_URL = process.env.DATABASE_URL?.trim() || '';
const DATABASE_URL = EXTERNAL_DATABASE_URL || `postgresql://app_user:local_dev_pass@localhost:${PG_PORT}/postgres`;
// Real Clerk issuer — session JWTs verify against its published JWKS.
const CLERK_ISSUER = process.env.CLERK_ISSUER?.trim() || '';
if (!CLERK_ISSUER) {
  console.error(
    '❌ CLERK_ISSUER is empty. Set it in the repo-root .env (copy from .env.example / apps/mobile/.env). ' +
      'Without it every authenticated API call fails with CLERK_NOT_CONFIGURED ("set CLERK_ISSUER").',
  );
  process.exit(1);
}
const MEDIA_SIGNING_SECRET = process.env.MEDIA_SIGNING_SECRET?.trim() || 'local-media-signing-secret-32c!';

let pg: any = null;
let pool: any = null;
let httpServer: any = null;

function sqlFile(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), 'utf8');
}

/** Strip pgvector statements (embedded Postgres doesn't have it). */
function patchSql(sql: string): string {
  return sql
    .replace(/vector\(3072\)/g, 'text')
    .replace(/create extension if not exists vector;/gi, '')
    .replace(/create index if not exists memories_embedding_hnsw[\s\S]*?with \([^\n]*\n?\);/gi, '');
}


async function bootPostgres() {
  console.log('🚀 Booting embedded Postgres...');
  try {
    const { default: EmbeddedPostgres } = await import('embedded-postgres');
    const { Pool } = await import('pg');

    // Per-port data dir: parallel stacks (see LOCAL_STACK_PG_PORT above)
    // must never share or re-initialize one another's cluster.
    const dataDir = resolve(ROOT, `.local-stack/pgdata-${PG_PORT}`);
    // A previous run may have left a populated dir (initdb refuses those).
    rmSync(dataDir, { recursive: true, force: true });
    pg = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: 'postgres',
      password: 'postgres',
      port: PG_PORT,
      persistent: false,
    });

    await pg.initialise();
    await pg.start();
    console.log(`✅ Postgres running on port ${PG_PORT}`);

    // Connect as superuser to setup schema
    const superUrl = `postgresql://postgres:postgres@localhost:${PG_PORT}/postgres`;
    pool = new Pool({ connectionString: superUrl });

    // Extensions
    await pool.query('CREATE EXTENSION IF NOT EXISTS citext');
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');
    console.log('✅ Extensions installed');

    // Legacy auth.uid() shim (historical migrations reference it)
    await pool.query('CREATE SCHEMA IF NOT EXISTS auth');
    await pool.query(`
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    `);

    // RLS identity helper (reads app.user_id set by API middleware)
    await pool.query(sqlFile('packages/db/drizzle/0007_neon_rls_session_var.sql'));
    console.log('✅ RLS identity helper installed');

    // Roles: anon/authenticated/service_role (policies reference them)
    await pool.query(`
      CREATE ROLE anon WITH NOLOGIN;
      CREATE ROLE authenticated WITH NOLOGIN;
      CREATE ROLE service_role WITH NOLOGIN;
    `);

    // app_user: the role the API connects as (non-superuser, so RLS enforces)
    await pool.query(`
      CREATE ROLE app_user WITH LOGIN PASSWORD 'local_dev_pass';
      GRANT authenticated TO app_user;
      GRANT app_user TO postgres;
    `);
    console.log('✅ Roles created');

    // Apply migrations — the FULL journal (0000–0028), matching what a fresh
    // `drizzle-kit migrate` runs. Previously this stopped at 0018, so 0019–0024
    // (FORCE RLS, definer role, recipes.tags, cart quotes, exception-slot) were
    // never applied locally — recipe inserts hit 42703 on recipes.tags. 0007 is
    // applied earlier (hoisted). Each migration is tolerant: a privileged step
    // (e.g. 0020's BYPASSRLS role on a non-superuser local role) warns and
    // continues rather than aborting the whole local stack.
    const migrations = [
      'packages/db/drizzle/0000_fluffy_vertigo.sql',
      'packages/db/drizzle/0001_vault_rotation_ingredient_idx.sql',
      'packages/db/drizzle/0002_enterprise_m6.sql',
      'packages/db/drizzle/0003_cook_together_messages.sql',
      'packages/db/drizzle/0004_user_blocks.sql',
      'packages/db/drizzle/0005_minutes_budget.sql',
      'packages/db/drizzle/0006_audit_log_partitions.sql',
      'packages/db/drizzle/0008_profiles_clerk_id.sql',
      'packages/db/drizzle/0009_verified_identity_provisioning.sql',
      'packages/db/drizzle/0010_recipes_current_version.sql',
      'packages/db/drizzle/0011_recipe_children_write_policies.sql',
      'packages/db/drizzle/0012_schema_drift_columns.sql',
      'packages/db/drizzle/0013_vault_dek_backup.sql',
      'packages/db/drizzle/0014_vault_archives.sql',
      'packages/db/drizzle/0015_audit_retention_policy.sql',
      'packages/db/drizzle/0016_webhook_principal_lookup.sql',
      'packages/db/drizzle/0017_platform_audit_bucket.sql',
      'packages/db/drizzle/0018_submit_report.sql',
      'packages/db/drizzle/0019_rbac_hardening.sql',
      'packages/db/drizzle/0020_rls_definer_role.sql',
      'packages/db/drizzle/0021_addon_purchase_crediting.sql',
      'packages/db/drizzle/0022_recipe_tags.sql',
      'packages/db/drizzle/0023_cart_item_quotes.sql',
      'packages/db/drizzle/0024_calendar_exception_slot.sql',
      // 0025 carries the former sql/hardening.sql content (composite PKs,
      // gap-closure columns/tables, indexes, RLS) as a real numbered migration.
      'packages/db/drizzle/0025_hardening_objects.sql',
      'packages/db/drizzle/0026_subscription_cancel_at_period_end.sql',
      'packages/db/drizzle/0027_recipe_title_source_partner_burn.sql',
      'packages/db/drizzle/0028_subscription_dunning_grace.sql',
      'packages/db/drizzle/0029_profile_vault_enabled_at.sql',
      'packages/db/drizzle/0030_daily_night_thrasher.sql',
      'packages/db/drizzle/0031_share_viewer_definer.sql',
      'packages/db/drizzle/0032_new_features.sql',
      'packages/db/drizzle/0033_stormy_marrow.sql',
      // 0034 — RLS UPDATE-policy gaps (share-link revoke etc.) + resolve_report definer
      'packages/db/drizzle/0034_rls_update_policies.sql',
    ];
    for (const m of migrations) {
      try {
        await pool.query(patchSql(sqlFile(m)));
        console.log(`  ✓ ${m.split('/').pop()}`);
      } catch (e) {
        console.warn(`  ⚠ ${m.split('/').pop()} skipped: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
      }
    }

    // RLS policies
    const rlsFiles = [
      'packages/db/rls/personal.sql',
      'packages/db/rls/workspaces.sql',
      'packages/db/rls/public.sql',
      'packages/db/rls/service.sql',
    ];
    for (const f of rlsFiles) {
      try {
        await pool.query(sqlFile(f));
        console.log(`  ✓ ${f.split('/').pop()}`);
      } catch (e) {
        // Numbered migrations (0019–0025) and rls/*.sql both define some
        // policies; a re-definition ("already exists") is benign — the policy
        // exists either way. Warn and continue rather than aborting startup.
        console.warn(`  ⚠ ${f.split('/').pop()} partially skipped: ${e instanceof Error ? e.message.split('\n')[0] : e}`);
      }
    }



    // Grant app_user privileges on all tables/sequences (so it can read/write under RLS)
    await pool.query('GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO app_user');
    await pool.query('GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO app_user');
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO app_user');
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO app_user');
    // This login is used exclusively by the trusted API, not client SQL/sync.
    await pool.query('GRANT EXECUTE ON FUNCTION public.provision_verified_clerk_profile(text,text) TO app_user');
    // Same narrow-deployment-step pattern for the webhook principal lookup.
    // Without this the function is revoked from PUBLIC (correctly) and every
    // billing webhook silently fails to resolve its user.
    await pool.query('GRANT EXECUTE ON FUNCTION public.resolve_billing_principal(text) TO app_user');
    await pool.query('GRANT EXECUTE ON FUNCTION public.submit_report(text, uuid, text, text) TO app_user');
    console.log('✅ Grants applied');

    // Seeds
    await seedPlans();
    // A failed seed is a failed setup, not a usable fully-seeded stack.
    await seedIngredients();
    console.log('✅ Schema ready');
  } catch (e: any) {
    console.error('❌ Postgres boot failed:', e);
    throw e;
  }
}

async function seedPlans() {
  // Seed 5 plan tiers (idempotent ON CONFLICT DO NOTHING)
  const plans = [
    { tier: 'free', monthlyMinor: 0, yearlyMinor: 0 },
    { tier: 'pro', monthlyMinor: 34900, yearlyMinor: 299900 },
    { tier: 'ai_pro_plus', monthlyMinor: 89900, yearlyMinor: 799900 },
    { tier: 'team', monthlyMinor: 249900, yearlyMinor: 2299900 },
    { tier: 'enterprise', monthlyMinor: -1, yearlyMinor: -1 },
  ];
  for (const p of plans) {
    await pool.query(
      `INSERT INTO plans (tier, monthly_minor, yearly_minor, entitlements)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tier) DO NOTHING`,
      [p.tier, p.monthlyMinor, p.yearlyMinor, JSON.stringify({})],
    );
  }
  console.log('  ✓ Plans seeded');
}

async function seedIngredients() {
  // Import ingredients seed and apply via the embedded pool
  const { seedIngredients, INGREDIENTS_SEED } = await import('../packages/db/seed/ingredients.js');
  // seedIngredients reads process.env.DATABASE_URL; set it temporarily
  const origUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = `postgresql://postgres:postgres@localhost:${PG_PORT}/postgres`;
  try {
    await seedIngredients();
    console.log(`  ✓ ${INGREDIENTS_SEED.length} ingredients seeded`);
  } finally {
    if (origUrl !== undefined) process.env.DATABASE_URL = origUrl;
    else delete process.env.DATABASE_URL;
  }
}

async function startApiServer() {
  console.log('🚀 Starting API server...');
  // Import the Hono app from apps/api/src/index.ts
  const { default: app } = await import('../apps/api/src/index.js');

  // Env bindings (Workers-style object; the app reads c.env.*)
  if (!CLERK_ISSUER) {
    console.warn(
      '\n⚠  CLERK_ISSUER is not set — every authenticated endpoint will fail closed\n' +
      '   with CLERK_NOT_CONFIGURED. Add it to .env at the repo root (from your\n' +
      '   Clerk dashboard) and restart the stack.\n',
    );
  }
  const env = {
    DATABASE_URL,
    // The API verifies real Clerk session JWTs (RS256) against the issuer's
    // JWKS. No HS256/dev gate exists any more — by design.
    CLERK_ISSUER: CLERK_ISSUER,
    // E2E harness: a test-controlled JWKS endpoint serving an RS256 keypair.
    // Production never sets this; the default falls back to the issuer's
    // /.well-known/jwks.json (real Clerk).
    CLERK_JWKS_URL: process.env.CLERK_JWKS_URL?.trim() || '',
    MEDIA_SIGNING_SECRET,
    R2_PUBLIC_BASE: 'http://localhost:8787/media', // placeholder
    RATE_LIMIT_KV: createLocalKv(),
    IDEMPOTENCY_KV: createLocalKv(),
    // Local-only webhook secrets so the documented billing rails can be
    // exercised end-to-end without a provider account: POST a RevenueCat
    // event to /v1/billing/revenuecat/webhook to move a user between plans.
    // Absent in production (set from real provider config), and the routes
    // fail closed when unset.
    REVENUECAT_WEBHOOK_AUTH: 'local-revenuecat-secret',
    RAZORPAY_WEBHOOK_SECRET: 'local-razorpay-secret',
    // No real R2/provider binding: media/provider calls remain unavailable.
  };

  // Node http → fetch Request adapter
  httpServer = createServer(async (req, res) => {
    try {
      const url = `http://localhost:${PORT}${req.url}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((val) => headers.append(k, val));
        else if (v) headers.set(k, v);
      }

      let body: Uint8Array | null = null;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const buf = Buffer.concat(chunks);
        if (buf.length > 0) body = new Uint8Array(buf);
      }

      const request = new Request(url, {
        method: req.method,
        headers,
        body: body as any,
        // Node's Request requires duplex when a body is present
        ...(body ? ({ duplex: 'half' } as any) : {}),
      });

      // Hono app.fetch(request, env, executionContext)
      // executionContext optional; env required
      const response = await app.fetch(request, env as any);

      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(value);
        }
      }
      res.end();
    } catch (e: any) {
      console.error('Request error:', e);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });

  httpServer.listen(PORT, () => {
    console.log(`✅ API server running on http://localhost:${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/v1/health`);
    console.log(`   Auth: real Clerk session JWTs (issuer ${CLERK_ISSUER || 'NOT SET — auth will fail closed'})`);
    console.log(`   Database: ${EXTERNAL_DATABASE_URL ? 'external DATABASE_URL (Neon or custom)' : 'embedded local Postgres'}`);
    console.log('\n   Press Ctrl+C to stop\n');
  });
}

async function healthCheck() {
  try {
    const res = await fetch(`http://localhost:${PORT}/v1/health`);
    const data = await res.json();
    if (data.ok) console.log('✅ Health check passed');
    else console.warn('⚠ Health check returned non-ok:', data);
  } catch (e: any) {
    console.warn('⚠ Health check failed:', e.message);
  }
}

async function shutdown() {
  console.log('\n🛑 Shutting down...');
  httpServer?.close();
  await pool?.end().catch(() => {});
  await pg?.stop().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Main
(async () => {
  try {
    if (EXTERNAL_DATABASE_URL) {
      console.log('🌐 Using external DATABASE_URL (from .env) — skipping the embedded Postgres.');
      console.log('   Make sure the schema is migrated against it: pnpm db:migrate');
    } else {
      await bootPostgres();
    }
    await startApiServer();
    setTimeout(healthCheck, 1000);
  } catch (e) {
    console.error('Fatal error:', e);
    process.exit(1);
  }
})();
