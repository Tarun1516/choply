import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'drizzle-kit';
import { parseEnv } from '../../scripts/parse-env';

// Load the repo-root .env (same file scripts/local-stack.ts reads) so
// `pnpm db:migrate` / `pnpm db:generate` hit the configured database without
// exporting anything by hand. Shell-exported vars still win.
// Parsing rules live in scripts/parse-env.ts — a trailing `# comment` is not
// part of the value (it documents the field in .env.example).
function loadRootEnv(): void {
  const here = dirname(fileURLToPath(import.meta.url)); // packages/db
  for (const candidate of [resolve(here, '.env'), resolve(here, '..', '..', '.env')]) {
    let raw: string;
    try {
      raw = readFileSync(candidate, 'utf8');
    } catch {
      continue;
    }
    for (const [key, value] of Object.entries(parseEnv(raw))) {
      if (process.env[key] === undefined) process.env[key] = value;
    }
  }
}
loadRootEnv();

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Migrations run as the database OWNER: DATABASE_URL_OWNER when the role
    // split has been applied (scripts/neon-app-role.ts), otherwise whichever
    // DATABASE_URL is configured. The API itself logs in as `app_user`, which
    // has no DDL rights on purpose.
    url: process.env.DATABASE_URL_OWNER ?? process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54322/postgres',
  },
});
