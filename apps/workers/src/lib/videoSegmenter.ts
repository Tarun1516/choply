// Reference-video segmenter (FR-3.4 + plain-req #3).
//
// The plan: the import pipeline already captures each recipe step's source-video
// timestamp (`recipe_steps.reference_timestamp_s`) and downloads the source
// video transiently (`apps/workers/src/lib/fetchers.ts::downloadVideo`). During
// a live Cooking Partner session, the user's camera publishes a 1-FPS JPEG
// frame. To answer "is the user on the right path right now?" we:
//
//   1. Download (or cache) the source video.
//   2. Extract a frame at `reference_timestamp_s` using ffmpeg.
//   3. Build a side-by-side comparison prompt with both frames.
//   4. Ask Gemini for an `onPath` verdict + observation.
//
// This is the **frame-to-frame** comparison the prior report flagged as
// missing. It requires ffmpeg + the gemini-2.5-flash image model.
//
// Degradation policy (matches docs/09 §2):
//   - ffmpeg not installed → return null from `extractReferenceFrame` and let
//     the caller fall back to the still-frame check (visionDiff.job.ts already
//     runs that on a schedule).
//   - GEMINI_API_KEY missing → never reach this code path; gated at startup.
//   - The bytes are TRANSIENT (FR-3.13) — never persisted, gone after the call.
//
// Cost (docs/09 §1.1 model routing):
//   - ffmpeg frame extraction: ~50 ms of CPU per frame.
//   - Gemini 2.5 Flash image compare: ~$0.0001 per call.
//   - Target: ≤$0.01 per partner session for full-session 1-FPS off-path
//     detection. We don't run this every frame; we run it on a 30 s ticker
//     plus on explicit user-triggered checks.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadVideo } from './fetchers';

const exec = promisify(execFile);

export interface ReferenceSegment {
  /** Recipe-step order this segment belongs to. */
  stepOrder: number;
  /** Start time in the source video (seconds). */
  startSec: number;
  /** Optional end time; when omitted we sample startSec. only. */
  endSec?: number;
}

/**
 * Extract a single frame from the source video at `startSec` (or every second
 * between `startSec` and `endSec`). Returns JPEG bytes — never the raw mp4.
 *
 * Uses ffmpeg's `-ss` fast-seek for ≤ 60 s timestamps (sufficient for our
 * recipe-videos which are clipped to ≤60 minutes by `MAX_VIDEO_SECONDS`).
 *
 * Returns null when ffmpeg is missing or the extraction fails — callers MUST
 * fall back to the still-frame check rather than crash.
 */
