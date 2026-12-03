// Regression guard for the client/server idempotency contract. The API's
// idempotency() middleware rejects a key that is not UUID-v4 shaped, so any
// `ps-${Date.now()}`, `voice-...`, etc. made partner sessions, agent runs,
// consume, voice notes and imports fail with 400 from the real app while the
// API contract tests (which inject valid UUIDs) stayed green.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newIdempotencyKey } from '../lib/idempotency';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('client Idempotency-Key', () => {
  it('always emits a UUID-v4-shaped key', () => {
    for (let i = 0; i < 200; i += 1) expect(newIdempotencyKey()).toMatch(UUID_V4);
  });

  it('does not collapse keys generated in the same millisecond', () => {
    expect(new Set(Array.from({ length: 100 }, () => newIdempotencyKey())).size).toBe(100);
  });

  it('has no timestamp/prefixed keys left in interactive endpoint files', () => {
    for (const rel of ['../lib/endpoints.ts', '../app/share-intent.tsx', '../app/recipe/share.tsx']) {
      const source = readFileSync(resolve(__dirname, rel), 'utf8');
      expect(source, rel).not.toMatch(/Idempotency-Key[^\n]*Date\.now/);
      expect(source, rel).not.toMatch(/`(?:ps|ag|voice|share|consume|ws|draft)-[^`]*Date\.now/);
    }
  });
});
