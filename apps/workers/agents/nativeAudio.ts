// Worker-side native audio publishing for Cooking Partner sessions.
//
// TRANSPORT DECISION (why @livekit/rtc-node, not livekit-server-sdk):
//   - `livekit-server-sdk` (already in workers deps) only offers RoomService
//     (rooms, tokens, SendData, mute). It has NO audio-track publish API —
//     publishing requires a participant peer connection.
//   - `livekit-client` (used by frameBridge.ts for the data channel) needs a
//     browser WebRTC stack (RTCPeerConnection / MediaStreamTrack). It cannot
//     synthesize + publish raw PCM from plain Node 22 without a wrtc/werift
//     polyfill, so it is NOT a suitable audio publisher here.
//   - `@livekit/rtc-node` IS the suitable publisher: it ships a Rust FFI
//     WebRTC stack (@livekit/rtc-ffi-bindings) and exposes AudioSource /
//     AudioFrame / LocalAudioTrack / Room.localParticipant.publishTrack —
//     exactly the "AudioSource track into session.livekitRoom" path. The
//     full `@livekit/agents` framework re-uses this same primitive
//     (VoicePipelineAgent / RoomIO publish via rtc-node AudioSource); we
//     depend on rtc-node directly to keep the worker light (no pipeline, no
//     STT/TTS — Gemini Live already produces the voice).
//   - Package-name note: the task brief mentions "@livekit/agents-node with
//     AudioSource". That package does not exist on npm (404); AudioSource
//     lives in `@livekit/rtc-node` (re-exported through `@livekit/agents`).
//     We added `@livekit/rtc-node@^0.13.34` via
//     `pnpm --filter @choply/workers add @livekit/rtc-node`.
//
// AUDIO FORMAT (declare correctly, don't guess):
//   - Gemini Live native-audio output is base64 PCM16 mono at typically
//     24000 Hz (see geminiLive.ts parseLiveMessage {type:'audio'}; the Live
//     API documents 24 kHz model output, 16 kHz input). We declare
//     GEMINI_NATIVE_AUDIO_RATE = 24000 to the rtc-node AudioSource, so no
//     resampling is needed on the hot path — the 24 kHz choice matches the
//     LiveKit Agents default RoomOutput (24000 Hz mono) as well.
//   - `upsampleMono2xLinear` (24 kHz → 48 kHz) is provided for the case where
//     a downstream consumer ever requires 48 kHz; it is unit-tested but NOT
//     used by the publisher hot path.
//   - Framing: LiveKit wants ~10 ms frames. At 24 kHz mono that is 240
//     samples (480 bytes). Gemini chunks arrive variably sized, so
//     PcmFrameBuffer accumulates and emits fixed 10 ms frames for smooth
//     playout.
//
// RUNTIME-UNPROVEN (needs LIVEKIT creds + GEMINI key — explicitly NOT
// verified here):
//   - Room.connect + publishTrack + audible playout in a real LiveKit room.
//   - End-to-end Gemini → captureFrame latency/jitter under a live cook.
//   - What IS covered by unit tests (no network): base64→PCM16 decode,
//     fixed-frame chunking, 2x upsampling, buffer remainder/cap behavior,
//     and publisher construction/buffer-before-connect/dispose without a
//     room. See agents/__tests__/nativeAudio.test.ts.
//
// Failure semantics: audio publishing must NEVER break the text/tool loop.
// Supervisor calls deps.onAudio inside try/catch; the publisher drops (with
// counters) rather than throwing when disconnected, and connect failures in
// agentWorker only warn — the session degrades to subtitles + mobile OS TTS
// (the guaranteed talkback for all locales).

// ---------------------------------------------------------------------------
// Pure PCM helpers (no native imports — safe in unit tests).
// ---------------------------------------------------------------------------

/** Gemini Live native-audio output rate (PCM16 mono). */
export const GEMINI_NATIVE_AUDIO_RATE = 24_000;
/** Gemini Live native-audio channels (mono). */
export const GEMINI_NATIVE_CHANNELS = 1;
/** Publish frame length — 10 ms is the LiveKit convention. */
export const PUBLISH_FRAME_MS = 10;

