// Gemini Live BidiGenerateContent WebSocket client (docs/09 §3, D3).
// Zero-dependency: Node 22 global WebSocket. Protocol per the Live API:
//
//   → { setup: { model, systemInstruction, tools[], generationConfig,
//               sessionResumption: { handle }, contextWindowCompression: {...} } }
//   ← { setupComplete }
//   ← { serverContent: { modelTurn: { parts:[{text}|{inlineData}] }, turnComplete, interrupted } }
//   ← { toolCall: { functionCalls: [{ name, args, id }] } }
//   ← { sessionResumptionUpdate: { newHandle, resumable } }
//   ← { goAway: { timeLeft } }          — socket dies soon; rotate now
//
// Text turns go out as { clientContent: { turns:[{role,parts}], turnComplete:true } };
// audio in as { realtimeInput: { mediaChunks:[{ mimeType:'audio/pcm;rate=16000', data }] } }.
import { EventEmitter } from 'node:events';

const LIVE_WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export interface LiveToolDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LiveSetupOptions {
  apiKey: string;
  model: string;
  systemInstruction: string;
  tools?: LiveToolDeclaration[];
  /** Prior resumption handle (docs/09 §3.1: valid 2h). */
  resumptionHandle?: string | null;
  /** Enable sliding-window compression at the API layer as well. */
  contextWindowCompression?: boolean;
  /** Prebuilt voice for model audio (FR-9.2 per-locale voices). When set,
   *  the setup frame carries speechConfig.voiceConfig so the spoken reply
   *  actually uses the locale voice instead of the model default. */
  voiceName?: string | null;
}

/** Pure setup-frame builder (unit-tested; connect() sends exactly this). */
export function buildSetupFrame(opts: LiveSetupOptions): Record<string, unknown> {
  return {
    setup: {
      model: `models/${opts.model}`,
      systemInstruction: { parts: [{ text: opts.systemInstruction }] },
      ...(opts.tools?.length ? { tools: [{ functionDeclarations: opts.tools }] } : {}),
      ...(opts.resumptionHandle ? { sessionResumption: { handle: opts.resumptionHandle } } : { sessionResumption: {} }),
      ...(opts.contextWindowCompression !== false
        ? { contextWindowCompression: { slidingWindow: {} } }
        : {}),
      ...(opts.voiceName
        ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voiceName } } } }
        : {}),
    },
  };
}

export type LiveEvent =
  | { type: 'setup_complete' }
  | { type: 'text'; delta: string }
  | { type: 'audio'; dataB64: string }
  | { type: 'turn_complete' }
  | { type: 'interrupted' }
  | { type: 'tool_call'; calls: Array<{ id?: string; name: string; args: Record<string, unknown> }> }
  | { type: 'resumption'; handle: string }
  | { type: 'go_away'; timeLeftMs: number | null }
  | { type: 'usage'; inputTokens: number; outputTokens: number; totalTokens: number };

export class GeminiLiveConnection extends EventEmitter {
  private ws: WebSocket | null = null;
  private opened = false;

  constructor(private opts: LiveSetupOptions) {
    super();
  }

