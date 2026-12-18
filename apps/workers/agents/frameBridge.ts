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
//   - The room client is `@livekit/rtc-node` (the Rust FFI binding), the same
//     SDK the audio bridge uses. It used to be the browser `livekit-client`,
//     which needs a WebRTC implementation (webrtc-adapter) that plain Node does
//     not provide: room.connect() failed with "LiveKit doesn't seem to be
//     supported on this browser" and the vision path never received a frame.
//     rtc-node ships real bindings and exposes the same `dataReceived` event
//     (payload, participant, kind, topic).
//
// Deployment:
//   `LIVEKIT_URL=wss://your-livekit.livekit.cloud` +
//   `LIVEKIT_API_KEY=…` + `LIVEKIT_API_SECRET=…` + `GEMINI_API_KEY=…`
//   `node --import tsx apps/workers/agents/frameBridge.ts <sessionId>` —
//   one process per active partner session. In production this is the same
//   container that runs `sessionSupervisor.ts`; we share the Gemini socket by
//   calling `supervisor.injectCameraFrame()`.

import { EventEmitter } from 'node:events';
import { mintAgentToken } from './agentWorker';

export interface FrameBridgeOptions {
  livekitUrl: string;
  room: string;
  apiKey: string;
  apiSecret: string;
  /** Called for every 1-FPS frame received from the mobile participant. */
  onFrame: (frame: { mime: string; b64: string }) => void;
}

type RtcRoom = import('@livekit/rtc-node').Room;

export class FrameBridge extends EventEmitter {
  private room: RtcRoom | null = null;
  private opened = false;

  constructor(private opts: FrameBridgeOptions) {
    super();
  }

  async connect(): Promise<void> {
    const token = await mintAgentToken(this.opts.room);
    if (!token) throw new Error('mintAgentToken returned null (no LIVEKIT_API_KEY/SECRET)');
    const rtc = await import('@livekit/rtc-node');
    const room = new rtc.Room();
    this.room = room;

    room.on(rtc.RoomEvent.DataReceived, (payload: Uint8Array, _participant?: unknown, _kind?: unknown, topic?: string) => {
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
    room.on(rtc.RoomEvent.Disconnected, () => {
      this.opened = false;
      this.emit('disconnected');
    });

    await room.connect(this.opts.livekitUrl, token);
    this.opened = true;
  }

  get isOpen(): boolean {
    return this.opened;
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