/** Samples per channel for a frame of `ms` milliseconds at `rate` Hz. */
export function frameSamplesFor(rateHz: number, ms: number): number {
  return Math.round((rateHz * ms) / 1000);
}

/**
 * Decode a base64 PCM16-LE mono blob (Gemini `{type:'audio'}` payload) into
 * native-endian Int16 samples. Throws on clearly-invalid input; truncates a
 * single trailing odd byte (defensive — PCM16 must be even-length).
 */
export function decodeBase64Pcm16(dataB64: string): Int16Array {
  if (!dataB64) return new Int16Array(0);
  let buf: Buffer;
  try {
    buf = Buffer.from(dataB64, 'base64');
  } catch {
    throw new Error('nativeAudio: invalid base64 audio payload');
  }
  if (buf.length === 0) throw new Error('nativeAudio: invalid base64 audio payload');
  // Defensive: PCM16 is 2 bytes/sample — drop a stray trailing byte rather
  // than misaligning the whole frame.
  const even = buf.length - (buf.length % 2);
  const out = new Int16Array(even / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = buf.readInt16LE(i * 2);
  }
  return out;
}

/**
 * Split samples into fixed-size frames. Returns only full frames plus the
 * leftover remainder (caller buffers the remainder for the next chunk —
 * see PcmFrameBuffer). Never pads.
 */
export function splitInt16Frames(
  samples: Int16Array,
  frameSamples: number,
): { frames: Int16Array[]; remainder: Int16Array } {
  if (!Number.isInteger(frameSamples) || frameSamples <= 0) {
    throw new Error('nativeAudio: frameSamples must be a positive integer');
  }
  const frames: Int16Array[] = [];
  let offset = 0;
  while (offset + frameSamples <= samples.length) {
    frames.push(samples.slice(offset, offset + frameSamples));
    offset += frameSamples;
  }
  return { frames, remainder: samples.slice(offset) };
}

/**
 * 2x linear-interpolation upsampler, mono (24 kHz → 48 kHz). Even outputs
 * equal the input; odd outputs are the rounded midpoint of neighbors; the
 * final odd output duplicates the last input sample. Pure fallback helper —
 * the publisher hot path declares 24 kHz natively and does not resample.
 */
export function upsampleMono2xLinear(input: Int16Array): Int16Array {
  const out = new Int16Array(input.length * 2);
  for (let i = 0; i < input.length; i++) {
    const cur = input[i] as number;
    out[i * 2] = cur;
    const nxt = (i + 1 < input.length ? (input[i + 1] as number) : cur) as number;
    out[i * 2 + 1] = Math.round((cur + nxt) / 2);
  }
  return out;
}

/**
 * Accumulates variable-size PCM16 chunks and emits fixed-size frames.
 * Single-threaded (Node event loop) — no locking needed.
 */
export class PcmFrameBuffer {
  private chunks: Int16Array[] = [];
  private buffered = 0;

  /** Append samples (copies the reference; callers must not mutate after). */
  push(samples: Int16Array): void {
    if (samples.length === 0) return;
    this.chunks.push(samples);
    this.buffered += samples.length;
  }

  /** Buffered sample count. */
  get pendingSamples(): number {
    return this.buffered;
  }

  /**
   * Drain and return all currently-complete `frameSamples` frames,
   * preserving order. Remainder stays buffered for the next push.
   */
  popFrames(frameSamples: number): Int16Array[] {
    if (this.buffered < frameSamples) return [];
    const flat = this.flatten();
    const { frames, remainder } = splitInt16Frames(flat, frameSamples);
    this.chunks = remainder.length > 0 ? [remainder] : [];
    this.buffered = remainder.length;
    return frames;
  }

