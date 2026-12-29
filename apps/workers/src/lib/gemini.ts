// Gemini client (Google AI REST) — Flash extraction + embeddings, with retry
// and cost telemetry. No SDK dependency: plain fetch + zod.
import { extractionOutputSchema, type ExtractionOutput } from '@choply/shared';
import { routeModel, routeModelChain } from '@choply/ai';
import { guardedFetch } from './ssrf';
// Config-driven (docs/09 §1). GEMINI_EXTRACT_MODEL stays honoured so an
// operator can still pin the extractor without a release.
// `||`, not `??`: an empty GEMINI_EXTRACT_MODEL= line in .env means "not set".
const MODEL_EXTRACT = process.env.GEMINI_EXTRACT_MODEL || routeModel('extraction_video');
// Google embedding model; 3072 dims matches memories.embedding vector(3072).
const MODEL_EMBED = process.env.GEMINI_EMBED_MODEL ?? 'gemini-embedding-001';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

async function geminiFetch(path: string, body: unknown): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${API_BASE}${path}?key=${key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);
      return (await res.json()) as unknown;
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw new Error('unreachable');
}

/** A recipe extraction call: the pinned model if there is one, otherwise the
 *  task's route in order, so a busy or retired model does not fail the import. */
async function extractionFetch(
  task: 'extraction_video' | 'extraction_image' | 'extraction_text',
  body: unknown,
): Promise<unknown> {
  const pinned = process.env.GEMINI_EXTRACT_MODEL;
  const models = pinned ? [pinned] : routeModelChain(task);
  let lastErr: unknown;
  for (const model of models) {
    try {
      return await geminiFetch(`/models/${model}:generateContent`, body);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('no model route resolved');
}

/** "1/2", "1 1/2" or "2" → a number; anything else is no quantity. */
function asQuantity(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = v.trim().match(/^(?:(\d+)\s+)?(\d+)\/(\d+)$/);
  if (m && Number(m[3]) > 0) return Number(m[1] ?? 0) + Number(m[2]) / Number(m[3]);
  const n = Number(v.trim());
  return v.trim() && Number.isFinite(n) ? n : null;
}

const COURSES = ['breakfast', 'lunch', 'dinner', 'snack', 'dessert', 'drink', 'other'];

/**
 * Models answer "unknown" as null, and are loose about integers and the course
 * vocabulary. The schema wants those fields absent or exact, so one null used
 * to throw away a whole, good recipe.
 */
export function tidyModelJson(input: unknown): unknown {
  const clean = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => x !== null).map(clean);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, clean(x)]));
  };
  const out = clean(input) as Record<string, unknown>;
  if (!out || typeof out !== 'object') return out;
  for (const key of ['servings', 'prepTimeMin', 'cookTimeMin']) {
    const n = Math.round(Number(out[key]));
    if (n > 0) out[key] = n;
    else delete out[key];
  }
  if (typeof out.course === 'string') {
    const course = out.course.toLowerCase();
    out.course = COURSES.includes(course) ? course : 'other';
  }
  if (Array.isArray(out.ingredients)) {
    out.ingredients = (out.ingredients as Array<Record<string, unknown>>).map((i) => ({
      ...i,
      qty: asQuantity(i.qty),
      unit: typeof i.unit === 'string' ? i.unit : null,
    }));
  }
  if (Array.isArray(out.steps)) {
    out.steps = (out.steps as Array<Record<string, unknown>>).map((step, i) => ({
      ...step,
      index: Number.isInteger(step.index) ? step.index : i + 1,
      ...(typeof step.timerSec === 'number' ? { timerSec: Math.round(step.timerSec) } : {}),
    }));
  }
  return out;
}

export interface ExtractedRecipe {
  title: string;
  description: string | null;
  servings: number | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  cuisine: string | null;
  course: string | null;
  dietTags: string[];
  language: string;
  thumbnailUrl: string | null;
  ingredients: Array<{ name: string; qty: number | null; unit: string | null; group?: string }>;
  steps: Array<{ index: number; text: string; timerSec?: number; expectedState?: string; startSec?: number; endSec?: number }>;
  confidence: number;
  // changes.md §7 — per-section 0-1 confidence; absent sections fall back to
  // the recipe-level `confidence`.
  fieldConfidence?: {
    title?: number;
    ingredients?: number;
    steps?: number;
    servings?: number;
    timing?: number;
  };
  sourceAttribution?: {
    platform?: string;
    author?: string;
    originalUrl?: string;
    thumbnailUrl?: string;
  };
}

