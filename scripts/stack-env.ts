// Configuration precedence for scripts/local-stack.ts, kept in its own module
// with NO top-level side effects so it can be unit-tested without booting
// Postgres or the API server.
//
// Precedence, highest first:
//   1. variables already in the environment (shell `FOO=bar pnpm tsx …`)
//   2. repo-root `.env`          — the documented home for backend vars
//   3. apps/mobile/.env          — FALLBACK ONLY, and only for KEYS below
//
// (3) exists because the values are often filled in there first, and a copy of
// that file at the repo root is a common mistake. The backend never reads
// apps/mobile/.env at runtime, so without the fallback `pnpm tsx
// scripts/local-stack.ts` exits with "CLERK_ISSUER is empty" while the file the
// user just edited visibly contains it.
//
// Only the keys the stack needs are borrowed — a mobile file's other entries
// are never promoted into the backend config. In particular DATABASE_URL is
// never borrowed, so local runs keep using the embedded Postgres instead of
// silently jumping to whatever remote database the mobile file names.
export const MOBILE_FALLBACK_KEYS = [
  'CLERK_ISSUER',
  'CLERK_JWKS_URL',
  'CLERK_AUDIENCE',
  'MEDIA_SIGNING_SECRET',
] as const;

export function resolveStackEnv(
  root: Record<string, string>,
  mobile: Record<string, string>,
  shell: Record<string, string | undefined>,
): { env: Record<string, string | undefined>; borrowed: string[] } {
  const env: Record<string, string | undefined> = { ...shell };
  for (const [key, value] of Object.entries(root)) {
    if (env[key] === undefined) env[key] = value;
  }
  const borrowed: string[] = [];
  for (const key of MOBILE_FALLBACK_KEYS) {
    if (env[key] !== undefined) continue;
    const value = mobile[key];
    if (value === undefined) continue;
    env[key] = value;
    borrowed.push(key);
  }
  return { env, borrowed };
}
