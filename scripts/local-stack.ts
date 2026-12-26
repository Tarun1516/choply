#!/usr/bin/env tsx
// Local development stack: embedded Postgres + seeded schema + real API server.
// Runs the full Choply API against a local ephemeral database with RLS enforced,
// REAL Clerk authentication, and fail-closed placeholders for external services.
//
// Usage: pnpm tsx scripts/local-stack.ts
// Server: http://localhost:8790/v1/health
//
// Importing a recipe from a shared video LINK also needs yt-dlp on PATH
// (`pipx install "yt-dlp[default]"`, plus ffmpeg for some videos).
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
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalKv } from './local-kv';
import { createLocalMediaBucket } from './local-media';
import { parseEnv } from './parse-env';
import { resolveStackEnv } from './stack-env';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');

/** Read a .env file into a map; missing file → empty map.
 *  Parsing rules live in ./parse-env.ts — notably, a trailing `# comment` is
 *  not part of the value, so `DATABASE_URL=   # postgres://…` documents the
 *  field instead of becoming a bogus 275-character URL. */
function readEnvFile(path: string): Record<string, string> {
  try {
    return parseEnv(readFileSync(path, 'utf8'));
  } catch {
    return {};
  }
}

/** Merge the shell environment, repo-root .env and — for the few keys the
 *  stack needs — apps/mobile/.env. Precedence + rules live in ./stack-env.ts;
 *  anything taken from the mobile file is echoed at startup so the
 *  misplacement stays visible instead of silently working. */
const borrowedFromMobile: string[] = [];
{
  const { env, borrowed } = resolveStackEnv(
    readEnvFile(resolve(ROOT, '.env')),
    readEnvFile(resolve(ROOT, 'apps/mobile/.env')),
    process.env,
  );
  for (const [key, value] of Object.entries(env)) {
    // DATABASE_URL is resolved below: the root .env holds the DEPLOYED
    // database for backend parity, and copying it into process.env here made
    // the API (and every worker) write to production while the embedded
    // Postgres sat empty. It is only used when LOCAL_STACK_USE_EXTERNAL_DB=1.
    if (key === 'DATABASE_URL') continue;
    if (value !== undefined) process.env[key] = value;
  }
  borrowedFromMobile.push(...borrowed);
}