/** Structured recipe extraction (FR-1.2) — zod-validated schema-constrained output. */
export async function extractRecipeFromPayload(input: { kind: string; raw: string }): Promise<ExtractedRecipe> {
  const out = await extractionFetch('extraction_text', {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              'Extract a recipe from the following payload. Respond with STRICT JSON: ' +
              '{title, description?, servings?, prepTimeMin?, cookTimeMin?, cuisine?, course?(breakfast|lunch|dinner|snack|dessert|drink|other), dietTags[], ' +
              'ingredients:[{name, qty(number|null), unit(string|null), prep?, group?}], ' +
              'steps:[{index, text, timerSec?, expectedState?, startSec?, endSec?}], isRecipe, confidence(0-1), ' +
              'sourceAttribution:{platform?, author?, originalUrl?, thumbnailUrl?}, ' +
              'fieldConfidence:{title?, ingredients?, steps?, servings?, timing?}(0-1 each, how sure you are per section). ' +
              'Write the description and steps in your own plain words rather than copying the creator’s text. ' +
              'Extract ONLY what is shown/said/on-screen — never invent. If the payload is not a recipe set isRecipe=false with confidence>=0.9.',
          },
          { text: `payloadKind: ${input.kind}\n${input.raw.slice(0, 60_000)}` },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  });
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no candidates');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('extraction returned malformed JSON');
  }
  const validated = extractionOutputSchema.safeParse(tidyModelJson(parsed));
  if (!validated.success) throw new Error(`extraction failed schema validation: ${validated.error.issues[0]?.message ?? 'unknown'}`);
  return mapExtraction(validated.data);
}

/**
 * Screenshot / image OCR path (FR-1.2 "For images/screenshots: vision-model
 * OCR + structuring"). Gemini vision reads the recipe screenshot (ingredients,
 * steps, title on screen) and returns the SAME zod-validated JSON as the text
 * path, so the caller's confidence buckets (≥0.85 ready / 0.5–0.85
 * needs-review / <0.5 not-a-recipe) apply unchanged.
 */
export async function extractRecipeFromImage(imageBase64: string, mimeType = 'image/jpeg'): Promise<ExtractedRecipe> {
  const b64 = imageBase64.replace(/^data:image\/\w+;base64,/, '');
  if (!b64) throw new Error('empty image payload');
  const out = await extractionFetch('extraction_image', {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              'OCR this recipe screenshot and extract the recipe. Respond with STRICT JSON: ' +
              '{title, description?, servings?, prepTimeMin?, cookTimeMin?, cuisine?, course?(breakfast|lunch|dinner|snack|dessert|drink|other), dietTags[], ' +
              'ingredients:[{name, qty(number|null), unit(string|null), prep?, group?}], ' +
              'steps:[{index, text, timerSec?, expectedState?, startSec?, endSec?}], isRecipe, confidence(0-1), ' +
              'sourceAttribution:{platform?, author?, originalUrl?, thumbnailUrl?}, ' +
              'fieldConfidence:{title?, ingredients?, steps?, servings?, timing?}(0-1 each, how sure you are per section). ' +
              'Write the description and steps in your own plain words rather than copying the creator’s text. ' +
              'Read ONLY what is visible on screen — never invent. If the image is not a recipe set isRecipe=false with confidence>=0.9.',
          },
          { inlineData: { mimeType, data: b64 } },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  });
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no candidates');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('extraction returned malformed JSON');
  }
  const validated = extractionOutputSchema.safeParse(tidyModelJson(parsed));
  if (!validated.success) throw new Error(`extraction failed schema validation: ${validated.error.issues[0]?.message ?? 'unknown'}`);
  return mapExtraction(validated.data);
}

