// Native-audio PCM unit tests — pure decode/framing logic, no network.
// The rtc-node Room.connect / publishTrack / audible-playout path is
// RUNTIME-UNPROVEN (needs LIVEKIT_URL/KEY/SECRET + GEMINI_API_KEY and a live
// room); these tests pin the deterministic parts that must be right before
// any live run: base64→PCM16 decode, 10 ms framing, 24 kHz→48 kHz upsampling,
// buffer remainder/cap behavior, and publisher buffer-before-connect/dispose.
import { describe, it, expect } from 'vitest';
import {
  GEMINI_NATIVE_AUDIO_RATE,
  PUBLISH_FRAME_MS,
  frameSamplesFor,
  decodeBase64Pcm16,
  splitInt16Frames,
  upsampleMono2xLinear,
  PcmFrameBuffer,
  NativeAudioPublisher,
} from '../nativeAudio';

function pcm16ToB64(samples: Int16Array): string {
  const buf = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => buf.writeInt16LE(s, i * 2));
  return buf.toString('base64');
}

describe('native audio constants (Gemini 24 kHz mono, 10 ms frames)', () => {
  it('declares the Gemini native-audio rate and frame size', () => {
    expect(GEMINI_NATIVE_AUDIO_RATE).toBe(24_000);
    expect(PUBLISH_FRAME_MS).toBe(10);
    // 24 kHz * 10 ms = 240 samples (480 bytes) per publish frame.
    expect(frameSamplesFor(24_000, 10)).toBe(240);
    expect(frameSamplesFor(48_000, 10)).toBe(480);
  });
});

describe('decodeBase64Pcm16', () => {
  it('round-trips Int16 samples through base64', () => {
    const src = new Int16Array([0, 1, -1, 32767, -32768, 1234, -5678]);
    expect(decodeBase64Pcm16(pcm16ToB64(src))).toEqual(src);
  });

  it('decodes a known little-endian payload', () => {
    // 0x0001 = 1, 0xFFFF = -1 (LE).
    const b64 = Buffer.from([0x01, 0x00, 0xff, 0xff]).toString('base64');
    expect(decodeBase64Pcm16(b64)).toEqual(new Int16Array([1, -1]));
  });

  it('returns empty for empty input', () => {
    expect(decodeBase64Pcm16('')).toHaveLength(0);
  });

  it('throws on clearly-invalid base64', () => {
    // '!!!' decodes to zero bytes via Buffer — treated as invalid payload.
    expect(() => decodeBase64Pcm16('!!!')).toThrow();
  });

  it('truncates a stray trailing odd byte instead of misaligning', () => {
    const even = Buffer.from([0x02, 0x00, 0x03, 0x00]);
    const odd = Buffer.concat([even, Buffer.from([0xff])]);
    expect(decodeBase64Pcm16(odd.toString('base64'))).toEqual(new Int16Array([2, 3]));
  });
});

describe('splitInt16Frames', () => {
  it('emits only full frames and returns the remainder', () => {
    const samples = new Int16Array([1, 2, 3, 4, 5]);
    const { frames, remainder } = splitInt16Frames(samples, 2);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toEqual(new Int16Array([1, 2]));
    expect(frames[1]).toEqual(new Int16Array([3, 4]));
    expect(remainder).toEqual(new Int16Array([5]));
  });

  it('returns no frames when under a full frame', () => {
    const { frames, remainder } = splitInt16Frames(new Int16Array([9]), 240);
    expect(frames).toHaveLength(0);
    expect(remainder).toEqual(new Int16Array([9]));
  });

  it('rejects non-positive frame sizes', () => {
    expect(() => splitInt16Frames(new Int16Array([1]), 0)).toThrow();
  });
});

