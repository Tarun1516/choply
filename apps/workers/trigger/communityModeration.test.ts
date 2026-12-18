// Community moderation — Gemini Flash-Lite classify + no-key skip.
// Uses the exported `runCommunityModeration` with an injected fake db +
// mocked fetch (no DATABASE_URL, no network).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { posts, reports } from '@choply/db';
import {
  runCommunityModeration,
  keywordVerdictForText,
  resolveModerationVerdict,
  MODERATION_HIDE_THRESHOLD,
  MODERATION_FLAG_THRESHOLD,
} from './communityModeration.job';

const SAVED_ENV = { ...process.env };

function makeFakeDb(postRows: Array<Record<string, unknown>>) {
  const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const inserts: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const client = {
    select: (_fields: unknown) => ({
      from: (table: unknown) => ({
        where: (..._args: unknown[]) => {
          const rows = table === posts ? postRows : table === reports ? [] : [];
          const p = Promise.resolve(rows) as Promise<unknown[]> & { limit: (n: number) => Promise<unknown[]> };
          p.limit = async (n: number) => rows.slice(0, n);
          return p;
        },
      }),
    }),
    update: (table: unknown) => ({
      set: (vals: Record<string, unknown>) => ({
        where: async (..._args: unknown[]) => {
          updates.push({ table, values: vals });
          return [];
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: async (vals: Record<string, unknown>) => {
        inserts.push({ table, values: vals });
        return [];
      },
    }),
  };
  return { client: client as never, updates, inserts };
}

function geminiResponse(verdict: string, confidence: number) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict, confidence, reason: 'test verdict' }) }] } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

const THREE_POSTS = [
  { id: 'p-nsfw', kind: 'text', body: 'porn xxx explicit content here', mediaUrls: [], nsfwFlag: true, authorId: 'u-1' },
  { id: 'p-spam', kind: 'text', body: 'free iPhone click here now', mediaUrls: [], nsfwFlag: true, authorId: 'u-2' },
  { id: 'p-clean', kind: 'text', body: 'lovely dal tadka recipe for dinner', mediaUrls: [], nsfwFlag: true, authorId: 'u-3' },
];

beforeEach(() => vi.restoreAllMocks());
afterEach(() => {
  process.env = { ...SAVED_ENV };
  vi.restoreAllMocks();
});

describe('keyword pre-filter + thresholds (pure)', () => {
  it('flags nsfw/spam keywords deterministically', () => {
    expect(keywordVerdictForText('this is porn content').verdict).toBe('hide');
    expect(keywordVerdictForText('free iPhone click here').verdict).toBe('flag');
    expect(keywordVerdictForText('a wholesome dal recipe').verdict).toBe('allow');
  });

  it('high-confidence Gemini wins, low-confidence falls back to keywords', () => {
    expect(resolveModerationVerdict('allow', { verdict: 'hide', confidence: 0.95, reason: 'x' })).toBe('hide');
    expect(resolveModerationVerdict('allow', { verdict: 'hide', confidence: 0.3, reason: 'x' })).toBe('allow');
    expect(resolveModerationVerdict('hide', { verdict: 'allow', confidence: 0.3, reason: 'x' })).toBe('hide');
    expect(MODERATION_HIDE_THRESHOLD).toBeGreaterThanOrEqual(0.8);
    expect(MODERATION_FLAG_THRESHOLD).toBeGreaterThanOrEqual(0.6);
  });

  it('an allow never clears a flagged post when the image was not fully submitted', () => {
    // The model only saw part of the post, so its "clean" verdict is no
    // evidence at all: a flagged post stays flagged, a hidden one stays hidden.
    expect(resolveModerationVerdict('flag', { verdict: 'allow', confidence: 0.99, reason: 'x', imagesIncomplete: true })).toBe('flag');
    expect(resolveModerationVerdict('hide', { verdict: 'allow', confidence: 0.99, reason: 'x', imagesIncomplete: true })).toBe('hide');
    // With a complete view the allow may clear.
    expect(resolveModerationVerdict('flag', { verdict: 'allow', confidence: 0.99, reason: 'x', imagesIncomplete: false })).toBe('allow');
  });
});

describe('runCommunityModeration with Gemini (mocked fetch)', () => {
  it('hides high-confidence nsfw, flags spam, clears clean (DB writes as-is)', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const { client, updates, inserts } = makeFakeDb(THREE_POSTS);
    // Queue per-post verdicts: hide → flag → allow.
    const queued = [geminiResponse('hide', 0.95), geminiResponse('flag', 0.7), geminiResponse('allow', 0.9)];
    const seq = vi.fn(async () => queued.shift() ?? geminiResponse('allow', 0.9)) as unknown as typeof fetch;

    const out = await runCommunityModeration({ dbClient: client, fetchFn: seq });

    expect(out).toMatchObject({ scanned: 3, hidden: 1, flagged: 1, cleared: 1, status: 'ok' });
    expect(seq).toHaveBeenCalledTimes(3);
    // hide → soft-delete + inbox; allow → nsfwFlag cleared.
    expect(updates.length).toBe(2);
    expect(inserts.length).toBe(1);
    expect(inserts[0]!.values).toMatchObject({ userId: 'u-1', type: 'moderation_hidden' });
  });

  it('falls back to keywords on provider outage (never auto-clears)', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const { client } = makeFakeDb([
      { id: 'p-clean', kind: 'text', body: 'lovely dal recipe', mediaUrls: [], nsfwFlag: true, authorId: 'u-3' },
    ]);
    const fetchFn = (async () => new Response('boom', { status: 500 })) as typeof fetch;

    const out = await runCommunityModeration({ dbClient: client, fetchFn });

    // Clean-looking post with a dead classifier stays flagged for humans.
    expect(out).toMatchObject({ scanned: 1, hidden: 0, flagged: 1, cleared: 0 });
  });

  it('sends post text to the Flash-Lite endpoint (same fetch pattern as gemini.ts)', async () => {
    process.env.GEMINI_API_KEY = 'k-123';
    const { client } = makeFakeDb([THREE_POSTS[2]!]);
    let seenUrl = '';
    let seenBody = '';
    const fetchFn = (async (input: unknown, init?: unknown) => {
      seenUrl = String(input);
      seenBody = String((init as { body?: string })?.body ?? '');
      return geminiResponse('allow', 0.9);
    }) as typeof fetch;

    await runCommunityModeration({ dbClient: client, fetchFn });

    expect(seenUrl).toContain('generativelanguage.googleapis.com/v1beta/models/');
    expect(seenUrl).toContain(':generateContent');
    expect(seenUrl).toContain('key=k-123');
    expect(seenBody).toContain('lovely dal tadka');
  });
});

describe('runCommunityModeration without GEMINI_API_KEY', () => {
  it("marks results 'skipped: no key' and performs no verdicts", async () => {
    delete process.env.GEMINI_API_KEY;
    const { client, updates, inserts } = makeFakeDb(THREE_POSTS);
    const fetchFn = vi.fn(async () => geminiResponse('hide', 1)) as unknown as typeof fetch;

    const out = await runCommunityModeration({ dbClient: client, fetchFn });

    expect(out.status).toBe('skipped');
    expect(out.reason).toBe('skipped: no key');
    expect(out).toMatchObject({ scanned: 0, hidden: 0, flagged: 0, cleared: 0 });
    expect(fetchFn).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });
});
