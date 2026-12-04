// Discovery contract tests — chats, SSE messages (off-topic path),
// proposals accept/decline/variants, find-similar, proposals inbox
// (API spec §2.3, F2). Real discoveryRoutes + stubbed DB.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { discoveryRoutes } from '../routes/discovery';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

const USER = 'user-1';
const CHAT_ID = '123e4567-e89b-42d3-a456-426614174000';
const PROPOSAL_ID = '223e4567-e89b-42d3-a456-426614174000';
const RECIPE_ID = '323e4567-e89b-42d3-a456-426614174000';

function kv(): KVNamespace {
  const store = new Map<string, string>();
  return {
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => {
      store.set(k, v);
    },
    delete: async (k: string) => {
      store.delete(k);
    },
    list: async () => ({ keys: [], list_complete: true, cacheStatus: null }),
    getWithMetadata: async () => ({ value: null, metadata: null, cacheStatus: null }),
  } as unknown as KVNamespace;
}

 
function valuesResult(rows: any[] = [{ id: 'row-1', used: 1 }]): any {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  (p as Record<string, unknown>).onConflictDoUpdate = () => ({ returning: async () => rows });
  return p;
}

function whereResult(rows: unknown[] = []) {
  const p = Promise.resolve(rows) as unknown as Record<string, unknown>;
  (p as Record<string, unknown>).returning = async () => rows;
  return p;
}

 
function makeDb(over: Record<string, any> = {}, rows: { insert?: any[]; update?: any[] } = {}): DbClient {
  return {
    query: new Proxy(over, {
      get: (t, p) => {
        if (p in t) return (t as Record<string, unknown>)[p as string];
        return { findFirst: async () => null, findMany: async () => [] };
      },
    }),
     
    insert: (_t: any) => ({ values: (_v: any) => valuesResult(rows.insert) }),
     
    update: (_t: any) => ({ set: (_v: any) => ({ where: (_w: any) => whereResult(rows.update ?? []) }) }),
     
    delete: (_t: any) => ({ where: (_w: any) => whereResult([]) }),
    execute: async () => ({ rows: [] }),
  } as unknown as DbClient;
}

 
function q(first: any = null, many: any[] = []) {
  return { findFirst: async () => first, findMany: async () => many };
}

function buildApp(db: DbClient | null) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: USER, role: 'authenticated', email: 'u1@x' });
    c.set('db', db);
    await next();
  });
  app.route('/ai', discoveryRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

function baseEnv() {
  return {
    R2_PUBLIC_BASE: 'https://r2.example',
    RATE_LIMIT_KV: kv(),
    IDEMPOTENCY_KV: kv(),
    MEDIA_BUCKET: {} as R2Bucket,
  } as unknown as Env;
}

const json = (body: unknown) =>
  ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) as RequestInit;

const chatRow = { id: CHAT_ID, ownerId: USER, title: null, messageCount: 0, updatedAt: new Date() };

