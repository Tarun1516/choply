import { describe, expect, it } from 'vitest';
import { resolveStackEnv } from '../stack-env';

// Regression: keys were filled in apps/mobile/.env, but the stack read only the
// repo-root .env and exited with "CLERK_ISSUER is empty" while the file the user
// had just edited visibly contained it.
describe('resolveStackEnv', () => {
  it('falls back to apps/mobile/.env for CLERK_ISSUER and reports it as borrowed', () => {
    const { env, borrowed } = resolveStackEnv({}, { CLERK_ISSUER: 'https://x.clerk.accounts.dev' }, {});
    expect(env.CLERK_ISSUER).toBe('https://x.clerk.accounts.dev');
    expect(borrowed).toEqual(['CLERK_ISSUER']);
  });

  it('prefers the repo-root .env over the mobile file', () => {
    const { env, borrowed } = resolveStackEnv(
      { CLERK_ISSUER: 'https://root.clerk.accounts.dev' },
      { CLERK_ISSUER: 'https://mobile.clerk.accounts.dev' },
      {},
    );
    expect(env.CLERK_ISSUER).toBe('https://root.clerk.accounts.dev');
    expect(borrowed).toEqual([]);
  });

  it('prefers an exported shell variable over both files', () => {
    const { env } = resolveStackEnv(
      { CLERK_ISSUER: 'https://root.clerk.accounts.dev' },
      { CLERK_ISSUER: 'https://mobile.clerk.accounts.dev' },
      { CLERK_ISSUER: 'https://shell.clerk.accounts.dev' },
    );
    expect(env.CLERK_ISSUER).toBe('https://shell.clerk.accounts.dev');
  });

  it('never borrows DATABASE_URL from the mobile file (local runs stay on embedded Postgres)', () => {
    const { env, borrowed } = resolveStackEnv({}, { DATABASE_URL: 'postgresql://remote/db' }, {});
    expect(env.DATABASE_URL).toBeUndefined();
    expect(borrowed).not.toContain('DATABASE_URL');
  });

  it('never borrows unrelated backend secrets from the mobile file', () => {
    const { env } = resolveStackEnv({}, { GEMINI_API_KEY: 'k', LIVEKIT_API_SECRET: 's' }, {});
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.LIVEKIT_API_SECRET).toBeUndefined();
  });
});
