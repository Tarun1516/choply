import { describe, expect, it } from 'vitest';
import { parseEnv } from '../parse-env';

describe('parseEnv', () => {
  it('drops a trailing # comment from an unquoted value (the Bug A regression)', () => {
    // The real .env.example line: value is empty, comment documents the field.
    const env = parseEnv(
      'DATABASE_URL=                        # Neon pooled string: postgres://USER:PASS@ep-xxx-pooler.REGION.aws.neon.tech/DB?sslmode=require\n',
    );
    expect(env.DATABASE_URL).toBeUndefined();
  });

  it('keeps a real connection string and still strips its comment', () => {
    const env = parseEnv('DATABASE_URL=postgres://u:p@h:5432/db?sslmode=require  # my db\n');
    expect(env.DATABASE_URL).toBe('postgres://u:p@h:5432/db?sslmode=require');
    expect(() => new URL(env.DATABASE_URL!)).not.toThrow();
  });

  it('keeps a # inside a value when it is not preceded by whitespace', () => {
    expect(parseEnv('DATABASE_URL=postgres://u:pa#ss@h/db\n').DATABASE_URL).toBe('postgres://u:pa#ss@h/db');
  });

  it('keeps a # inside a quoted value', () => {
    expect(parseEnv('MOTD="hello # world"\n').MOTD).toBe('hello # world');
    expect(parseEnv("MOTD='hello # world'\n").MOTD).toBe('hello # world');
  });

  it('trims a comment after a quoted value', () => {
    expect(parseEnv('CLERK_ISSUER="https://x.clerk.accounts.dev"  # issuer\n').CLERK_ISSUER).toBe(
      'https://x.clerk.accounts.dev',
    );
  });

  it('handles export prefixes, CRLF, and surrounding whitespace in the key', () => {
    const env = parseEnv('export CLERK_ISSUER = https://x.clerk.accounts.dev\r\nEXPO_PUBLIC_ENV=development\r\n');
    expect(env.CLERK_ISSUER).toBe('https://x.clerk.accounts.dev');
    expect(env.EXPO_PUBLIC_ENV).toBe('development');
  });

  it('omits blank values, comments and malformed lines', () => {
    const env = parseEnv(['# a comment', 'EMPTY=', 'NO_EQUALS_LINE', 'QUOTED=""', 'OK=1'].join('\n'));
    expect(env).toEqual({ OK: '1' });
  });
});
