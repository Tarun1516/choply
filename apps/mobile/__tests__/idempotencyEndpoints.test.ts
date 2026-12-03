// The API rejects a non-UUID Idempotency-Key with 400. Exercise the real
// endpoint wrappers (not just the generator) so a future `ps-${Date.now()}`
// regression fails here instead of only on a device.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn(async () => ({})) }));

vi.mock('../lib/client', () => ({
  api: {
    post,
    get: vi.fn(async () => ({ data: [] })),
    patch: vi.fn(async () => ({})),
    put: vi.fn(async () => ({})),
    del: vi.fn(async () => undefined),
    requestRaw: vi.fn(),
  },
}));

import {
  consumePantry, retryImport, startAgentRun, startPartnerSession,
} from '../lib/endpoints';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('guarded endpoint wrappers send UUID idempotency keys', () => {
  beforeEach(() => post.mockClear());

  it('pantry consume', async () => {
    await consumePantry('11111111-1111-4111-8111-111111111111', 2, 'g');
    expect((post.mock.calls[0] as unknown[] | undefined)?.[2]).toMatch(UUID);
  });

  it('partner session', async () => {
    await startPartnerSession({ recipeId: 'r1', language: 'en', camera: false });
    expect((post.mock.calls[0] as unknown[] | undefined)?.[2]).toMatch(UUID);
  });

  it('agent run', async () => {
    await startAgentRun('shopping', { prompt: 'x' });
    expect((post.mock.calls[0] as unknown[] | undefined)?.[2]).toMatch(UUID);
  });

  it('import retry', async () => {
    await retryImport('22222222-2222-4222-8222-222222222222');
    expect((post.mock.calls[0] as unknown[] | undefined)?.[2]).toMatch(UUID);
  });
});