  /**
   * Return the leftover remainder padded with silence to one full frame,
   * or null when empty/aligned. Useful to flush a turn tail without losing
   * the final <10 ms (max one frame of silence appended).
   */
  flushPadded(frameSamples: number): Int16Array | null {
    if (this.buffered === 0) return null;
    const flat = this.flatten();
    if (flat.length >= frameSamples) {
      // Should have been popped already; keep semantics total.
      const { frames, remainder } = splitInt16Frames(flat, frameSamples);
      this.chunks = remainder.length > 0 ? [remainder] : [];
      this.buffered = remainder.length;
      void frames;
      return this.flushPadded(frameSamples);
    }
    const padded = new Int16Array(frameSamples);
    padded.set(flat);
    this.chunks = [];
    this.buffered = 0;
    return padded;
  }

  /** Drop oldest samples so at most `maxSamples` remain. Returns dropped count. */
  trimToMax(maxSamples: number): number {
    if (this.buffered <= maxSamples) return 0;
    const drop = this.buffered - maxSamples;
    const flat = this.flatten();
    const kept = flat.slice(drop);
    this.chunks = [kept];
    this.buffered = kept.length;
    return drop;
  }

  clear(): void {
    this.chunks = [];
    this.buffered = 0;
  }

  private flatten(): Int16Array {
    if (this.chunks.length === 1) return this.chunks[0] as Int16Array;
    const out = new Int16Array(this.buffered);
    let off = 0;
    for (const c of this.chunks) {
      out.set(c, off);
      off += c.length;
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Publisher (thin wrapper over @livekit/rtc-node — runtime-unproven).
// ---------------------------------------------------------------------------

export interface NativeAudioPublisherOptions {
  livekitUrl: string;
  token: string;
  /** Defaults to GEMINI_NATIVE_AUDIO_RATE (24000) — declared, not resampled. */
  sampleRate?: number;
  channels?: number;
  /** Defaults to PUBLISH_FRAME_MS (10). */
  frameMs?: number;
  trackName?: string;
  /** Cap for pre-connect buffering; oldest dropped beyond it. Default 10 s. */
  maxBufferedSec?: number;
}

// Type-only imports — erased at runtime so unit tests never load the native FFI.
import type { AudioSource, LocalAudioTrack, Room } from '@livekit/rtc-node';

/**
 * Publishes Gemini 24 kHz PCM16 into a LiveKit room as a real audio track.
 *
 * RUNTIME-UNPROVEN: needs LIVEKIT_URL + API_KEY/SECRET (agent token) and a
 * live room with a subscribed client to confirm audible playout. Connect and
 * playout have NOT been exercised in CI (no creds here).
 *
 * Lifecycle (owned by agentWorker): construct on supervise → connect() →
 * enqueueBase64Pcm24k per supervisor onAudio → dispose() on session end.
 * Safe to construct/enqueue/dispose without ever connecting (buffers up to
 * the cap, then drops with counters — never throws on the audio path).
 */
export class NativeAudioPublisher {
  private readonly livekitUrl: string;
  private readonly token: string;
  private readonly sampleRate: number;
  private readonly channels: number;
  private readonly frameSamples: number;
  private readonly trackName: string;
  private readonly maxBufferedSamples: number;

  private readonly buffer = new PcmFrameBuffer();
  private room: Room | null = null;
  private source: AudioSource | null = null;
  private track: LocalAudioTrack | null = null;
  private connected = false;
  private closed = false;

  /** Samples dropped while disconnected over the cap (observability). */
  droppedSamples = 0;
  /** Frames successfully handed to captureFrame (observability). */
  publishedFrames = 0;

  constructor(opts: NativeAudioPublisherOptions) {
    if (!opts.livekitUrl) throw new Error('nativeAudio: livekitUrl required');
    if (!opts.token) throw new Error('nativeAudio: token required');
    this.livekitUrl = opts.livekitUrl;
    this.token = opts.token;
    this.sampleRate = opts.sampleRate ?? GEMINI_NATIVE_AUDIO_RATE;
    this.channels = opts.channels ?? GEMINI_NATIVE_CHANNELS;
    const frameMs = opts.frameMs ?? PUBLISH_FRAME_MS;
    this.frameSamples = frameSamplesFor(this.sampleRate, frameMs);
    this.trackName = opts.trackName ?? 'choply-partner-voice';
    this.maxBufferedSamples = Math.round(this.sampleRate * (opts.maxBufferedSec ?? 10));
  }

  get isConnected(): boolean {
    return this.connected && !this.closed;
  }

  get pendingSamples(): number {
    return this.buffer.pendingSamples;
  }

  /**
   * Connect + publish the audio track. Lazy-loads @livekit/rtc-node so the
   * import cost (native FFI) is only paid when LiveKit creds exist.
   * RUNTIME-UNPROVEN — requires real LIVEKIT_URL + token.
   */
  async connect(): Promise<void> {
    if (this.closed) throw new Error('nativeAudio: publisher is disposed');
    if (this.connected) return;
    // Lazy: keeps unit tests + data-only runs free of the native binding.
    const rtc = await import('@livekit/rtc-node');
    const room = new rtc.Room();
    await room.connect(this.livekitUrl, this.token);
    const source = new rtc.AudioSource(this.sampleRate, this.channels);
    const track = rtc.LocalAudioTrack.createAudioTrack(this.trackName, source);
    await room.localParticipant?.publishTrack(
      track,
      new rtc.TrackPublishOptions({ source: rtc.TrackSource.SOURCE_MICROPHONE }),
    );
    this.room = room as unknown as Room;
    this.source = source as unknown as AudioSource;
    this.track = track as unknown as LocalAudioTrack;
    this.connected = true;
    // Flush anything buffered while connecting (bounded by the cap).
    await this.drain();
  }

  /**
   * Enqueue one Gemini base64 PCM16 chunk (24 kHz mono). Decodes, frames to
   * 10 ms, and captureFrames when connected; otherwise buffers (capped).
   * Never throws for invalid/empty payloads once constructed — drops and
   * counts instead, so the supervisor text/tool loop is unaffected. The
   * only throw is after dispose() (programmer error).
   */
  async enqueueBase64Pcm24k(dataB64: string): Promise<void> {
    if (this.closed) throw new Error('nativeAudio: publisher is disposed');
    let samples: Int16Array;
    try {
      samples = decodeBase64Pcm16(dataB64);
    } catch {
      return; // malformed audio must never break the session
    }
    if (samples.length === 0) return;
    this.buffer.push(samples);
    if (!this.connected || !this.source) {
      const dropped = this.buffer.trimToMax(this.maxBufferedSamples);
      this.droppedSamples += dropped;
      return;
    }
    await this.drain();
  }

  /** Discard buffered audio without publishing (e.g. on barge-in). */
  clearPending(): void {
    this.buffer.clear();
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.buffer.clear();
    // Close in reverse order of creation; each step best-effort so one
    // failure cannot leak the rest.
    try {
      await this.track?.close();
    } catch {
      /* already gone */
    }
    try {
      await this.source?.close();
    } catch {
      /* already gone */
    }
    try {
      await this.room?.disconnect();
    } catch {
      /* already gone */
    }
    this.track = null;
    this.source = null;
    this.room = null;
    this.connected = false;
  }

  private async drain(): Promise<void> {
    if (!this.source || !this.connected) return;
    // Dynamic import type for the frame constructor without a static import.
    const { AudioFrame } = (await import('@livekit/rtc-node')) as typeof import('@livekit/rtc-node');
    const frames = this.buffer.popFrames(this.frameSamples);
    for (const f of frames) {
      if (this.closed) break;
      try {
        await (this.source as unknown as { captureFrame(fr: unknown): Promise<void> }).captureFrame(
          new AudioFrame(f, this.sampleRate, this.channels, f.length),
        );
        this.publishedFrames += 1;
      } catch {
        // A failed capture must not kill the session; re-buffer? No — drop
        // this frame and continue with the next (avoids a poison head).
        continue;
      }
    }
  }
}
