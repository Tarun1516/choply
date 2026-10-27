import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'drizzle-kit';

// Load the repo-root .env (same file scripts/local-stack.ts reads) so
// `pnpm db:migrate` / `pnpm db:generate` hit the configured database without
// exporting anything by hand. Shell-exported vars still win. Dependency-free
// parser: KEY=VALUE lines, optional quotes, no export prefix, # comments.
function loadRootEnv(): void {
  const here = dirname(fileURLToPath(import.meta.url)); // packages/db
  for (const candidate of [resolve(here, '.env'), resolve(here, '..', '.env')]) {
    let raw: string;
    try {
      raw = readFileSync(candidate, 'utf8');
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const key = m[1]!;
      let value = m[2]!.trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (value === '') continue;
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
    // Neon pooled DATABASE_URL (from the repo-root .env). Unset → the local
    // Supabase-style dev Postgres on :54322.
    url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54322/postgres',
  },
});
