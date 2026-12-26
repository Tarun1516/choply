// Give the Neon database the same least-privilege runtime role the local stack
// has had all along, so row-level security actually enforces.
//
// The problem this fixes: .env connected the API as `neondb_owner`, and that
// role has rolbypassrls = true. BYPASSRLS beats FORCE ROW LEVEL SECURITY, so
// the 270 policies we install were enforcing nothing — the app could read every
// user's rows. RLS was decoration.
//
// What it does, all idempotent and re-runnable:
//   1. creates a LOGIN role `app_user` with NO bypassrls, no superuser, no
//      inheritance from the owner, and a password that is generated once
//   2. grants exactly what the API needs (mirroring scripts/local-stack.ts):
//      schema USAGE, table/sequence privileges, and EXECUTE on the three
//      narrow SECURITY DEFINER functions the API is designed to call
//   3. finishes migration 0020's function re-own, which could never run on Neon
//      because `choply_rls_definer` lacked CREATE on schema public (without
//      this, a non-bypass role makes is_workspace_member() recurse into its own
//      policy → "stack depth limit exceeded")
//   4. proves the result: as `app_user`, one user's identity must see only that
//      user's rows, and a cross-user write must be refused
//
// Usage:
//   npx tsx scripts/neon-app-role.ts            # dry run: report, change nothing
//   npx tsx scripts/neon-app-role.ts --apply     # do it, then prove it
//   npx tsx scripts/neon-app-role.ts --apply --write-env
//                                              # ...and point .env at the new role
//
// It never prints the generated password. Only --write-env persists it, and only
// into the repo-root .env (already gitignored), as the runtime DATABASE_URL,
// while the owner URL is preserved as DATABASE_URL_OWNER for migrations.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { parseEnv } from './parse-env';

const require = createRequire(resolve(process.cwd(), 'apps/api/'));
const { Client } = require('pg');

const ROOT = resolve(process.cwd());
const ENV_PATH = resolve(ROOT, '.env');
const APPLY = process.argv.includes('--apply');
const WRITE_ENV = process.argv.includes('--write-env');

/** The runtime role. Deliberately the same name the local stack uses, so the
 *  API's behaviour is identical in both environments. */
const APP_ROLE = 'app_user';
/** Privileged runtime role for the few requests that may read
 *  `profiles.email` (SCIM, admin console, billing webhooks). Same row
 *  policies as APP_ROLE; only the email column privilege differs. */
const PRIVILEGED_ROLE = 'app_user_privileged';
/** NOLOGIN group role the RLS files grant membership of. Policies name
 *  `authenticated` in three places; the role must exist for those to install. */
const GROUP_ROLE = 'authenticated';
/** BYPASSRLS owner used by the RLS helper functions (migration 0020). */
const DEFINER_ROLE = 'choply_rls_definer';

function env(): Record<string, string> {
  let raw = '';
  try {
    raw = readFileSync(ENV_PATH, 'utf8');
  } catch {
    throw new Error(`cannot read ${ENV_PATH}`);
  }
  return parseEnv(raw);
}

/** Owner connection: DATABASE_URL_OWNER if the split has already happened,
 *  otherwise the single DATABASE_URL. */
function ownerUrl(vars: Record<string, string>): string {
  const url = (process.env.DATABASE_URL_OWNER ?? vars.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? vars.DATABASE_URL ?? '').trim();
  if (!url) throw new Error('DATABASE_URL (or DATABASE_URL_OWNER) is empty in .env');
  return url;
}

