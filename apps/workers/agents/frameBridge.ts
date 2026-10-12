// A2 — LiveKit data-channel → Gemini Live video-in bridge.
//
// The mobile partner-session screen publishes 1-FPS JPEG camera frames over the
// `choply.control` LiveKit data channel (see apps/mobile/lib/livekit.ts::publishFrame).
// This module joins the same LiveKit room as a second participant, listens for
// `frame` payloads on that topic, and forwards them to the Gemini Live session
// via `realtimeInput.mediaChunks` (native video-in — docs/09 §2.2, FR-3.4).
//
// Why this exists:
//   - The supervisor lives in `apps/workers/agents/sessionSupervisor.ts` and
//     owns the Gemini socket lifecycle.
//   - The actual LiveKit room subscription has to happen as a peer in the room
//     (LiveKit doesn't expose server-side data-channel forwarding without a
//     participating client).
//   - `livekit-client` runs in Node fine (it has WebRTC bindings in headless
//     mode). We don't need a WebRTC peer connection — we just need the data
//     channel. LiveKit's room object exposes `RoomEvent.DataReceived` for that.
//
// Deployment:
//   `LIVEKIT_URL=wss://your-livekit.livekit.cloud` +
//   `LIVEKIT_API_KEY=…` + `LIVEKIT_API_SECRET=…` + `GEMINI_API_KEY=…`
//   `node --import tsx apps/workers/agents/frameBridge.ts <sessionId>` —
//   one process per active partner session. In production this is the same
//   container that runs `sessionSupervisor.ts`; we share the Gemini socket by
//   calling `supervisor.injectCameraFrame()`.

import { EventEmitter } from 'node:events';
import { Room, RoomEvent } from 'livekit-client';
import { mintAgentToken } from './agentWorker';

export interface FrameBridgeOptions {
  livekitUrl: string;
  room: string;
  apiKey: string;
  apiSecret: string;
  /** Called for every 1-FPS frame received from the mobile participant. */
  onFrame: (frame: { mime: string; b64: string }) => void;
}

export class FrameBridge extends EventEmitter {
  private room: Room | null = null;
  private opened = false;

  constructor(private opts: FrameBridgeOptions) {
    super();
  }

  async connect(): Promise<void> {
    const token = await mintAgentToken(this.opts.room);
    if (!token) throw new Error('mintAgentToken returned null (no LIVEKIT_API_KEY/SECRET)');
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;

    await new Promise<void>((resolve, reject) => {
      const failTimer = setTimeout(() => reject(new Error('livekit frame bridge connect timeout')), 15_000);
      room.once(RoomEvent.Connected, () => {
        clearTimeout(failTimer);
        this.opened = true;
        resolve();
      });
      room.once(RoomEvent.Disconnected, () => {
        clearTimeout(failTimer);
        this.emit('disconnected');
      });
      room.on(RoomEvent.DataReceived, (payload: Uint8Array, _participant: unknown, _kind: unknown, topic?: string) => {
        if (topic !== 'choply.control') return;
        try {
          const json = JSON.parse(new TextDecoder().decode(payload));
          if (json?.type === 'frame' && typeof json.b64 === 'string' && typeof json.mime === 'string') {
            this.opts.onFrame({ mime: json.mime, b64: json.b64 });
          }
        } catch {
          /* ignore non-JSON data-channel messages */
        }
      });
      room.connect(this.opts.livekitUrl, token).catch((err) => {
        clearTimeout(failTimer);
        reject(err);
      });
    });
  }

  get isOpen(): boolean {
    return this.opened && this.room?.state === 'connected';
  }

  async disconnect(): Promise<void> {
    try {
      await this.room?.disconnect();
    } catch {
      /* already gone */
    }
    this.room = null;
    this.opened = false;
  }
}