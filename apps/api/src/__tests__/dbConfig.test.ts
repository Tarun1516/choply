import { describe, expect, it } from 'vitest';
import { getDb } from '../db';

// Regression: an inline `# comment` read as the value of DATABASE_URL made
// getDb() hand a 275-char comment string to postgres(), which threw
// `TypeError: Invalid URL` from inside the driver on EVERY request — surfacing
// as a generic 500 (even on /v1/health). The guard must fail loudly instead.
describe('getDb', () => {
  it('returns null when DATABASE_URL is unset or blank', () => {
    expect(getDb({} as never)).toBeNull();
    expect(getDb({ DATABASE_URL: '   ' } as never)).toBeNull();
  });

  it('rejects a value that is really an inline comment', () => {
    const comment =
      '                        # Neon pooled string: postgres://USER:PASS@ep-xxx-pooler.REGION.aws.neon.tech/DB?sslmode=require';
    expect(() => getDb({ DATABASE_URL: comment } as never)).toThrow(/not a valid postgres:\/\/ URL/);
  });

  it('rejects a non-postgres scheme', () => {
    expect(() => getDb({ DATABASE_URL: 'https://example.com/db' } as never)).toThrow(/not a valid postgres:\/\/ URL/);
  });

  it('accepts a valid postgres URL', () => {
    const db = getDb({ DATABASE_URL: 'postgres://u:p@localhost:5432/db' } as never);
    expect(db).not.toBeNull();
  });
});