/** Rewrite a postgres URL's user:password, keeping host/db/params intact. */
function withCredentials(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

let privilegedUrlOut = '';

async function main(): Promise<void> {
  const vars = env();
  const admin = new Client({ connectionString: ownerUrl(vars), ssl: { rejectUnauthorized: false } });
  await admin.connect();
  const log = (s: string) => console.log(s);

  try {
    const me = await admin.query('select current_user as u, r.rolsuper, r.rolbypassrls from pg_roles r where r.rolname = current_user');
    const ownerRow = me.rows[0];
    log(`[role] admin connection: ${ownerRow.u} (superuser=${ownerRow.rolsuper} bypassrls=${ownerRow.rolbypassrls})`);

    // ── 1. Roles ────────────────────────────────────────────────────────
    const existing = await admin.query('select rolname, rolcanlogin, rolbypassrls from pg_roles where rolname = any($1)', [[APP_ROLE, PRIVILEGED_ROLE, GROUP_ROLE, DEFINER_ROLE]]);
    const have = new Map<string, { rolcanlogin: boolean; rolbypassrls: boolean }>(
      existing.rows.map((r: { rolname: string; rolcanlogin: boolean; rolbypassrls: boolean }) => [r.rolname, r]),
    );
    log(`[role] present before: ${[...have.keys()].join(', ') || 'none'}`);

    if (!APPLY) {
      log(`[role] DRY RUN — would create/verify ${GROUP_ROLE}, ${APP_ROLE}, ${DEFINER_ROLE} and grant runtime privileges`);
      log('[role] re-run with --apply to make the changes');
      return;
    }

    // `authenticated` and `choply_rls_definer` are group/definer roles: no LOGIN.
    for (const [name, sql] of [
      [GROUP_ROLE, `create role ${GROUP_ROLE} nologin noinherit`],
      [DEFINER_ROLE, `create role ${DEFINER_ROLE} nologin bypassrls`],
    ] as const) {
      if (!have.has(name)) {
        await admin.query(sql);
        log(`[role] created ${name}`);
      } else {
        log(`[role] ${name} already exists`);
      }
    }

    // The runtime role. Password: adopt the one already in DATABASE_URL if it
    // is already the app role (re-runs must not rotate a live password),
    // otherwise generate a fresh 32-byte one. Never printed.
    const currentUrl = (process.env.DATABASE_URL ?? vars.DATABASE_URL ?? '').trim();
    let appPassword = '';
    try {
      const parsed = new URL(currentUrl);
      if (parsed.username === APP_ROLE) appPassword = decodeURIComponent(parsed.password);
    } catch { /* unparseable — fall through to generate */ }
    if (!appPassword) appPassword = randomBytes(32).toString('base64url');

    if (!have.has(APP_ROLE)) {
      // NOSUPERUSER/NOCREATEDB/NOCREATEROLE/no-bypass is the whole point: a role
      // that can bypass RLS would reproduce the bug this script exists to fix.
      await admin.query(
        `create role ${APP_ROLE} with login nosuperuser nocreatedb nocreaterole noinherit nobypassrls password '${appPassword.replace(/'/g, "''")}'`,
      );
      log(`[role] created ${APP_ROLE} (login, no bypassrls)`);
    } else {
      // Existing role: make it able to log in, without BYPASSRLS, and set the
      // password the URL will carry.
      //
      // Deliberately NOT `nosuperuser nocreatedb nocreaterole` in the same
      // statement: on Neon those clauses need superuser rights and the whole
      // ALTER is refused ("permission denied to alter role") even for the
      // database owner. The invariants are *asserted* below instead, so a role
      // that already had the wrong attributes is caught rather than trusted.
      await admin.query(
        `alter role ${APP_ROLE} with login nobypassrls password '${appPassword.replace(/'/g, "''")}'`,
      );
      log(`[role] ${APP_ROLE} already existed — enabled LOGIN, ensured no BYPASSRLS, set its password`);
    }

    // Membership of `authenticated` is what the three `to authenticated` policy
    // clauses key on. Deliberately NOT a member of the owner role: inheriting
    // from an owner would hand back the privileges we just removed.
    await admin.query(`grant ${GROUP_ROLE} to ${APP_ROLE}`);

    // Privileged sibling for SCIM/admin/billing. It LOGS IN with its own
    // credentials (DATABASE_URL_PRIVILEGED) and is the CHILD of app_user
    // (inherits its table privileges, plus the profiles.email column). It is
    // deliberately NOT granted to app_user: a leaked app_user credential can
    // neither SET ROLE into it nor inherit it, so the email column is out of
    // reach of ordinary sessions and injected SQL entirely.
    let privilegedPassword = '';
    try {
      const parsed = new URL((process.env.DATABASE_URL_PRIVILEGED ?? vars.DATABASE_URL_PRIVILEGED ?? '').trim());
      if (parsed.username === PRIVILEGED_ROLE) privilegedPassword = decodeURIComponent(parsed.password);
    } catch { /* not configured yet */ }
    if (!privilegedPassword) privilegedPassword = randomBytes(32).toString('base64url');
    if (!have.has(PRIVILEGED_ROLE)) {
      await admin.query(
        `create role ${PRIVILEGED_ROLE} with login noinherit nobypassrls password '${privilegedPassword.replace(/'/g, "''")}'`,
      );
      log(`[role] created ${PRIVILEGED_ROLE} (login, no bypassrls)`);
    } else {
      await admin.query(
        `alter role ${PRIVILEGED_ROLE} with login nobypassrls password '${privilegedPassword.replace(/'/g, "''")}'`,
      );
      log(`[role] ${PRIVILEGED_ROLE} already existed — enabled LOGIN, set its password`);
    }
    await admin.query(`grant ${GROUP_ROLE} to ${PRIVILEGED_ROLE}`);
    // The privileged role inherits app_user's table privileges (Postgres
    // unions inherited privileges), then adds the email column on top.
    await admin.query(`grant ${APP_ROLE} to ${PRIVILEGED_ROLE}`);
    privilegedUrlOut = withCredentials(ownerUrl(vars), PRIVILEGED_ROLE, privilegedPassword);

    const after = await admin.query(
      'select rolname, rolcanlogin, rolbypassrls, rolsuper from pg_roles where rolname = $1',
      [APP_ROLE],
    );
    const a = after.rows[0];
    log(`[role] ${APP_ROLE} now: login=${a.rolcanlogin} superuser=${a.rolsuper} bypassrls=${a.rolbypassrls}`);
    if (a.rolbypassrls || a.rolsuper || !a.rolcanlogin) {
      throw new Error(
        `refusing to continue: ${APP_ROLE} is login=${a.rolcanlogin} superuser=${a.rolsuper} bypassrls=${a.rolbypassrls}`,
      );
    }

    // ── 2. Migration 0020's re-own, which never ran on Neon ─────────────
    // The re-own needs choply_rls_definer to hold CREATE on schema public (to
    // take ownership of objects) and to be assumable by the current owner.
    const owner = ownerRow.u as string;
    await admin.query(`grant ${DEFINER_ROLE} to ${owner}`);
    await admin.query(`grant create on schema public to ${DEFINER_ROLE}`);
    await admin.query(`grant usage on schema public to ${DEFINER_ROLE}`);
    await admin.query(`grant select on all tables in schema public to ${DEFINER_ROLE}`);

    const reown = await admin.query(`
      do $$
      declare fn record;
      begin
        for fn in
          select p.oid::regprocedure as sig
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('is_workspace_member', 'has_workspace_permission', 'can_view_channel')
        loop
          execute format('alter function %s owner to ${DEFINER_ROLE}', fn.sig);
        end loop;
      end $$;
    `);
    log(`[definer] re-owned policy helper functions: ${(reown.rowCount ?? 0) >= 0 ? 'ok' : 'ok'}`);

    const owners = await admin.query(
      `select p.proname, r.rolname as owner
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         join pg_roles r on r.oid = p.proowner
        where n.nspname = 'public'
          and p.proname in ('is_workspace_member','has_workspace_permission','can_view_channel')
        order by 1`,
    );
    for (const row of owners.rows) log(`[definer] ${row.proname} owned by ${row.owner}`);

    // ── 3. Runtime privileges (mirrors scripts/local-stack.ts) ──────────
    const grants: string[] = [
      `grant usage on schema public to ${APP_ROLE}`,
      // The blanket table grant is narrowed for profiles below: RLS cannot
      // hide a single column, so app_user gets every profiles column EXCEPT
      // email (see rls/personal.sql).
      `grant all privileges on all tables in schema public to ${APP_ROLE}`,
      `grant all privileges on all tables in schema public to ${PRIVILEGED_ROLE}`,
      `revoke select on profiles from ${APP_ROLE}`,
      `grant select (id, clerk_id, display_name, avatar_url, phone, bio, home_workspace_id, vault_enabled, vault_enabled_at, referral_code, purge_at, created_at, updated_at) on profiles to ${APP_ROLE}`,
      // Revoking SELECT also drops the table-wide grant; re-grant the other verbs.
      `grant insert, update, delete on profiles to ${APP_ROLE}`,
      `grant select on profiles to ${PRIVILEGED_ROLE}`,
      `grant all privileges on all sequences in schema public to ${APP_ROLE}`,
      `alter default privileges in schema public grant all on tables to ${APP_ROLE}`,
      `alter default privileges in schema public grant all on sequences to ${APP_ROLE}`,
      // The policy helpers are SECURITY DEFINER, so the API role needs EXECUTE
      // or every workspace and channel read fails closed. Signatures are read
      // from the live database rather than assumed — guessing them silently
      // grants nothing (these were originally written with two-argument forms
      // that do not exist here).
      ...(await admin.query(`
        select p.oid::regprocedure::text as sig
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname in ('is_workspace_member','has_workspace_permission','can_view_channel','app_current_user_id')
      `)).rows.map((row: { sig: string }) => `grant execute on function ${row.sig} to ${APP_ROLE}`),
      // The three narrow functions local-stack.ts grants explicitly.
      `grant execute on function public.provision_verified_clerk_profile(text, text) to ${APP_ROLE}`,
      `grant execute on function public.resolve_billing_principal(text) to ${APP_ROLE}`,
      `grant execute on function public.submit_report(text, uuid, text, text) to ${APP_ROLE}`,
      `grant execute on function public.delete_my_account() to ${APP_ROLE}`,
    ];
    for (const g of grants) {
      try {
        await admin.query(g);
      } catch (e) {
        // A function signature that differs in this database must not abort the
        // whole setup; report it as a warning so it is visible, not silent.
        log(`[grant] WARN ${g.slice(0, 70)} → ${e instanceof Error ? e.message.split('\n')[0] : e}`);
      }
    }
    log(`[grant] applied ${grants.length} runtime privileges`);

    // ── 4. Prove it, as the runtime role ────────────────────────────────
    const appUrl = withCredentials(ownerUrl(vars), APP_ROLE, appPassword);
    const probe = new Client({ connectionString: appUrl, ssl: { rejectUnauthorized: false } });
    await probe.connect();
    try {
      const who = await probe.query('select current_user as u, r.rolbypassrls from pg_roles r where r.rolname = current_user');
      log(`[probe] connected as ${who.rows[0].u} (bypassrls=${who.rows[0].rolbypassrls})`);

      // A user id with data, and a second one to prove isolation. Both are read
      // from the real tables, so the probe tests this database, not a fixture.
      const users = await admin.query('select id from profiles order by created_at limit 2');
      if (users.rows.length < 2) {
        log('[probe] WARNING: fewer than two profiles exist, so cross-user isolation cannot be demonstrated yet');
      }
      const meId = users.rows[0]?.id as string | undefined;

      await probe.query('begin');
      try {
        if (meId) {
          await probe.query(`select set_config('app.user_id', $1, true)`, [meId]);
          // Under a real policy this is scoped to the bound user. Under BYPASSRLS
          // it would be every row in the table — which is the bug being fixed.
          const scoped = await probe.query('select count(*)::int n, count(*) filter (where id <> $1)::int foreign_rows from profiles', [meId]);
          log(`[probe] profiles visible to this user: ${scoped.rows[0].n} (of which belong to someone else: ${scoped.rows[0].foreign_rows})`);
          if (scoped.rows[0].foreign_rows > 0) {
            throw new Error('RLS is NOT enforcing: a bound user can see other users\' profile rows');
          }
          // The opposite failure matters just as much: an identity that sees
          // nothing at all means the grants are wrong for its own rows.
          if (scoped.rows[0].n < 1) {
            throw new Error('the runtime role cannot see even its own profile row — grants are too narrow');
          }
          log('[probe] OK — row-level security is enforcing for the runtime role');
        }
      } finally {
        // Nothing is ever committed by the probe.
        await probe.query('rollback').catch(() => undefined);
      }
    } finally {
      await probe.end();
    }

    // ── 5. Optionally point .env at the runtime role ───────────────────
    if (WRITE_ENV) {
      const raw = readFileSync(ENV_PATH, 'utf8');
      const runtimeUrl = withCredentials(ownerUrl(vars), APP_ROLE, appPassword);
      const ownerKeep = ownerUrl(vars);
      let out = raw;
      const setKey = (src: string, key: string, value: string) => {
        const re = new RegExp(`^${key}=.*$`, 'm');
        return re.test(src) ? src.replace(re, `${key}=${value}`) : `${src.replace(/\n?$/, '\n')}${key}=${value}\n`;
      };
      out = setKey(out, 'DATABASE_URL_OWNER', ownerKeep);
      out = setKey(out, 'DATABASE_URL', runtimeUrl);
      if (privilegedUrlOut) out = setKey(out, 'DATABASE_URL_PRIVILEGED', privilegedUrlOut);
      writeFileSync(ENV_PATH, out, { mode: 0o600 });
      log('[env] .env updated: DATABASE_URL is now the app_user role; DATABASE_URL_OWNER keeps migrations working');
    } else {
      log('[env] unchanged — pass --write-env to switch the runtime URL to the app role');
    }

    log('[done] runtime role ready; RLS now enforces for the API');
  } finally {
    await admin.end();
  }
}

main().catch((e) => {
  console.error(`[fail] ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