/** True when an import row carries an image payload (screenshot import). */
export function isImagePayload(payloadKind: string, rawPayload: string): boolean {
  if (payloadKind === 'image' || payloadKind === 'screenshot' || payloadKind === 'media') return true;
  const raw = rawPayload.trim();
  if (/^data:image\//i.test(raw)) return true;
  if (/^https?:\/\//i.test(raw) && /\.(png|jpe?g|webp|heic)(\?|#|$)/i.test(raw)) return true;
  return false;
}

/** Image payloads are small and fixed-format; cap hard before handing to the model. */
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const IMAGE_CONTENT_TYPES = /^image\/(png|jpe?g|webp|heic|heif|gif|bmp)$/;

/**
 * Resolve image bytes for an import row: data-URL → decode, http(s) URL →
 * guarded fetch, raw base64 → decode. Returns bytes + mime for
 * `extractRecipeFromImage`.
 *
 * Security: the http(s) branch MUST go through `guardedFetch` (docs/10 §6.4),
 * never bare `fetch` — the payload is user-supplied via `POST /imports`, so an
 * unguarded fetch is an SSRF primitive against loopback/link-local/metadata.
 */
export async function resolveImageBytes(rawPayload: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const raw = rawPayload.trim();
  const dataUrl = raw.match(/^data:(image\/[a-z+]+);base64,(.+)$/is);
  if (dataUrl) {
    const mime = dataUrl[1]!;
    const bin = atob(dataUrl[2]!.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime };
  }
  if (/^https?:\/\//i.test(raw)) {
    const res = await guardedFetch(raw, {
      timeoutMs: 15_000,
      maxBytes: MAX_IMAGE_BYTES,
      allowedContentTypes: IMAGE_CONTENT_TYPES,
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`image fetch ${res.status}`);
    const ct = res.contentType.split(';')[0]?.trim() || 'image/jpeg';
    return { bytes: res.bytes, mime: ct };
  }
  // Raw base64 blob (mobile screenshot upload path).
  if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.replace(/\s+/g, '').length > 100) {
    const clean = raw.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { bytes, mime: 'image/jpeg' };
  }
  throw new Error('unsupported image payload: expected data-URL, image URL, or base64');
}

/** Uint8Array → base64 without Node Buffer (workers-safe). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/**
 * Confidence buckets shared by text + image extraction (docs/09 §5.3):
 * ≥0.85 ready · 0.5–0.85 needs-review (still saved) · <0.5 not-a-recipe.
 */
export function confidenceBucket(confidence: number): 'ready' | 'needs-review' | 'not-a-recipe' {
  if (!Number.isFinite(confidence) || confidence < 0.5) return 'not-a-recipe';
  if (confidence < 0.85) return 'needs-review';
  return 'ready';
}

/** Map the canonical extraction schema to the persisted shape (docs/09 §5.1). */
export function mapExtraction(x: ExtractionOutput): ExtractedRecipe {
  return {
    title: x.title,
    description: x.description ?? null,
    servings: x.servings ?? null,
    prepMinutes: x.prepTimeMin ?? null,
    cookMinutes: x.cookTimeMin ?? null,
    cuisine: x.cuisine ?? null,
    course: x.course ?? null,
    dietTags: x.dietTags,
    language: 'en',
    thumbnailUrl: x.sourceAttribution?.thumbnailUrl ?? null,
    ingredients: x.ingredients.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit, group: i.group })),
    steps: x.steps.map((s) => ({ index: s.index, text: s.text, timerSec: s.timerSec, expectedState: s.expectedState, startSec: s.startSec, endSec: s.endSec })),
    confidence: x.confidence,
    fieldConfidence: x.fieldConfidence,
    sourceAttribution: x.sourceAttribution,
  };
}

/** Embed text → float array (memory + ingredient canonicalization). */
export async function embedText(text: string): Promise<number[]> {
  const out = await geminiFetch(`/models/${MODEL_EMBED}:embedContent`, {
    content: { parts: [{ text }] },
    // 3072 dims matches the memories.embedding vector(3072) column.
    outputDimensionality: 3072,
  } as Record<string, unknown>);
  const values = (out as { embedding?: { values?: number[] } }).embedding?.values;
  if (!values) throw new Error('Gemini embed returned no values');
  return values;
}

/** Token usage reported by Gemini generateContent (FR-4.9 real metering). */
export interface TokenUsage {
  inTokens: number;
  outTokens: number;
  totalTokens: number;
}

export function readUsage(out: unknown): TokenUsage | null {
  const u = (out as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } })
    ?.usageMetadata;
  if (!u) return null;
  return {
    inTokens: Number(u.promptTokenCount ?? 0),
    outTokens: Number(u.candidatesTokenCount ?? 0),
    totalTokens: Number(u.totalTokenCount ?? 0),
  };
}