describe('upsampleMono2xLinear (24 kHz → 48 kHz)', () => {
  it('doubles length with evens equal to input', () => {
    const out = upsampleMono2xLinear(new Int16Array([0, 1000]));
    expect(out).toEqual(new Int16Array([0, 500, 1000, 1000]));
  });

  it('handles empty and single-sample inputs', () => {
    expect(upsampleMono2xLinear(new Int16Array(0))).toHaveLength(0);
    expect(upsampleMono2xLinear(new Int16Array([42]))).toEqual(new Int16Array([42, 42]));
  });

  it('midpoints negatives correctly', () => {
    expect(upsampleMono2xLinear(new Int16Array([-1000, 1000]))).toEqual(
      new Int16Array([-1000, 0, 1000, 1000]),
    );
  });
});

describe('PcmFrameBuffer', () => {
  const FRAME = 240; // 10 ms @ 24 kHz

  it('accumulates split pushes into full frames across calls', () => {
    const buf = new PcmFrameBuffer();
    buf.push(new Int16Array(100).fill(1));
    expect(buf.popFrames(FRAME)).toHaveLength(0);
    buf.push(new Int16Array(100).fill(2));
    expect(buf.popFrames(FRAME)).toHaveLength(0);
    buf.push(new Int16Array(100).fill(3)); // 300 total → 1 frame + 60 left
    const frames = buf.popFrames(FRAME);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toHaveLength(FRAME);
    expect(buf.pendingSamples).toBe(60);
  });

  it('preserves order across variable-size Gemini chunks', () => {
    const buf = new PcmFrameBuffer();
    buf.push(new Int16Array([1, 2, 3]));
    buf.push(new Int16Array([4, 5, 6, 7]));
    const { frames } = splitInt16Frames(new Int16Array([1, 2, 3, 4, 5, 6, 7]), 3);
    void frames;
    const out = buf.popFrames(3);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(new Int16Array([1, 2, 3]));
    expect(out[1]).toEqual(new Int16Array([4, 5, 6]));
    expect(buf.pendingSamples).toBe(1);
  });

  it('flushPadded pads a tail with silence to one full frame', () => {
    const buf = new PcmFrameBuffer();
    buf.push(new Int16Array([7, 8]));
    const flushed = buf.flushPadded(4);
    expect(flushed).toHaveLength(4);
    expect(flushed?.slice(0, 2)).toEqual(new Int16Array([7, 8]));
    expect(flushed?.slice(2)).toEqual(new Int16Array([0, 0]));
    expect(buf.pendingSamples).toBe(0);
    expect(buf.flushPadded(4)).toBeNull();
  });

  it('trimToMax drops oldest samples first', () => {
    const buf = new PcmFrameBuffer();
    buf.push(new Int16Array([1, 2, 3, 4, 5, 6]));
    expect(buf.trimToMax(4)).toBe(2);
    expect(buf.pendingSamples).toBe(4);
    expect(buf.popFrames(4)[0]).toEqual(new Int16Array([3, 4, 5, 6]));
  });
});

describe('NativeAudioPublisher (no network)', () => {
  it('buffers before connect and disposes safely without a room', async () => {
    const pub = new NativeAudioPublisher({ livekitUrl: 'wss://example.invalid', token: 'tok' });
    expect(pub.isConnected).toBe(false);
    const chunk = pcm16ToB64(new Int16Array(240).fill(100));
    await pub.enqueueBase64Pcm24k(chunk);
    expect(pub.pendingSamples).toBe(240);
    expect(pub.publishedFrames).toBe(0);
    await expect(pub.dispose()).resolves.toBeUndefined();
    // Post-dispose enqueue is a programmer error — must throw loudly.
    await expect(pub.enqueueBase64Pcm24k(chunk)).rejects.toThrow();
  });

  it('drops (never throws) on malformed payloads while disconnected', async () => {
    const pub = new NativeAudioPublisher({ livekitUrl: 'wss://example.invalid', token: 'tok' });
    await expect(pub.enqueueBase64Pcm24k('!!!')).resolves.toBeUndefined();
    await expect(pub.enqueueBase64Pcm24k('')).resolves.toBeUndefined();
    expect(pub.pendingSamples).toBe(0);
    await pub.dispose();
  });

  it('caps pre-connect buffering instead of growing unbounded', async () => {
    const pub = new NativeAudioPublisher({
      livekitUrl: 'wss://example.invalid',
      token: 'tok',
      sampleRate: 24_000,
      maxBufferedSec: 0.02, // 480 samples cap
    });
    const big = pcm16ToB64(new Int16Array(240).fill(5));
    await pub.enqueueBase64Pcm24k(big);
    await pub.enqueueBase64Pcm24k(big);
    await pub.enqueueBase64Pcm24k(big); // 720 total → capped to 480
    expect(pub.pendingSamples).toBeLessThanOrEqual(480);
    expect(pub.droppedSamples).toBeGreaterThan(0);
    await pub.dispose();
  });

  it('requires url + token at construction', () => {
    expect(() => new NativeAudioPublisher({ livekitUrl: '', token: 't' })).toThrow();
    expect(() => new NativeAudioPublisher({ livekitUrl: 'wss://x', token: '' })).toThrow();
  });
});