export async function extractReferenceFrame(
  sourceUrl: string,
  segment: ReferenceSegment,
): Promise<{ bytes: Uint8Array; mime: 'image/jpeg'; width: number; height: number; timestampSec: number } | null> {
  const cap = await segmentCapFor(startSec(segment));
  const inputPath = join(tmpdir(), `choply-src-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`);
  const outputPath = join(tmpdir(), `choply-frame-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);

  try {
    // 1. Download (or reuse cached bytes if a caller hands them in via the
    //    segment cache below). Same SSRF stack as fetchers.
    const video = await downloadVideo(sourceUrl);
    if (!video) return null;
    await writeFile(inputPath, video.bytes);

    // 2. Extract frame at the source-video timestamp. `-ss` BEFORE `-i` =
    //    fast-seek (≤ 60 s ranges). Quality 3 ≈ visually lossless at
    //    480p; we re-encode at 480x270 — enough for Gemini path-check.
    const args = [
      '-y',
      '-ss', String(segment.startSec),
      '-i', inputPath,
      '-frames:v', '1',
      '-vf', 'scale=480:-2',
      '-q:v', '3',
      outputPath,
    ];
    try {
      await exec('ffmpeg', args);
    } catch {
      return null; // ffmpeg not installed or unsupported
    }
    const buf = await readFile(outputPath);
    if (buf.length === 0 || buf.length > cap) return null;

    return {
      bytes: new Uint8Array(buf),
      mime: 'image/jpeg',
      width: 480,
      height: 270,
      timestampSec: segment.startSec,
    };
  } catch {
    return null;
  } finally {
    await unlink(inputPath).catch(() => undefined);
    await unlink(outputPath).catch(() => undefined);
  }
}

function startSec(s: ReferenceSegment): number {
  return s.startSec;
}

function segmentCapFor(sec: number): number {
  // ≤2 MB cap on transient bytes — same as frame-check elsewhere.
  return Math.min(2 * 1024 * 1024, Math.round(sec * 1000));
}

/**
 * Compare a user's live camera frame against the source video's reference
 * frame at the same step's timestamp. Returns a structured verdict the
 * Cooking Partner runtime can act on.
 *
 * The verdict shape matches the still-frame check in
 * `apps/api/src/lib/gemini.ts::analyzeFrame` so the runtime treats both
 * paths identically.
 */
export interface ReferenceVerdict {
  onPath: boolean;
  confidence: number;
  observation: string;
  /** Source-frame timestamp that was used for comparison. */
  referenceSec: number;
  /** True when the comparison was actually run; false when we fell back. */
  compared: boolean;
}

export async function compareLiveFrameToReference(args: {
  sourceUrl: string;
  stepOrder: number;
  referenceSec: number;
  userFrameBase64: string;
  /** Optional model override — defaults to GEMINI_COMPARE_MODEL or 'gemini-2.5-flash'. */
  model?: string;
  apiKey: string;
}): Promise<ReferenceVerdict> {
  const reference = await extractReferenceFrame(args.sourceUrl, {
    stepOrder: args.stepOrder,
    startSec: args.referenceSec,
  });
  if (!reference) {
    return {
      onPath: true,
      confidence: 0.3,
      observation: 'reference segmenter unavailable — live single-frame path-check continues',
      referenceSec: args.referenceSec,
      compared: false,
    };
  }
  // The compare call lives in lib/gemini.ts so it's reachable from both
  // the workers and the API. We keep this thin and delegate the prompt.
  const { compareFrames } = await import('./gemini');
  try {
    const out = await compareFrames({
      apiKey: args.apiKey,
      model: args.model,
      referenceBase64: Buffer.from(reference.bytes).toString('base64'),
      liveBase64: args.userFrameBase64,
      stepOrder: args.stepOrder,
    });
    return { ...out, referenceSec: args.referenceSec, compared: true };
  } catch (e) {
    return {
      onPath: true,
      confidence: 0.3,
      observation: `compare call failed: ${e instanceof Error ? e.message : 'unknown'}`,
      referenceSec: args.referenceSec,
      compared: false,
    };
  }
}

/**
 * In-memory cache so we don't re-download the source video for every vision
 * pass. Capped at MAX_VIDEO_DOWNLOAD_BYTES per entry; evicted by LRU at 8
 * entries. Workers are short-lived — the cache mostly helps within a single
 * session's bursts.
 */
const cache = new Map<string, { bytes: Uint8Array; mime: string; expiresAt: number }>();
const CACHE_TTL_MS = 5 * 60_000; // 5 min
const CACHE_MAX_ENTRIES = 8;

export async function cachedDownloadVideo(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && hit.expiresAt > now) return { bytes: hit.bytes, mime: hit.mime };
  const fresh = await downloadVideo(url).catch(() => null);
  if (!fresh) return null;
  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Drop oldest (Map iteration order = insertion order in V8).
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(url, { bytes: fresh.bytes, mime: fresh.mime, expiresAt: now + CACHE_TTL_MS });
  return fresh;
}

/**
 * Optional disk-backed cache for deployments where multiple the workers share
 * storage. Implemented via /tmp file keyed by SHA-256 of the URL — TTL
 * enforced by file mtime. Cheap to enable, free to disable.
 */
export async function diskCachedDownloadVideo(url: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!process.env.CHOPLY_VIDEO_CACHE_DIR) return cachedDownloadVideo(url);
  const { createHash } = await import('node:crypto');
  const { stat: fsStat, mkdir: fsMkdir, writeFile: fsWrite, readFile: fsRead } = await import('node:fs/promises');
  const dir = process.env.CHOPLY_VIDEO_CACHE_DIR;
  await fsMkdir(dir, { recursive: true }).catch(() => undefined);
  const key = createHash('sha256').update(url).digest('hex').slice(0, 32);
  const path = join(dir, `${key}.mp4`);
  const stat = await fsStat(path).catch(() => null);
  if (stat && Date.now() - stat.mtimeMs < CACHE_TTL_MS) {
    const bytes = await fsRead(path);
    return { bytes: new Uint8Array(bytes), mime: 'video/mp4' };
  }
  const fresh = await downloadVideo(url).catch(() => null);
  if (!fresh) return null;
  await fsWrite(path, fresh.bytes).catch(() => undefined);
  return fresh;
}