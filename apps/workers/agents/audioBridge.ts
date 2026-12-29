// LiveKit → Gemini mic audio bridge (FR-3.2, P0-5).
//
// The flagship promise is a live *voice* loop. Before this module existed the
// worker's header claimed it "subscribes to the cook's mic track, forwards
// audio to Gemini Live", but nothing ever subscribed: `GeminiLive.sendAudioChunk`
// had zero callers and no `RoomEvent.TrackSubscribed` was registered anywhere.
// The result was an outbound-only loop — the model spoke, but never heard, so
// barge-in was decorative and "asks the AI a question" could not work.
//
// This connects a `@livekit/rtc-node` Room as the agent participant, attaches
// an `AudioStream` to each subscribed mic track, downsamples to the 16 kHz mono
// PCM16 that `sendAudioChunk` declares, and forwards frames into the Gemini
// Live socket.
//
// Everything degrades honestly: if LiveKit credentials are absent the bridge is
// a no-op and the session falls back to data-channel guidance rather than
// pretending the microphone is live.

/** Gemini Live expects 16 kHz mono PCM16 (matches sendAudioChunk's mimeType). */
export const TARGET_SAMPLE_RATE = 16_000;

/** Bytes per second at the target rate: 16 kHz × 1 ch × 2 bytes. */
const BYTES_PER_SECOND = TARGET_SAMPLE_RATE * 2;

/** One decoded PCM16 frame as produced by `AudioStream`. */
export interface PcmFrame {
  data: Int16Array;
  sampleRate: number;
  channels: number;
  samplesPerChannel: number;
}

/**
 * Downmix + resample an AudioFrame to 16 kHz mono PCM16.
 *
 * Linear interpolation is sufficient here: the model is doing speech
 * recognition, not audio production, and it avoids pulling a resampler into
 * the hot path. Frames are short (~10–20 ms) so interpolation error is
 * inaudible.
 */
export function toMono16k(frame: PcmFrame): Uint8Array {
  const src = frame.data;
  const inRate = frame.sampleRate || TARGET_SAMPLE_RATE;
  const outSamples = Math.max(1, Math.round((frame.samplesPerChannel || src.length / (frame.channels || 1)) * (TARGET_SAMPLE_RATE / inRate)));

  // Downmix: average channels. `data` is interleaved PCM16.
  const channels = Math.max(1, frame.channels || 1);
  const srcFrames = Math.floor(src.length / channels);
  const out = new Int16Array(outSamples);

  for (let i = 0; i < outSamples; i++) {
    const ratio = inRate / TARGET_SAMPLE_RATE;
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(srcFrames - 1, i0 + 1);
    const frac = srcPos - i0;

    let s0 = 0;
    for (let ch = 0; ch < channels; ch++) s0 += src[i0 * channels + ch] ?? 0;
    s0 /= channels;

    let s1 = 0;
    for (let ch = 0; ch < channels; ch++) s1 += src[i1 * channels + ch] ?? 0;
    s1 /= channels;

    out[i] = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)));
  }

  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

export interface AudioBridgeOptions {
  /** LiveKit websocket URL. */
  url: string;
  /** Agent participant token (see mintAgentToken in agentWorker). */
  token: string;
  /** Push one base64 PCM16 chunk into the Gemini socket. */
  onAudio: (dataB64: string) => void;
  /** The same audio as samples, for on-server listening such as whistle counting. */
  onPcm?: (samples: Int16Array) => void;
  /** Diagnostics. */
  onLog?: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface AudioBridge {
  /** Chunks forwarded to Gemini (increments on every forward). */
  readonly chunksForwarded: number;
  /** Bytes of PCM forwarded. */
  readonly bytesForwarded: number;
  /** True once a remote mic track is attached. */
  readonly micAttached: boolean;
  stop(): Promise<void>;
}

/**
 * Join the session room and forward remote mic audio into Gemini.
 * Returns null when LiveKit creds are missing (documented degradation).
 */
export async function startAudioBridge(opts: AudioBridgeOptions): Promise<AudioBridge | null> {
  const log = opts.onLog ?? (() => {});
  if (!opts.url || !opts.token) {
    log('audio bridge skipped: missing livekit url/token');
    return null;
  }

  let rtc: typeof import('@livekit/rtc-node');
  try {
    rtc = await import('@livekit/rtc-node');
  } catch (e) {
    log('audio bridge unavailable: @livekit/rtc-node not loadable', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }

  const room = new rtc.Room();
  const readerCancels: Array<() => void> = [];
  let chunksForwarded = 0;
  let bytesForwarded = 0;
  let micAttached = false;
  let stopped = false;

  /** Attach one remote audio track and pump its frames. */
  const attach = (track: unknown) => {
    try {
      const stream = new rtc.AudioStream(track as never, TARGET_SAMPLE_RATE, 1);
      micAttached = true;
      log('audio bridge: mic track attached');

      void (async () => {
        const reader = (stream as unknown as ReadableStream<PcmFrame>).getReader();
        readerCancels.push(() => {
          void reader.cancel().catch(() => undefined);
        });
        for (;;) {
          if (stopped) return;
          const { value: frame, done } = await reader.read();
          if (done || stopped || !frame) return;
          const bytes = toMono16k(frame);
          if (bytes.byteLength === 0) continue;
          // Guard against a pathological stream flooding the Gemini socket.
          if (bytes.byteLength > BYTES_PER_SECOND) continue;
          chunksForwarded += 1;
          bytesForwarded += bytes.byteLength;
          opts.onAudio(Buffer.from(bytes).toString('base64'));
          opts.onPcm?.(new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2));
        }
      })().catch((e) => log('audio bridge stream ended', { error: e instanceof Error ? e.message : String(e) }));
    } catch (e) {
      log('audio bridge: attach failed', { error: e instanceof Error ? e.message : String(e) });
    }
  };

  room
    .on(rtc.RoomEvent.TrackSubscribed, (track: unknown, _pub: unknown, participant: unknown) => {
      const isAudio = track instanceof rtc.RemoteAudioTrack;
      log('audio bridge: track subscribed', {
        audio: isAudio,
        participant: (participant as { identity?: string } | undefined)?.identity ?? 'unknown',
      });
      if (isAudio) attach(track);
    })
    .on(rtc.RoomEvent.TrackUnsubscribed, () => {
      log('audio bridge: track unsubscribed');
    })
    .on(rtc.RoomEvent.Disconnected, () => log('audio bridge: room disconnected'));

  try {
    await room.connect(opts.url, opts.token);
    log('audio bridge: connected');
  } catch (e) {
    log('audio bridge: connect failed', { error: e instanceof Error ? e.message : String(e) });
    try {
      await room.disconnect();
    } catch {
      /* already down */
    }
    return null;
  }

  return {
    get chunksForwarded() {
      return chunksForwarded;
    },
    get bytesForwarded() {
      return bytesForwarded;
    },
    get micAttached() {
      return micAttached;
    },
    async stop() {
      stopped = true;
      for (const cancel of readerCancels) cancel();
      readerCancels.length = 0;
      try {
        await room.disconnect();
      } catch {
        /* already down */
      }
      log('audio bridge: stopped', { chunksForwarded, bytesForwarded });
    },
  };
}