describe('supervisor onAudio contract (back-compat)', () => {
  it('forwards Gemini audio events to deps.onAudio without breaking text flow', async () => {
    const { SessionSupervisor } = await import('../sessionSupervisor');
    const seen: string[] = [];
    const published: string[] = [];
    const sup = new SessionSupervisor(
      {
        sessionId: 's1', recipeId: 'r1', language: 'en', taskList: [], substitutionLog: [],
        resumptionHandle: null, compressedState: '', lastCompressAt: Date.now(), minutesBudget: 5,
      },
      {
        routeTool: async () => ({}),
        publishControl: (topic) => published.push(topic),
        compress: async (s) => s.compressedState,
        onAudio: (ev) => seen.push(ev.dataB64),
      },
    );
    // Drive the private handler directly (no socket): audio must reach onAudio,
    // text must still reach subtitles — one never breaks the other.
    const handle = sup as unknown as {
      handleEvent(conn: unknown, ev: { type: string; dataB64?: string; delta?: string }): Promise<void>;
    };
    await handle.handleEvent(null, { type: 'audio', dataB64: 'QUJD' });
    expect(seen).toEqual(['QUJD']);
    await handle.handleEvent(null, { type: 'text', delta: 'hi' });
    expect(published).toContain('subtitle.delta');
    // A throwing onAudio must not propagate out of the event loop.
    const sup2 = new SessionSupervisor(
      {
        sessionId: 's2', recipeId: 'r1', language: 'en', taskList: [], substitutionLog: [],
        resumptionHandle: null, compressedState: '', lastCompressAt: Date.now(), minutesBudget: 5,
      },
      {
        routeTool: async () => ({}),
        publishControl: () => undefined,
        compress: async (s) => s.compressedState,
        onAudio: () => { throw new Error('boom'); },
      },
    );
    const h2 = sup2 as unknown as { handleEvent(c: unknown, e: unknown): Promise<void> };
    await expect(h2.handleEvent(null, { type: 'audio', dataB64: 'xx' })).resolves.toBeUndefined();
    sup.stop();
    sup2.stop();
  });

  it('works without onAudio (existing tests / data-only runs)', async () => {
    const { SessionSupervisor } = await import('../sessionSupervisor');
    const sup = new SessionSupervisor(
      {
        sessionId: 's3', recipeId: 'r1', language: 'en', taskList: [], substitutionLog: [],
        resumptionHandle: null, compressedState: '', lastCompressAt: Date.now(), minutesBudget: 5,
      },
      {
        routeTool: async () => ({}),
        publishControl: () => undefined,
        compress: async (s) => s.compressedState,
      },
    );
    const h = sup as unknown as { handleEvent(c: unknown, e: unknown): Promise<void> };
    await expect(h.handleEvent(null, { type: 'audio', dataB64: 'QUJD' })).resolves.toBeUndefined();
    sup.stop();
  });
});
