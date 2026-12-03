# Neon schema backups

Schema-only dumps of the Neon database (`DATABASE_URL` in the repo-root `.env`).
No row data is ever in these files — DDL, policies, functions, roles.

| file | when | what it is |
| --- | --- | --- |
| `neon-schema-before.sql` | before any repair | the state with `drizzle.__drizzle_migrations` EMPTY and only the drizzle-migration half of the RLS layer installed |
| `neon-schema-*.sql` | after a repair run | whatever `neon-repair.ts backup` last wrote |

## The exact commands

The pre-repair dump (taken before anything was mutated):

```bash
cd /home/tarun/choply
# Read DATABASE_URL with the repo's own .env parser (strips a trailing `# comment`):
export DATABASE_URL="$(npx tsx -e 'import{parseEnv}from"./scripts/parse-env";import{readFileSync}from"node:fs";process.stdout.write(parseEnv(readFileSync(".env","utf8")).DATABASE_URL??"")')"
mkdir -p scripts/backup
pg_dump "$DATABASE_URL" --schema-only --no-owner --no-privileges \
  -f scripts/backup/neon-schema-before.sql
```

Reproduce either dump with the repair tool (it reads the repo-root `.env`
itself, so nothing has to be exported by hand):

```bash
npx tsx scripts/neon-repair.ts backup
```

Notes:

* `--schema-only` — DDL/policies/functions only, never row data, so the file is
  safe to keep in the repo workspace and safe to share.
* `--no-owner --no-privileges` — the dump must be loadable by a role that is not
  `neondb_owner` / `neon_service`; ownership is re-derived on restore.
* The Neon `DATABASE_URL` is the **pooled** endpoint
  (`…-pooler.<region>.aws.neon.tech`). `pg_dump` works against it for
  `--schema-only`. If it ever refuses, strip the `-pooler` segment and dump
  through the direct endpoint.
* `pg_dump` 18 against a Neon server 18.x: fine. A `pg_dump` older than the
  server will refuse — use the client from the matching major version.
* Restoring is **not** part of any repair: `neon-repair.ts` only adds policies,
  ledger rows and missing functions, so a dump is a safety net, not a step.

Verify a dump is loadable shape-wise without touching the database:

```bash
grep -c 'CREATE TABLE' scripts/backup/neon-schema-before.sql
grep -c 'CREATE POLICY' scripts/backup/neon-schema-before.sql
```