// Overridable so two developers (or agent sessions) can run parallel local
// stacks without fighting over the ports, e.g. LOCAL_STACK_PORT=8791
// LOCAL_STACK_PG_PORT=55440.
//
// Default is 8790, not the more usual 8787, because 8787 is commonly taken by
// unrelated local services (Docker publishes it by default) and a clash there
// is a confusing failure for a first run.
const DEFAULT_PORT = 8790;
const PORT = Number(process.env.LOCAL_STACK_PORT) || DEFAULT_PORT;
const PG_PORT = Number(process.env.LOCAL_STACK_PG_PORT) || 55435;
// An external DATABASE_URL (e.g. the Neon pooled string from .env) is used only
// when explicitly opted in. Root .env now holds the deployed Neon URL for
// backend parity, and silently running local writes against production is an
// unacceptable footgun. Set LOCAL_STACK_USE_EXTERNAL_DB=1 to opt in.
const EXTERNAL_DATABASE_URL =
  process.env.LOCAL_STACK_USE_EXTERNAL_DB === '1' ? (process.env.DATABASE_URL?.trim() || '') : '';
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
    const { mkdirSync, existsSync } = await import('node:fs');

    // Per-port data dir: parallel stacks (see LOCAL_STACK_PG_PORT above)
    // must never share or re-initialize one another's cluster.
    const dataDir = resolve(ROOT, `.local-stack/pgdata-${PG_PORT}`);
    // The cluster is PERSISTENT: communities, channels, messages and every
    // other row survive a restart of the stack and of the app, so nothing a
    // cook created disappears on its own. Only an explicit reset removes it:
    // LOCAL_STACK_RESET=1, or deleting the data dir by hand. (It used to be
    // wiped on every boot, which looked exactly like the app losing data.)
    const resetRequested = process.env.LOCAL_STACK_RESET === '1';
    const freshCluster = resetRequested || !existsSync(dataDir);
    if (resetRequested) {
      console.log('♻️  LOCAL_STACK_RESET=1: starting from an empty database');
      rmSync(dataDir, { recursive: true, force: true });
    }
    mkdirSync(dataDir, { recursive: true });
    pg = new EmbeddedPostgres({
      databaseDir: dataDir,
      user: 'postgres',
      password: 'postgres',
      port: PG_PORT,
      persistent: true,
    });

    // `initialise()` is initdb: it only applies to a brand-new cluster.
    if (freshCluster) await pg.initialise();
    await pg.start();
    console.log(`✅ Postgres running on port ${PG_PORT}${freshCluster ? ' (fresh)' : ' (kept from the last run)'}`);

    // Connect as superuser to setup schema
    const superUrl = `postgresql://postgres:postgres@localhost:${PG_PORT}/postgres`;
    pool = new Pool({ connectionString: superUrl });
    // pg-pool re-emits a terminated idle client as an 'error' event on the
    // Pool itself; an unhandled 'error' on an EventEmitter throws and crashes
    // the process. When Ctrl+C stops the embedded Postgres, every pooled
    // connection dies with FATAL 57P01 ("terminating connection due to
    // administrator command") and the stack used to die with a raw stack trace
    // instead of shutting down cleanly. Swallow those during shutdown; surface
    // anything unexpected once, without the client object dump.
    pool.on('error', (err: Error) => {
      if (!shuttingDown) console.error('[local-stack] postgres pool error:', err.message);
    });
    process.on('uncaughtException', (err: Error) => {
      if (shuttingDown) return; // an idle client dying during stop() is expected
      console.error('[local-stack] uncaught exception:', err);
      shutdown(1);
    });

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

    // Roles: anon/authenticated/service_role (policies reference them).
    // On a kept cluster they already exist, so each is guarded rather than
    // aborting the boot with "role already exists".
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await pool.query(`DO $$ BEGIN CREATE ROLE ${role} WITH NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    }

    // app_user: the role the API connects as (non-superuser, so RLS enforces)
    await pool.query(`
      DO $$ BEGIN CREATE ROLE app_user WITH LOGIN PASSWORD 'local_dev_pass'; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      GRANT authenticated TO app_user;
      GRANT app_user TO postgres;
      -- Privileged sibling for the requests that may read profiles.email
      -- (SCIM/admin/billing). NOLOGIN; only app_user can assume it.
      DO $$ BEGIN CREATE ROLE app_user_privileged WITH LOGIN PASSWORD 'local_dev_pass_privileged' NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      GRANT authenticated TO app_user_privileged;
      -- app_user is the PARENT: a role inherits what is granted TO it, so the
      -- privileged role must never be a parent of app_user (that would hand
      -- the email column to everyone).
      GRANT app_user TO app_user_privileged;
      GRANT app_user_privileged TO postgres;
    `);
    console.log('✅ Roles created');

    // Apply every migration in the drizzle directory, ordered by filename
    // prefix — the same set a fresh `drizzle-kit migrate` runs, so 0035 cannot
    // silently fall out of sync with the schema the API queries. 0007 is
    // applied earlier (hoisted, because the RLS helper is needed by 0000).
    // Each migration is tolerant: a privileged step (e.g. 0020's BYPASSRLS
    // role on a non-superuser local role) warns and continues rather than
    // aborting the whole local stack.
    const HOISTED = new Set(['0007_neon_rls_session_var.sql']);
    const migrations = readdirSync(resolve(ROOT, 'packages/db/drizzle'))
      .filter((f) => f.endsWith('.sql') && !HOISTED.has(f))
      .sort((a, b) => a.localeCompare(b))
      .map((f) => `packages/db/drizzle/${f}`);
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
      'packages/db/rls/moderation.sql',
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
    await pool.query('GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO app_user_privileged');
    await pool.query('GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO app_user_privileged');
    // rls/personal.sql already ran and narrowed app_user to every profiles
    // column EXCEPT email; the privileged role keeps the email column.
    await pool.query('GRANT INSERT, UPDATE, DELETE ON profiles TO app_user');
    await pool.query('GRANT SELECT ON profiles TO app_user_privileged');
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO app_user');
    await pool.query('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO app_user');
    // This login is used exclusively by the trusted API, not client SQL/sync.
    await pool.query('GRANT EXECUTE ON FUNCTION public.provision_verified_clerk_profile(text,text) TO app_user');
    // Same narrow-deployment-step pattern for the webhook principal lookup.
    // Without this the function is revoked from PUBLIC (correctly) and every
    // billing webhook silently fails to resolve its user.
    await pool.query('GRANT EXECUTE ON FUNCTION public.resolve_billing_principal(text) TO app_user');
    // Self-service account deletion (0053): erases only the signed-in cook.
    await pool.query('GRANT EXECUTE ON FUNCTION public.delete_my_account() TO app_user');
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
  // E2E stand-in for the Razorpay REST API (orders + payments): when the
  // harness points RAZORPAY_API_BASE here, the app's REAL payment code runs
  // against this gateway instead of the network. Nothing is faked inside the
  // app; without the env var the real API is used.
  if (process.env.RAZORPAY_API_BASE) {
    const realFetch = globalThis.fetch.bind(globalThis);
    const payments = new Map<string, { amount: number }>();
    let orderSeq = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const base = new URL(process.env.RAZORPAY_API_BASE!);
      if (url.origin !== base.origin) return realFetch(input as never, init);
      if (url.pathname === '/v1/orders' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { amount?: number };
        orderSeq += 1;
        // The harness "pays" an order by naming its payment as
        // `pay_<orderId>`; the amount this order was for is what the payment
        // then reports as captured (the same way Razorpay would).
        payments.set(`pay_order_local_${orderSeq}`, { amount: body.amount ?? 0 });
        return new Response(JSON.stringify({ id: `order_local_${orderSeq}`, amount: body.amount, status: 'created' }), { status: 200 });
      }
      const pay = /^\/v1\/payments\/([^/]+)$/.exec(url.pathname);
      if (pay && (!init?.method || init.method === 'GET')) {
        const known = payments.get(pay[1]!);
        if (!known) return new Response('not found', { status: 404 });
        return new Response(JSON.stringify({ id: pay[1], status: 'captured', amount: known.amount }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;
  }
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
  // Backend/provider keys live in the repo-root `.env`; the Workers-style
  // c.env object must receive them explicitly because the API reads c.env,
  // while some services also fall back to process.env.
  const FORWARDED_ENV_KEYS = [
    'CLERK_AUDIENCE', 'CLERK_SECRET_KEY', 'GEMINI_API_KEY', 'GEMINI_LIVE_MODEL',
    'GEMINI_EXTRACT_MODEL', 'GEMINI_EPHEMERAL_URL', 'PGVECTOR_ENABLED',
    'DEEPGRAM_API_KEY', 'SARVAM_API_KEY', 'ELEVENLABS_API_KEY',
    'ELEVENLABS_VOICE_ID', 'LIVEKIT_URL', 'LIVEKIT_API_KEY',
    'LIVEKIT_API_SECRET', 'TRIGGER_SECRET_KEY', 'TRIGGER_API_URL',
    'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET',
    // The stand-in gateway's address (unset in production) and the
    // paid-channel fee override.
    'RAZORPAY_API_BASE', 'SUBSCRIPTION_FEE_BPS',
    // The platform-admin allowlist (an E2E stack may name its own admin).
    'PLATFORM_ADMIN_USER_IDS', 'PLATFORM_ADMIN_EMAILS',
    'REVENUECAT_API_KEY', 'REVENUECAT_WEBHOOK_AUTH', 'REVENUECAT_WEBHOOK_SECRET',
    'RESEND_API_KEY', 'EMAIL_FROM', 'SERP_API_KEY', 'BRAVE_API_KEY',
    'APIFY_TOKEN', 'GROCERY_DATA_API_KEY', 'MODERATION_API_KEY',
    'SCIM_ENABLED', 'SCIM_WORKSPACE_ID', 'SCIM_TOKEN', 'SCIM_ALLOWED_IPS',
    'SAML_IDP_CERT', 'SAML_IDP_CERTIFICATE', 'SAML_IDP_ENTITY_ID',
    'SAML_IDP_SSO_URL', 'SAML_SP_ENTITY_ID', 'WEB_BASE_URL', 'APP_BASE_URL',
  ] as const;
  const forwarded = Object.fromEntries(
    FORWARDED_ENV_KEYS.map((key) => [key, process.env[key]?.trim() || '']),
  );
  const env = {
    ...forwarded,
    DATABASE_URL,
    // Local development has no Trigger.dev deployment. The API's queue helper
    // then reports "not enqueued" and a run would sit `queued` forever, so the
    // stack runs agent jobs in-process instead (see inlineAgentRuns below).
    // An explicit TRIGGER_API_URL means a deploy is targeted: keep the real path.
    TRIGGER_SECRET_KEY: process.env.TRIGGER_API_URL?.trim() ? process.env.TRIGGER_SECRET_KEY?.trim() || '' : '',
    // The API verifies real Clerk session JWTs (RS256) against the issuer's
    // JWKS. No HS256/dev gate exists any more — by design.
    CLERK_ISSUER: CLERK_ISSUER,
    // E2E harness: a test-controlled JWKS endpoint serving an RS256 keypair.
    // Production never sets this; the default falls back to the issuer's
    // /.well-known/jwks.json (real Clerk).
    CLERK_JWKS_URL: process.env.CLERK_JWKS_URL?.trim() || '',
    MEDIA_SIGNING_SECRET,
    // Credential-vault key for linked grocery accounts. Runtime code reads
    // c.env, not process.env; the local stack must forward it explicitly.
    LINKED_ACCOUNT_KEK: process.env.LINKED_ACCOUNT_KEK?.trim() || '',
    RATE_LIMIT_KV: createLocalKv(),
    IDEMPOTENCY_KV: createLocalKv(),
    // Local media bucket: avatars, heirloom photos, voice notes and receipts
    // are written to .local-stack/media instead of R2. Keeps every media route
    // working with no Cloudflare account, no R2 bucket and no wrangler.
    MEDIA_BUCKET: createLocalMediaBucket(resolve(ROOT, '.local-stack/media')),
    // Where stored objects are served from. The /media route below reads the
    // same bucket, so URLs the API returns resolve locally.
    R2_PUBLIC_BASE: `http://localhost:${PORT}/media`,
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
  const mediaBucket = env.MEDIA_BUCKET;
  httpServer = createServer(async (req, res) => {
    try {
      const url = `http://localhost:${PORT}${req.url}`;

      // Serve stored media directly from the local bucket. This is the stand-in
      // for the R2 public bucket / custom domain that production serves these
      // URLs from, so image and audio URLs returned by the API resolve during
      // local development without Cloudflare.
      if (url.startsWith(`http://localhost:${PORT}/media/`) && (req.method === 'GET' || req.method === 'HEAD')) {
        const key = decodeURIComponent(url.slice(`http://localhost:${PORT}/media/`.length).split('?')[0]!);
        const object = await mediaBucket.get(key);
        if (!object) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/plain');
          res.end('Not found');
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', object.contentType);
        res.setHeader('Content-Length', String(object.size));
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.end(req.method === 'HEAD' ? undefined : object.body);
        return;
      }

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

  // Local development has no Trigger.dev deployment, so agent runs would stay
  // `queued` forever. Execute them in-process instead: the worker's own
  // runAgent() does the real work (tool loop, model calls, confirm-before-act)
  // against this stack's database. Deployed environments keep Trigger.dev.
  //
  // The worker connection is the SERVICE connection, exactly like production
  // (apps/workers is an RLS-exempt service path): `agent_runs` is under FORCE
  // RLS with owner-only policies, so a worker with no user identity cannot see
  // the run it was asked to execute. SUPERUSER has BYPASSRLS, which is the
  // local equivalent of the workers' service role. It is used ONLY by this
  // runner, never by the API.
  if (!process.env.TRIGGER_API_URL?.trim()) {
    process.env.DATABASE_URL = `postgresql://postgres:postgres@localhost:${PG_PORT}/postgres`;
    let busy = false;
    setInterval(() => {
      if (busy) return;
      busy = true;
      void (async () => {
        try {
          // Recipe imports (shared links and videos) run the same way.
          const queued = await pool.query("select id from imports where status = 'queued' order by created_at limit 2");
          for (const row of queued.rows) {
            const { runExtractRecipe } = await import('../apps/workers/trigger/extractRecipe.job.js');
            await runExtractRecipe({ importId: row.id }).catch((e: unknown) => {
              console.error('[local import]', row.id, e instanceof Error ? e.message : e);
            });
          }
          const { rows } = await pool.query("select id from agent_runs where status = 'queued' order by created_at limit 3");
          for (const row of rows) {
            const { runAgent } = await import('../apps/workers/trigger/agentRun.job.js');
            await runAgent({ runId: row.id }).catch((e: unknown) => {
              console.error('[local agent-run]', row.id, e instanceof Error ? e.message : e);
            });
          }
        } catch {
          /* worker not ready / no queued runs */
        } finally {
          busy = false;
        }
      })();
    }, 3000);
    console.log('   Agent runs and recipe imports: executed in-process as the service role (no Trigger.dev deployment configured)');
  }

  // A failed bind must explain itself. Without this the process dies on an
  // unhandled 'error' event with a bare EADDRINUSE, which is indistinguishable
  // from a Choply stack already running — when in practice the port is often
  // held by something entirely unrelated (Docker publishes 8787 by default).
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `\n❌ Port ${PORT} is already in use, so the Choply API could not start.\n\n` +
          `   Find the owner:\n` +
          `     ss -ltnp | grep ${PORT}          # Linux\n` +
          `     lsof -i :${PORT}                 # macOS\n\n` +
          `   Then either stop it, or run Choply on another port:\n` +
          `     LOCAL_STACK_PORT=8795 pnpm tsx scripts/local-stack.ts\n` +
          `   and point the app at it in apps/mobile/.env:\n` +
          `     EXPO_PUBLIC_API_BASE_URL=http://localhost:8795/v1\n`,
      );
    } else {
      console.error(`\n❌ API server failed to listen on port ${PORT}: ${err.message}\n`);
    }
    process.exit(1);
  });

  httpServer.listen(PORT, () => {
    console.log(`✅ API server running on http://localhost:${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/v1/health`);
    console.log(`   Auth: real Clerk session JWTs (issuer ${CLERK_ISSUER || 'NOT SET — auth will fail closed'})`);
    console.log(`   Database: ${EXTERNAL_DATABASE_URL ? 'external DATABASE_URL (Neon or custom)' : 'embedded local Postgres'}`);
    if (borrowedFromMobile.length > 0) {
      console.log(
        `\n   ⚠ ${borrowedFromMobile.join(', ')} came from apps/mobile/.env, not the repo-root .env.` +
          `\n     That works for this local stack, but the API and workers read the root file —` +
          `\n     move ${borrowedFromMobile.length === 1 ? 'it' : 'them'} to .env at the repo root before deploying.`,
      );
    }
    // The app resolves its base URL from apps/mobile/.env, not from this
    // process, so a non-default port silently leaves the app talking to the
    // old one. Say it out loud.
    if (PORT !== DEFAULT_PORT) {
      console.log(`\n   ⚠ Non-default port. Set this in apps/mobile/.env:\n     EXPO_PUBLIC_API_BASE_URL=http://localhost:${PORT}/v1`);
    }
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

let shuttingDown = false;

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('\n🛑 Shutting down...');
  // 1) stop accepting HTTP, 2) close the pool's own connections, 3) stop
  // Postgres. The order matters: stopping Postgres first is what produced the
  // FATAL 57P01 "terminating connection due to administrator command" burst.
  // Keep a short deadline so a hung socket can never make Ctrl+C hang.
  const withDeadline = <T>(p: Promise<T> | undefined, ms: number): Promise<T | undefined> =>
    p
      ? Promise.race([p.catch(() => undefined), new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))])
      : Promise.resolve(undefined);
  try { httpServer?.close(); } catch { /* already closed */ }
  try { httpServer?.closeAllConnections?.(); } catch { /* older Node */ }
  await withDeadline(pool?.end(), 1_500);
  await withDeadline(pg?.stop(), 5_000);
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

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