  connect(): Promise<void> {
    const url = `${LIVE_WS_BASE}?key=${encodeURIComponent(this.opts.apiKey)}`;
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const failTimer = setTimeout(() => reject(new Error('gemini live connect timeout')), 15_000);

      ws.addEventListener('open', () => {
        // Setup frame — everything that shapes the session rides here.
        ws.send(JSON.stringify(buildSetupFrame(this.opts)));
      });

      ws.addEventListener('message', (evt) => {
        let msg: Record<string, any>;
        try {
          msg = JSON.parse(String(evt.data));
        } catch {
          return;
        }
        for (const ev of parseLiveMessage(msg)) this.emit('event', ev);
      });

      ws.addEventListener('error', () => {
        clearTimeout(failTimer);
        if (!this.opened) reject(new Error('gemini live websocket error'));
        else this.emit('event', { type: 'go_away', timeLeftMs: 0 });
      });

      ws.addEventListener('close', () => {
        clearTimeout(failTimer);
        this.opened = false;
        this.emit('event', { type: 'go_away', timeLeftMs: 0 });
      });

      ws.addEventListener('open', () => {
        clearTimeout(failTimer);
        this.opened = true;
        resolve();
      });
    });
  }

  get isOpen(): boolean {
    return this.opened && this.ws?.readyState === WebSocket.OPEN;
  }

  /** One user text turn (type-instead-of-speak + control-channel chat). */
  sendText(text: string): void {
    if (!this.isOpen) throw new Error('gemini live socket not open');
    this.ws!.send(JSON.stringify({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: text.slice(0, 4000) }] }],
        turnComplete: true,
      },
    }));
  }

  /** Streaming mic chunk (base64 PCM16 16 kHz mono) — FR-3.2 voice loop. */
  sendAudioChunk(dataB64: string): void {
    if (!this.isOpen) return;
    this.ws!.send(JSON.stringify({
      realtimeInput: { mediaChunks: [{ mimeType: 'audio/pcm;rate=16000', data: dataB64 }] },
    }));
  }

  /**
   * A2 — Inject a single JPEG camera frame into the live Gemini session as
   * an in-band `realtimeInput.mediaChunks` item. This is the native 1 FPS
   * video-in path (`docs/09 §2.2`): frames ride the same bidirectional socket
   * as the audio and are processed by the model's native video input. No
   * separate Gemini Flash call needed — the live model can compare against
   * the recipe's expected state directly.
   *
   * Frame rate is governed by the mobile client (1 FPS in `partner/session/[id].tsx`).
   * The frame is never persisted server-side (FR-3.13); it lives only inside
   * the WebSocket and is gone the moment the turn completes.
   */
  sendVideoFrame(jpegBase64: string): void {
    if (!this.isOpen) return;
    // Defensive cap — a typical 1 FPS frame from a phone is < 80 KB at quality 0.3.
    // Anything bigger is almost certainly a bug (full-resolution photo) — drop it.
    if (jpegBase64.length > 200_000) return;
    this.ws!.send(JSON.stringify({
      realtimeInput: { mediaChunks: [{ mimeType: 'image/jpeg', data: jpegBase64 }] },
    }));
  }

  /** Reply to a toolCall — the supervisor routes and answers these. */
  sendToolResponse(responses: Array<{ id?: string; name: string; result: Record<string, unknown> }>): void {
    if (!this.isOpen) return;
    this.ws!.send(JSON.stringify({
      toolResponse: { functionResponses: responses.map((r) => ({ id: r.id, name: r.name, response: r.result })) },
    }));
  }

  /** Graceful close — finish the in-flight turn before rotating (§3.1). */
  async closeGracefully(): Promise<void> {
    const ws = this.ws;
    if (!ws || ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      ws.addEventListener('close', () => resolve());
      try { ws.close(1000, 'rotating'); } catch { resolve(); }
      setTimeout(resolve, 3_000); // never hang the rotation ladder
    });
  }
}

/** Parse one BidiGenerateContent frame into zero+ more LiveEvents. */
export function parseLiveMessage(msg: Record<string, any>): LiveEvent[] {
  const out: LiveEvent[] = [];
  if (msg.setupComplete) out.push({ type: 'setup_complete' });

  const sc = msg.serverContent;
  if (sc) {
    for (const part of sc.modelTurn?.parts ?? []) {
      if (part.text) out.push({ type: 'text', delta: part.text });
      if (part.inlineData?.data) out.push({ type: 'audio', dataB64: part.inlineData.data });
    }
    if (sc.turnComplete) out.push({ type: 'turn_complete' });
    if (sc.interrupted) out.push({ type: 'interrupted' });
  }
  if (msg.toolCall?.functionCalls) {
    out.push({
      type: 'tool_call',
      calls: msg.toolCall.functionCalls.map((fc: Record<string, any>) => ({
        id: fc.id,
        name: fc.name,
        args: (fc.args ?? {}) as Record<string, unknown>,
      })),
    });
  }
  if (msg.sessionResumptionUpdate?.newHandle) {
    out.push({ type: 'resumption', handle: String(msg.sessionResumptionUpdate.newHandle) });
  }
  if (msg.goAway) {
    // `timeLeft` arrives either as "10s" (string) or as a bare number of
    // seconds. The previous expression only handled the string form and
    // returned null for a numeric one, so a GoAway with a real deadline was
    // indistinguishable from one without — rotation still fired, but any
    // caller reasoning about the remaining window got null.
    out.push({ type: 'go_away', timeLeftMs: parseTimeLeft(msg.goAway.timeLeft) });
  }
  // `usageMetadata` arrives on serverContent and is the only place Gemini
  // reports what a turn cost. Without surfacing it the cost breakers had no
  // signal to act on, so the docs/09 9.3 ladder could never trip.
  const um = sc?.usageMetadata ?? msg.usageMetadata;
  if (um) {
    const inputTokens = Number(um.promptTokenCount ?? um.inputTokenCount ?? 0) || 0;
    const outputTokens = Number(um.candidatesTokenCount ?? um.outputTokenCount ?? 0) || 0;
    const totalTokens = Number(um.totalTokenCount ?? inputTokens + outputTokens) || inputTokens + outputTokens;
    out.push({ type: 'usage', inputTokens, outputTokens, totalTokens });
  }
  return out;
}

/** Normalise Gemini's `timeLeft` into milliseconds (null = unknown). */
export function parseTimeLeft(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v * 1000;
  if (typeof v === 'string') {
    const m = /^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/i.exec(v.trim());
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    const unit = (m[2] ?? 's').toLowerCase();
    return unit === 'ms' ? n : unit === 'm' ? n * 60_000 : n * 1000;
  }
  return null;
}
