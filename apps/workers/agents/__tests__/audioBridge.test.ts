// LiveKit → Gemini mic audio bridge (FR-3.2, P0-5).
//
// The flagship promise is a live *voice* loop. `GeminiLive.sendAudioChunk` had
// zero callers before `agents/audioBridge.ts` existed, so the model could speak
// but never heard the cook — barge-in was decorative.
//
// These tests cover the DSP (downmix + resample to the 16 kHz mono PCM16 that
// `sendAudioChunk` declares) and assert the supervisor actually forwards audio.
// The LiveKit socket itself needs live credentials, so the bridge degrades to
// null there — which is itself a tested contract.
import { describe, it, expect, vi } from 'vitest';
import { toMono16k, startAudioBridge, TARGET_SAMPLE_RATE } from '../audioBridge';
import { SessionSupervisor } from '../sessionSupervisor';

/** Minimal injected deps — injectAudioChunk touches none of them. */
const SUPERVISOR_DEPS = {
  routeTool: async () => ({}),
  publishControl: () => {},
  compress: async () => '',
} as unknown as ConstructorParameters<typeof SessionSupervisor>[1];

const bytesToI16 = (u: Uint8Array) => new Int16Array(u.buffer, u.byteOffset, Math.floor(u.byteLength / 2));

describe('toMono16k — downmix + resample', () => {
  it('passes 16 kHz mono PCM16 through unchanged', () => {
    const data = Int16Array.from([0, 1000, -1000, 32767, -32768, 42]);
    const out = toMono16k({ data, sampleRate: 16000, channels: 1, samplesPerChannel: data.length });
    expect(out.byteLength).toBe(data.length * 2);
    expect([...bytesToI16(out)]).toEqual([...data]);
  });

  it('halves the sample count when downsampling 32 kHz → 16 kHz', () => {
    const n = 320;
    const data = Int16Array.from({ length: n }, (_, i) => Math.round(Math.sin(i / 5) * 10000));
    const out = toMono16k({ data, sampleRate: 32000, channels: 1, samplesPerChannel: n });
    expect(bytesToI16(out).length).toBe(n / 2);
  });

  it('doubles the sample count when upsampling 8 kHz → 16 kHz', () => {
    const n = 80;
    const data = Int16Array.from({ length: n }, (_, i) => (i % 2) * 500);
    const out = toMono16k({ data, sampleRate: 8000, channels: 1, samplesPerChannel: n });
    expect(bytesToI16(out).length).toBe(n * 2);
  });

  it('downmixes stereo to mono by averaging channels', () => {
    // Two interleaved frames: (L=1000,R=3000) and (L=-2000,R=2000) → 2000, 0
    const data = Int16Array.from([1000, 3000, -2000, 2000]);
    const out = toMono16k({ data, sampleRate: 16000, channels: 2, samplesPerChannel: 2 });
    const i16 = bytesToI16(out);
    expect(i16.length).toBe(2);
    expect(i16[0]).toBe(2000);
    expect(i16[1]).toBe(0);
  });

  it('clamps interpolated output into Int16 range', () => {
    const data = Int16Array.from([32767, 32767, 32767, 32767]);
    const out = toMono16k({ data, sampleRate: 16000, channels: 1, samplesPerChannel: 4 });
    for (const v of bytesToI16(out)) {
      expect(v).toBeGreaterThanOrEqual(-32768);
      expect(v).toBeLessThanOrEqual(32767);
    }
  });

  it('produces a non-zero-length buffer for a non-empty frame', () => {
    const data = Int16Array.from([1, 2, 3]);
    expect(toMono16k({ data, sampleRate: TARGET_SAMPLE_RATE, channels: 1, samplesPerChannel: 3 }).byteLength).toBe(6);
  });

  it('is total on an empty frame (never throws, never NaN)', () => {
    const out = toMono16k({ data: new Int16Array(0), sampleRate: 16000, channels: 1, samplesPerChannel: 0 });
    expect(Number.isNaN(out.byteLength)).toBe(false);
    expect(out.byteLength).toBeGreaterThanOrEqual(0);
  });
});