describe('discovery chats', () => {
  it('creates a chat with 201', async () => {
    const app = buildApp(makeDb({}, { insert: [{ id: CHAT_ID }] }));
    const res = await app.request('/ai/chats', json({ title: 'Dinner ideas' }), baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).id).toBe(CHAT_ID);
  });

  it('lists chats with 200', async () => {
    const app = buildApp(makeDb({ aiChats: q(null, [{ id: CHAT_ID, title: 'T', updatedAt: new Date(), messageCount: 2 }]) }));
    const res = await app.request('/ai/chats', {}, baseEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.data).toHaveLength(1);
  });

  it('reads messages with 200 and 404s foreign chats', async () => {
    const app = buildApp(
      makeDb({ aiChats: q(chatRow), aiChatMessages: q(null, [{ id: 'm1', role: 'user', content: 'hi', citations: null, createdAt: new Date() }]) }),
    );
    const res = await app.request(`/ai/chats/${CHAT_ID}/messages`, {}, baseEnv());
    expect(res.status).toBe(200);
    const foreign = buildApp(makeDb({ aiChats: q(null) }));
    const missing = await foreign.request(`/ai/chats/${CHAT_ID}/messages`, {}, baseEnv());
    expect(missing.status).toBe(404);
  });

  it('rejects empty message content with 400', async () => {
    const app = buildApp(makeDb({ aiChats: q(chatRow) }));
    const res = await app.request(`/ai/chats/${CHAT_ID}/messages`, json({ content: '' }), baseEnv());
    expect(res.status).toBe(400);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('VALIDATION_FAILED');
  });

  it('404s messages for a missing chat', async () => {
    const app = buildApp(makeDb({ aiChats: q(null) }));
    const res = await app.request(`/ai/chats/${CHAT_ID}/messages`, json({ content: 'paneer tikka?' }), baseEnv());
    expect(res.status).toBe(404);
  });

  it('refuses off-topic asks without spending a model turn', async () => {
    const app = buildApp(
      makeDb({ aiChats: q(chatRow) }, { insert: [{ id: 'msg-1' }] }),
    );
    const res = await app.request(
      `/ai/chats/${CHAT_ID}/messages`,
      json({ content: 'debug my python homework loop please' }),
      baseEnv(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, any>;
    expect(body.refused).toBe(true);
    expect(typeof body.reply).toBe('string');
  });
});

describe('discovery proposals', () => {
  const proposal = { id: PROPOSAL_ID, chatId: CHAT_ID, recipeDraft: { title: 'Dal', servings: 2 }, status: 'pending' };

  it('accepts an owned proposal with 201', async () => {
    const app = buildApp(
      makeDb(
        { aiProposals: q(proposal), aiChats: q({ id: CHAT_ID }) },
        { insert: [{ id: RECIPE_ID }] },
      ),
    );
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(201);
    expect(((await res.json()) as Record<string, any>).recipeId).toBe(RECIPE_ID);
  });

  it('accept hides foreign proposals as 404 (ownership boundary)', async () => {
    const app = buildApp(makeDb({ aiProposals: q(proposal), aiChats: q(null) }));
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(404);
  });

  it('accept 404s missing proposals', async () => {
    const app = buildApp(makeDb({ aiProposals: q(null) }));
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/accept`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(404);
  });

  it('declines with 204 and 404s foreign proposals', async () => {
    const app = buildApp(makeDb({ aiProposals: q(proposal), aiChats: q({ id: CHAT_ID }) }));
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/decline`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(204);
    const foreign = buildApp(makeDb({ aiProposals: q(proposal), aiChats: q(null) }));
    const missing = await foreign.request(`/ai/proposals/${PROPOSAL_ID}/decline`, { method: 'POST' }, baseEnv());
    expect(missing.status).toBe(404);
  });

  it('variants reject empty instructions with 400', async () => {
    const app = buildApp(makeDb({ aiProposals: q(proposal), aiChats: q({ id: CHAT_ID }) }));
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/variants`, json({ instruction: '' }), baseEnv());
    expect(res.status).toBe(400);
  });

  it('variants fail closed without GEMINI_API_KEY (502)', async () => {
    const app = buildApp(makeDb({ aiProposals: q(proposal), aiChats: q({ id: CHAT_ID }) }));
    const res = await app.request(`/ai/proposals/${PROPOSAL_ID}/variants`, json({ instruction: 'make it vegan' }), baseEnv());
    expect(res.status).toBe(502);
    expect(((await res.json()) as Record<string, any>).error.code).toBe('PROVIDER_ERROR');
  });

  it('proposals inbox rejects unknown status with 400 and lists with 200', async () => {
    const app = buildApp(makeDb());
    const bad = await app.request('/ai/proposals?status=archived', {}, baseEnv());
    expect(bad.status).toBe(400);
    const listed = buildApp(
      makeDb({
        aiChats: q(null, [{ id: CHAT_ID, title: 'T' }]),
        aiProposals: q(null, [{ id: PROPOSAL_ID, chatId: CHAT_ID, status: 'discarded', recipeDraft: { title: 'Soup' }, parentProposalId: null, createdAt: new Date() }]),
      }),
    );
    const res = await listed.request('/ai/proposals?status=discarded', {}, baseEnv());
    expect(res.status).toBe(200);
    expect(((await res.json()) as Record<string, any>).data).toHaveLength(1);
  });

  it('find-similar 404s missing recipes and seeds a chat with 201', async () => {
    const missing = buildApp(makeDb({ recipes: q(null) }));
    const nf = await missing.request(`/ai/recipes/${RECIPE_ID}/find-similar`, { method: 'POST' }, baseEnv());
    expect(nf.status).toBe(404);
    const app = buildApp(
      makeDb({ recipes: q({ id: RECIPE_ID, title: 'Dal', cuisine: 'Indian', dietTags: ['vegan'], ownerId: USER, workspaceId: null }) }, { insert: [{ id: CHAT_ID }] }),
    );
    const res = await app.request(`/ai/recipes/${RECIPE_ID}/find-similar`, { method: 'POST' }, baseEnv());
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, any>;
    expect(body.chatId).toBe(CHAT_ID);
    expect(body.seedAsk).toContain('Dal');
  });
});

describe('discovery streaming failures', () => {
  const ask = json({ content: 'spicy paneer with peppers, 20 minutes' });

  it('streams a real error event when the provider rejects the model', async () => {
    const { vi } = await import('vitest');
    // The retired-model 404 that made every chat turn fail silently.
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ error: { code: 404, message: 'models/gemini-x is no longer available' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    try {
      const app = buildApp(
        makeDb({ aiChats: q(chatRow), aiChatMessages: q(null, []) }, { insert: [{ id: 'msg-1' }] }),
      );
      const env = { ...baseEnv(), GEMINI_API_KEY: 'test-key' } as unknown as Env;
      const res = await app.request(`/ai/chats/${CHAT_ID}/messages`, ask, env);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const body = await res.text();
      expect(body).toContain('"type":"error"');
      // A provider failure must never be dressed up as an assistant reply.
      expect(body).not.toContain('"type":"token"');
      // …and it has to be cook-safe copy, not the raw provider string.
      expect(body).not.toContain('models/gemini-x');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports a missing key as a real, actionable error instead of silence', async () => {
    const app = buildApp(
      makeDb({ aiChats: q(chatRow), aiChatMessages: q(null, []) }, { insert: [{ id: 'msg-1' }] }),
    );
    const res = await app.request(`/ai/chats/${CHAT_ID}/messages`, ask, baseEnv());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('"type":"error"');
  });
});
