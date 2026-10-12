// Screenshot-OCR import path (FR-1.2): Gemini vision → zod-validated recipe
// JSON → confidence buckets. fetch is stubbed — no network.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  extractRecipeFromImage,
  isImagePayload,
  resolveImageBytes,
  confidenceBucket,
} from '../gemini';

// Stub ONLY for the happy-path contract test; the SSRF suite below runs the
// real guard so containment is genuinely exercised.
vi.mock('../ssrf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ssrf')>();
  return { ...actual, guardedFetch: vi.fn(actual.guardedFetch) };
});
const { guardedFetch } = await import('../ssrf');

function geminiCandidate(payload: unknown) {
  return {
    candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
  };
}

const GOOD_RECIPE = {
  title: 'Tomato Pasta',
  servings: 2,
  ingredients: [{ name: 'pasta', qty: 200, unit: 'g' }],
  steps: [{ index: 1, text: 'Boil pasta.' }],
  isRecipe: true,
  confidence: 0.92,
  dietTags: [],
};

describe('extractRecipeFromImage (stubbed fetch)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.GEMINI_API_KEY = 'test-key';
  });

  it('OCRs a screenshot into validated recipe JSON (ready bucket)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(geminiCandidate(GOOD_RECIPE)), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const out = await extractRecipeFromImage('aGVsbG8=', 'image/jpeg');
    expect(out.title).toBe('Tomato Pasta');
    expect(out.confidence).toBeCloseTo(0.92);
    expect(confidenceBucket(out.confidence)).toBe('ready');
  });

  it('passes low-confidence / not-a-recipe through the validator', async () => {
    const notRecipe = { title: '', ingredients: [], steps: [], isRecipe: false, confidence: 0.95, dietTags: [] };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(geminiCandidate(notRecipe)), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const out = await extractRecipeFromImage('aGVsbG8=');
    expect(out.confidence).toBeCloseTo(0.95);
  });

  it('rejects malformed model JSON (never silently saved)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(geminiCandidate({ title: 42 })), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    await expect(extractRecipeFromImage('aGVsbG8=')).rejects.toThrow(/schema validation/);
  });

  it('throws on provider errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('bad', { status: 500 }));
    await expect(extractRecipeFromImage('aGVsbG8=')).rejects.toThrow();
  });
});

describe('confidenceBucket', () => {
  it('≥0.85 ready / 0.5–0.85 needs-review / <0.5 not-a-recipe', () => {
    expect(confidenceBucket(0.9)).toBe('ready');
    expect(confidenceBucket(0.85)).toBe('ready');
    expect(confidenceBucket(0.7)).toBe('needs-review');
    expect(confidenceBucket(0.5)).toBe('needs-review');
    expect(confidenceBucket(0.49)).toBe('not-a-recipe');
    expect(confidenceBucket(NaN)).toBe('not-a-recipe');
  });
});

describe('isImagePayload', () => {
  it('detects image kinds + data-URLs + image URLs', () => {
    expect(isImagePayload('image', 'whatever')).toBe(true);
    expect(isImagePayload('media', 'some-upload-id')).toBe(true);
    expect(isImagePayload('text', 'data:image/jpeg;base64,abcd')).toBe(true);
    expect(isImagePayload('url', 'https://example.com/recipe.jpg')).toBe(true);
    expect(isImagePayload('url', 'https://example.com/recipe')).toBe(false);
    expect(isImagePayload('text', 'some blog text')).toBe(false);
  });
});

describe('resolveImageBytes (stubbed fetch)', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('decodes data-URLs', async () => {
    const b64 = Buffer.from([1, 2, 3]).toString('base64');
    const out = await resolveImageBytes(`data:image/png;base64,${b64}`);
    expect(out.mime).toBe('image/png');
    expect([...out.bytes]).toEqual([1, 2, 3]);
  });

  it('fetches http image URLs through the §6.4 guard stack', async () => {
    const bareFetch = vi.spyOn(globalThis, 'fetch');
    vi.mocked(guardedFetch).mockResolvedValueOnce({
      status: 200,
      contentType: 'image/jpeg',
      bytes: new Uint8Array([7, 8]),
      text: '',
      finalUrl: 'https://example.com/screenshot.jpg',
    });
    const out = await resolveImageBytes('https://example.com/screenshot.jpg');
    expect(out.mime).toBe('image/jpeg');
    expect(out.bytes.length).toBe(2);
    // The user-supplied URL must NEVER reach a bare fetch (SSRF primitive).
    expect(bareFetch).not.toHaveBeenCalled();
  });

  it('rejects non-image payloads', async () => {
    await expect(resolveImageBytes('just some text')).rejects.toThrow(/unsupported image payload/);
  });
});

// Regression guard for P0-1: the image-OCR branch previously used bare
// `fetch()` on a user-supplied URL, bypassing the whole §6.4 stack. These
// tests exercise the REAL guard so the hole cannot silently reopen.
describe('resolveImageBytes SSRF containment (real guard, no stubbing)', () => {
  beforeEach(() => vi.restoreAllMocks());

  const DENIED = [
    'http://127.0.0.1/x.jpg',
    'http://localhost/x.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/x.jpg',
    'http://192.168.1.1/x.jpg',
    'http://172.16.0.1/x.jpg',
    'http://2130706433/x.jpg', // decimal-encoded loopback
    'http://0x7f000001/x.jpg', // hex-encoded loopback
    'http://[::1]/x.jpg',
  ];

  for (const url of DENIED) {
    it(`blocks ${url}`, async () => {
      // Either the guard rejects it (ssrf: ...) or it never gets treated as an
      // image payload at all — both are refusals; neither performs a fetch.
      const bareFetch = vi.spyOn(globalThis, 'fetch');
      await expect(resolveImageBytes(url)).rejects.toThrow(/ssrf|unsupported image payload/i);
      expect(bareFetch).not.toHaveBeenCalled();
    });
  }

  it('rejects non-http(s) schemes without fetching', async () => {
    const bareFetch = vi.spyOn(globalThis, 'fetch');
    await expect(resolveImageBytes('file:///etc/passwd')).rejects.toThrow(/ssrf|unsupported image payload/i);
    expect(bareFetch).not.toHaveBeenCalled();
  });
});