/**
 * Model-call cost from real token usage (docs/03 §2.3).
 *
 * `model` selects the rate card. It was omitted, so a Pro call
 * (gemini-2.5-pro) was priced at Flash rates and the INR cost cap
 * (`LIMITS.maxAgentCostInr`) under-counted by ~20x for the two frontier
 * agents. Defaults to Flash so existing call sites stay correct.
 */
export function usageCostUsd(u: TokenUsage, model = 'flash'): number {
  const isPro = /pro/i.test(model);
  const inRate = Number(
    isPro
      ? (process.env.GEMINI_PRO_IN_PER_1M ?? 1.25)
      : (process.env.GEMINI_FLASH_IN_PER_1M ?? 0.075),
  );
  const outRate = Number(
    isPro
      ? (process.env.GEMINI_PRO_OUT_PER_1M ?? 10)
      : (process.env.GEMINI_FLASH_OUT_PER_1M ?? 0.3),
  );
  return (u.inTokens / 1_000_000) * inRate + (u.outTokens / 1_000_000) * outRate;
}

/**
 * Constrained JSON generation for agent runs (F4). Returns parsed JSON.
 *
 * `task` selects the model route. It previously had no such parameter and
 * always called MODEL_EXTRACT, so `agent_runs.model_chain` recorded
 * `gemini-2.5-pro` (the agent route) while every call actually went to the
 * extraction model (flash) — the audit trail disagreed with reality, and the
 * cost telemetry priced Pro calls at Flash rates. Callers now name the task
 * they are routing for, and the resolved model is reported back so the caller
 * records what was really used.
 */