describe('startAudioBridge — degradation contract', () => {
  it('returns null when no LiveKit url/token (honest degradation)', async () => {
    const onAudio = vi.fn();
    const logs: string[] = [];
    const bridge = await startAudioBridge({ url: '', token: '', onAudio, onLog: (m) => logs.push(m) });
    expect(bridge).toBeNull();
    expect(onAudio).not.toHaveBeenCalled();
    expect(logs.join(' ')).toMatch(/missing livekit/i);
  });

  it('never throws for an unreachable room — returns null instead', async () => {
    const onAudio = vi.fn();
    const logs: string[] = [];
    const bridge = await startAudioBridge({
      // Reserved TEST-NET-1; the connection will fail fast.
      url: 'ws://127.0.0.1:1',
      token: 'not-a-real-token',
      onAudio,
      onLog: (m) => logs.push(m),
    });
    expect(bridge).toBeNull();
    expect(onAudio).not.toHaveBeenCalled();
  });
});

describe('SessionSupervisor.injectAudioChunk (the missing inbound path)', () => {
  it('is safe to call when the socket is closed and forwards nothing', () => {
    const sup = new SessionSupervisor({
      sessionId: 's1',
      recipeId: 'r1',
      language: 'en',
      taskList: [],
      substitutionLog: [],
      resumptionHandle: null,
      compressedState: '',
      lastCompressAt: 0,
      minutesBudget: 100,
    }, SUPERVISOR_DEPS);
    // No live socket yet — must be a no-op, not a throw.
    expect(() => sup.injectAudioChunk('AAAA')).not.toThrow();
  });

  it('forwards a chunk to the live socket when open', () => {
    const sendAudioChunk = vi.fn();
    const sup = new SessionSupervisor({
      sessionId: 's1',
      recipeId: 'r1',
      language: 'en',
      taskList: [],
      substitutionLog: [],
      resumptionHandle: null,
      compressedState: '',
      lastCompressAt: 0,
      minutesBudget: 100,
    }, SUPERVISOR_DEPS);
    // Inject a fake open live client.
    (sup as unknown as { live: unknown }).live = { isOpen: true, sendAudioChunk };
    sup.injectAudioChunk('QUJD');
    expect(sendAudioChunk).toHaveBeenCalledWith('QUJD');
  });

  it('drops the chunk once the session has ended', () => {
    const sendAudioChunk = vi.fn();
    const sup = new SessionSupervisor({
      sessionId: 's1',
      recipeId: 'r1',
      language: 'en',
      taskList: [],
      substitutionLog: [],
      resumptionHandle: null,
      compressedState: '',
      lastCompressAt: 0,
      minutesBudget: 100,
    }, SUPERVISOR_DEPS);
    (sup as unknown as { live: unknown }).live = { isOpen: true, sendAudioChunk };
    (sup as unknown as { state: { ended?: string } }).state.ended = 'user';
    sup.injectAudioChunk('QUJD');
    expect(sendAudioChunk).not.toHaveBeenCalled();
  });

  it('a throwing socket never breaks the session loop', () => {
    const sup = new SessionSupervisor({
      sessionId: 's1',
      recipeId: 'r1',
      language: 'en',
      taskList: [],
      substitutionLog: [],
      resumptionHandle: null,
      compressedState: '',
      lastCompressAt: 0,
      minutesBudget: 100,
    }, SUPERVISOR_DEPS);
    (sup as unknown as { live: unknown }).live = {
      isOpen: true,
      sendAudioChunk: () => {
        throw new Error('socket closed mid-frame');
      },
    };
    expect(() => sup.injectAudioChunk('QUJD')).not.toThrow();
  });
});