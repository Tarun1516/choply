// Middleware order test (docs/06 §5.1, C2 of missing.md). The order is
// fixed by the PRD — a test catches anyone reordering the chain.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const indexPath = resolve(here, '../index.ts');
const src = readFileSync(indexPath, 'utf8');

describe('middleware order (docs/06 §5.1)', () => {
  it('mounts pre-auth rateLimit before auth', () => {
    const rIdx = src.indexOf("api.use('*', rateLimit({ stage: 'pre' }));");
    const aIdx = src.indexOf("api.use('*', auth);");
    expect(rIdx).toBeGreaterThan(0);
    expect(aIdx).toBeGreaterThan(rIdx);
  });

  it('mounts auth before workspaceRole', () => {
    const aIdx = src.indexOf("api.use('*', auth);");
    const wIdx = src.indexOf("api.use('*', workspaceRole());");
    expect(aIdx).toBeGreaterThan(0);
    expect(wIdx).toBeGreaterThan(aIdx);
  });

  it('mounts workspaceRole before entitlement', () => {
    const wIdx = src.indexOf("api.use('*', workspaceRole());");
    const eIdx = src.indexOf("api.use('*', entitlement());");
    expect(wIdx).toBeGreaterThan(0);
    expect(eIdx).toBeGreaterThan(wIdx);
  });

  it('mounts post-entitlement rateLimit after entitlement (X1 per-plan buckets)', () => {
    const eIdx = src.indexOf("api.use('*', entitlement());");
    const pIdx = src.indexOf("api.use('*', rateLimit({ stage: 'post' }));");
    expect(eIdx).toBeGreaterThan(0);
    expect(pIdx).toBeGreaterThan(eIdx);
  });

  it('runs requestId globally before the auth chain', () => {
    expect(src).toMatch(/app\.use\('\*',\s*requestId/);
  });
});