export async function generateJson<T>(opts: {
  prompt: string;
  systemInstruction: string;
  /** Model route task. Defaults to the agent task, not extraction. */
  task?: 'agent_cheap' | 'agent_complex';
  /** Real usage callback — when omitted, usage is discarded (legacy). */
  onUsage?: (u: TokenUsage, model: string) => void;
  /** Reports the model actually called, for model_chain / cost accounting. */
  onModel?: (model: string) => void;
}): Promise<T> {
  // Model fallback chain (FR-4 cost guardrails): try the primary then its
  // fallbacks in order. A hard GEMINI_AGENT_MODEL override still wins. Each
  // model gets geminiFetch's internal retries before we advance to the next —
  // this gives routeModelChain() a real caller so provider 5xx / deprecation
  // on the primary no longer fails the whole call.
  const override = process.env.GEMINI_AGENT_MODEL?.trim();
  const chain = opts.task
    ? [override, ...routeModelChain(opts.task)].filter((m): m is string => typeof m === 'string' && m.length > 0)
    : [MODEL_EXTRACT];
  const models = chain.filter((m, i) => chain.indexOf(m) === i);
  let lastErr: unknown;
  for (const model of models) {
    opts.onModel?.(model);
    try {
      const out = await geminiFetch(`/models/${model}:generateContent`, {
        contents: [{ role: 'user', parts: [{ text: opts.prompt.slice(0, 60_000) }] }],
        systemInstruction: { parts: [{ text: opts.systemInstruction }] },
        generationConfig: { responseMimeType: 'application/json', temperature: 0.3 },
      });
      const usage = readUsage(out);
      if (usage) opts.onUsage?.(usage, model);
      const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
        .candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) throw new Error('Gemini returned no candidates');
      return JSON.parse(text) as T;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('no model route resolved');
}

export interface FrameVerdict {
  onPath: boolean;
  confidence: number;
  observation: string;
}

// ── Gemini Files API (resumable upload) for video understanding (ADR-004) ──

const MAX_VIDEO_BYTES = 48 * 1024 * 1024; // 48MB worker-memory safety cap

/**
 * Upload a transient video blob to the Gemini Files API and extract a recipe
 * from it with native video understanding — the docs/09 §5 primary path
 * (audio + on-screen text + frames, one model call). The blob lives in memory
 * only for this call and is never persisted.
 */
export async function extractRecipeFromVideo(
  videoBytes: Uint8Array,
  mimeType = 'video/mp4',
): Promise<ExtractedRecipe> {
  if (videoBytes.byteLength === 0) throw new Error('empty video payload');
  if (videoBytes.byteLength > MAX_VIDEO_BYTES) throw new Error('video exceeds 48MB processing cap');
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');

  // 1) Start a resumable session → upload URL arrives as a response header.
  const startRes = await fetch(`${API_BASE.replace('/v1beta', '/upload/v1beta')}/files?uploadType=resumable&key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: {
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(videoBytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType,
    },
    body: JSON.stringify({ file: { display_name: `import-${Date.now()}` } }),
  });
  if (!startRes.ok) throw new Error(`Files API start ${startRes.status}`);
  const uploadUrl = startRes.headers.get('x-goog-upload-url') ?? startRes.headers.get('X-Goog-Upload-URL');
  if (!uploadUrl) throw new Error('Files API returned no upload URL');

  // 2) Stream the bytes and finalize in one command.
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(videoBytes.byteLength),
      'X-Goog-Upload-Command': 'upload, finalize',
      'X-Goog-Upload-Offset': '0',
    },
    body: new Uint8Array(videoBytes) as unknown as import('undici').BodyInit,
  });
  if (!uploadRes.ok) throw new Error(`Files API upload ${uploadRes.status}`);
  const fileMeta = (await uploadRes.json()) as { file?: { uri?: string; name?: string; state?: string } };
  const fileUri = fileMeta.file?.uri;
  if (!fileUri) throw new Error('Files API returned no file uri');

  // 3) Video-understanding generateContent against the uploaded file.
  const name = fileMeta.file?.name;
  if (name) return extractRecipeFromUploadedVideo(name, mimeType);
  return watchAndExtract(fileUri, mimeType);
}

/**
 * Extract from a video already in the Files API (`files/<id>`), which is where
 * a video FILE shared from a phone is put by the API. Waits for Google to
 * finish processing it, and removes it once read.
 */
export async function extractRecipeFromUploadedVideo(name: string, mimeType: string): Promise<ExtractedRecipe> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY not set');
  if (!/^files\/[a-z0-9-]+$/i.test(name)) throw new Error('not a Files API name');
  const fileUrl = `${API_BASE}/${name}?key=${encodeURIComponent(key)}`;

  // A fresh upload is PROCESSING for a while; asking about it before it is
  // ACTIVE is refused, so wait (up to two minutes).
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    const res = await fetch(fileUrl);
    if (!res.ok) throw new Error(`Files API status ${res.status}`);
    const { state } = (await res.json()) as { state?: string };
    if (state === 'FAILED') throw new Error('Gemini could not process this video');
    ready = state !== 'PROCESSING';
    if (!ready) await new Promise((r) => setTimeout(r, 2_000));
  }
  if (!ready) throw new Error('video processing timed out');

  const recipe = await watchAndExtract(`${API_BASE}/${name}`, mimeType);
  // Read once, then gone. (It would expire by itself after 48 hours.)
  await fetch(fileUrl, { method: 'DELETE' }).catch(() => undefined);
  return recipe;
}

async function watchAndExtract(fileUri: string, mimeType: string): Promise<ExtractedRecipe> {
  const out = await extractionFetch('extraction_video', {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              'Watch this cooking video and extract the recipe. Respond with STRICT JSON: ' +
              '{title, description?, servings?, prepTimeMin?, cookTimeMin?, cuisine?, course?(breakfast|lunch|dinner|snack|dessert|drink|other), dietTags[], ' +
              'ingredients:[{name, qty(number|null), unit(string|null), prep?, group?}], ' +
              'steps:[{index, text, timerSec?, expectedState?, startSec?, endSec?}], isRecipe, confidence(0-1), ' +
              'sourceAttribution:{platform?, author?, originalUrl?, thumbnailUrl?}, ' +
              'fieldConfidence:{title?, ingredients?, steps?, servings?, timing?}(0-1 each, how sure you are per section). ' +
              'Use ONLY what is spoken or shown on screen. startSec/endSec build the reference timeline; expectedState = visual completion cue.',
          },
          { fileData: { fileUri, mimeType } },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  } as Record<string, unknown>);
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no candidates');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('extraction returned malformed JSON');
  }
  const validated = extractionOutputSchema.safeParse(tidyModelJson(parsed));
  if (!validated.success) throw new Error(`extraction failed schema validation: ${validated.error.issues[0]?.message ?? 'unknown'}`);
  return mapExtraction(validated.data);
}

/**
 * FR-3.4 vision path-check: compare one transient cooktop frame against the
 * expected state of the current step. The image is processed for this call
 * and never persisted (FR-3.13).
 */
export async function analyzeFrame(opts: {
  frameBase64: string;
  stepLabel: string;
  expectedState: string | null;
}): Promise<FrameVerdict> {
  const out = await geminiFetch(`/models/${MODEL_EXTRACT}:generateContent`, {
    contents: [
      {
        role: 'user',
        parts: [
          { text: `Current step: ${opts.stepLabel}\nExpected state: ${opts.expectedState ?? '(unspecified — judge plausibility)'}` },
          { inlineData: { mimeType: 'image/jpeg', data: opts.frameBase64.replace(/^data:image\/\w+;base64,/, '') } },
        ],
      },
    ],
    systemInstruction: {
      parts: [{
        text:
          'You are Choply\'s vision path-checker. Compare the cooktop frame against the step\'s expected state. Respond ONLY with JSON {"onPath":boolean,"confidence":number,"observation":string}; observation ≤12 words, kind and specific. If lighting is too poor to judge return onPath=true, confidence 0.3, say lighting is poor.',
      }],
    },
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
  } as Record<string, unknown>);
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned no candidates');
  const parsed = JSON.parse(text) as Partial<FrameVerdict>;
  return {
    onPath: Boolean(parsed.onPath),
    confidence: Number.isFinite(parsed.confidence) ? Math.min(1, Math.max(0, Number(parsed.confidence))) : 0.5,
    observation: String(parsed.observation ?? '').slice(0, 200),
  };
}

/**
 * Reference-video timeline comparison (M-2 + plain-req #3): the user's live
 * cooktop frame vs the source video's frame at the same step's timestamp.
 * Used by the segmenter in `apps/workers/src/lib/videoSegmenter.ts`. Both
 * images are transient (FR-3.13) — never persisted.
 *
 * Returns the same verdict shape as `analyzeFrame` so the runtime treats
 * both paths identically.
 */
export async function compareFrames(opts: {
  apiKey: string;
  model?: string;
  /** Source-video frame at the recipe step's `reference_timestamp_s`. */
  referenceBase64: string;
  /** The user's live camera frame. */
  liveBase64: string;
  stepOrder: number;
}): Promise<FrameVerdict> {
  // Frame-vs-frame comparison is the 'vision_diff' task (docs/09 §1), not
  // extraction: it used to fall back to MODEL_EXTRACT, so a router change to
  // the diff model never reached this call.
  const model = opts.model ?? process.env.GEMINI_COMPARE_MODEL ?? routeModel('vision_diff');
  const out = await geminiFetchWithKey(
    opts.apiKey,
    `/models/${model}:generateContent`,
    {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                'You are comparing two frames for a cooking-partner vision diff.\n' +
                'Frame A: the reference video frame at this recipe step\'s timestamp.\n' +
                'Frame B: the user\'s live camera view of the cooktop right now.\n' +
                'Decide whether B is at the same stage as A (or close enough — minor plating/colour/scale differences are fine).\n' +
                'Respond ONLY with JSON {"onPath":boolean,"confidence":number,"observation":string}; observation ≤12 words, kind and specific.',
            },
            { inlineData: { mimeType: 'image/jpeg', data: stripBase64Prefix(opts.referenceBase64) } },
            { inlineData: { mimeType: 'image/jpeg', data: stripBase64Prefix(opts.liveBase64) } },
          ],
        },
      ],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    } as Record<string, unknown>,
  );
  const text = (out as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })
    .candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini compare returned no candidates');
  const parsed = JSON.parse(text) as Partial<FrameVerdict>;
  return {
    onPath: Boolean(parsed.onPath),
    confidence: Number.isFinite(parsed.confidence) ? Math.min(1, Math.max(0, Number(parsed.confidence))) : 0.5,
    observation: String(parsed.observation ?? '').slice(0, 200),
  };
}

function stripBase64Prefix(s: string): string {
  return s.replace(/^data:image\/\w+;base64,/, '');
}

/**
 * Like `geminiFetch` but lets the caller pass the API key explicitly. Used by
 * `compareFrames` so the workers can run with the `GEMINI_API_KEY` from env
 * or from a per-call override (e.g. user-provided or service-account).
 */
async function geminiFetchWithKey(apiKey: string, path: string, body: Record<string, unknown>): Promise<unknown> {
  const url = `${API_BASE}${path}?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Gemini compare failed: ${res.status} ${await res.text().catch(() => '')}`);
  return res.json();
}
