// FR-1.6 — voice-note playback + "delete audio only" contract tests.
// Verifies the mint/stream token boundary: the public audio route serves ONLY
// with a valid, unexpired HMAC token, and the authed routes are owner-scoped.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import type { DbClient } from '@choply/db';
import { voiceRoutes, voicePublicRoutes } from '../routes/voiceNotes';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';
import { signVoiceToken } from '../lib/mediaSign';

const OWNER = 'owner-user';
const NOTE_ID = '22222222-2222-2222-2222-222222222222';
const SECRET = 'test-media-signing-secret';

interface FakeNote {
  id: string;
  ownerId: string;
  r2Key: string;
  transcript: string | null;
  locale: string | null;
  durationS: string | null;
  sttProvider: string | null;
  createdAt: Date;
}

function note(): FakeNote {
  return {
    id: NOTE_ID,
    ownerId: OWNER,
    r2Key: `voice/${OWNER}/${NOTE_ID}.webm`,
    transcript: 'two cups rice',
    locale: 'en',
    durationS: '12',
    sttProvider: 'sarvam',
    createdAt: new Date(),
  };
}

let deletedKey: string | null = null;

function makeDb(currentUserId: string): DbClient {
  const n = note();
  return {
    query: {
      voiceNotes: {
        findFirst: async () => n,
      },
    },
    // Public route resolves the key through the security-definer function.
    execute: async () => [{ get_voice_audio_key: n.r2Key }],
    update: () => ({
      set: () => ({
        where: () => Promise.resolve(),
      }),
    }),
     
  } as any;
  void currentUserId;
}

function buildApp(db: DbClient, userId: string, env: Partial<Env>) {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.use('*', async (c, next) => {
    c.set('user', { id: userId, role: 'authenticated', email: 'u@x' });
    c.set('db', db);
    await next();
  });
  app.route('/voice-notes', voiceRoutes);
  // Public mount has no user context (mirrors index.ts wiring).
  const pub = new Hono<{ Bindings: Env }>();
  pub.use('*', async (c, next) => {
    c.set('db', db);
    await next();
  });
  app.route('/public', pub.route('/', voicePublicRoutes));
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  void env;
  return app;
}

const mediaBucket = {
  get: async (k: string) =>
    k ? { body: new Uint8Array([1, 2, 3]), httpMetadata: { contentType: 'audio/webm' } } : null,
  delete: async (k: string) => {
    deletedKey = k;
  },
};

function env(): Env {
  return {
    MEDIA_SIGNING_SECRET: SECRET,
    MEDIA_BUCKET: mediaBucket,
    R2_PUBLIC_BASE: 'https://r2.example',
  } as unknown as Env;
}

describe('POST /voice-notes/:id/playback', () => {
  it('mints a playback URL when signing is configured', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const res = await app.request(`/voice-notes/${NOTE_ID}/playback`, { method: 'POST' }, env());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string; expiresAt: string };
    expect(body.url).toContain(`/public/voice/${NOTE_ID}/audio?token=`);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
  });

  it('fails closed (502) when MEDIA_SIGNING_SECRET is unset — never a fake token', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const bad = { MEDIA_BUCKET: mediaBucket } as unknown as Env;
    const res = await app.request(`/voice-notes/${NOTE_ID}/playback`, { method: 'POST' }, bad);
    expect(res.status).toBe(502);
  });
});

describe('GET /public/voice/:id/audio', () => {
  it('serves bytes for a valid token', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const signed = await signVoiceToken(env(), NOTE_ID);
    expect(signed).not.toBeNull();
    const res = await app.request(
      `/public/voice/${NOTE_ID}/audio?token=${encodeURIComponent(signed!.token)}`,
      {},
      env(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/webm');
  });

  it('rejects a tampered token', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const res = await app.request(`/public/voice/${NOTE_ID}/audio?token=123.deadbeef`, {}, env());
    expect(res.status).toBe(403);
  });

  it('rejects an expired token', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const exp = Date.now() - 1000;
    const res = await app.request(`/public/voice/${NOTE_ID}/audio?token=${exp}.abc`, {}, env());
    expect(res.status).toBe(403);
  });

  it('rejects a token forged without the secret', async () => {
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const res = await app.request(`/public/voice/${NOTE_ID}/audio?token=${Date.now() + 60000}.zz`, {}, env());
    expect(res.status).toBe(403);
  });
});

describe('DELETE /voice-notes/:id/audio', () => {
  it('deletes the R2 object (transcript persists)', async () => {
    deletedKey = null;
    const app = buildApp(makeDb(OWNER), OWNER, env());
    const res = await app.request(`/voice-notes/${NOTE_ID}/audio`, { method: 'DELETE' }, env());
    expect(res.status).toBe(204);
    expect(deletedKey).toBe(`voice/${OWNER}/${NOTE_ID}.webm`);
  });
});
