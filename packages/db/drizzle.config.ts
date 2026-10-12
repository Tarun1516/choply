import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    // Neon pooled DATABASE_URL. Local dev: point DATABASE_URL at a Neon
    // local proxy (e.g. `neon_local` on localhost) — same var, no code churn.
    url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:54322/postgres',
  },
});
