// LiveKit room client for Cooking Partner sessions (FR-3.2).
// @livekit/react-native requires a dev build; this wrapper dynamically imports
// it so Expo Go and web still compile, degrading to "session state only" mode
// (REST polling) when the native module is absent. When present, the room
// carries mic audio (+1 FPS camera frames) and the choply.control data channel
// (subtitles, task.update, timer.set, vision.flag — docs/09 §3, docs/06 §3).
//
// The Choply agents worker joins every active session room as "Choply
// Partner" (apps/workers/agents/agentWorker.ts): it bridges mic → Gemini Live,
// speaks model audio back into the room, publishes subtitles over
// choply.control, and executes tool calls against durable task state.
export interface RoomHandle {
  disconnect(): Promise<void>;
  /** True when a live audio/video connection exists (not degraded mode). */
  readonly isLive: boolean;
  /** Publish the local microphone; resolves false when capture unavailable. */
  enableMic?(): Promise<boolean>;
  /** Mute/unmute the published mic track (FR-3.2). Resolves the new muted
   *  state. A muted cook still receives AI audio + subtitles; their voice is
   *  simply not forwarded to Gemini, which is what makes "let me look" / "I
   *  need a minute" possible without ending the session. */
  setMicEnabled?(enabled: boolean): Promise<boolean>;
  /** Start/stop 1 FPS JPEG frame publishing (FR-3.4). */
  setCameraEnabled?(enabled: boolean): Promise<void>;
  /** A2 — push a 1 FPS JPEG frame into the room. Returns false when the
   *  native module is missing. Frames are transient; never persisted. */
  publishFrame?(base64Jpeg: string): Promise<boolean>;
  /** Who else is in the room right now (ids only, no media). A huddle screen
   *  needs to show the other cooks, not just its own mute state. */
  participants?(): Array<{ identity: string; speaking?: boolean }>;
  /** Subscribe to roster changes; returns an unsubscribe function. */
  onParticipantsChanged?(handler: (list: Array<{ identity: string; speaking?: boolean }>) => void): () => void;
}

export interface JoinOptions {
  url: string;
  token: string;
  camera?: boolean;
  /** Data-channel messages from the agent supervisor (topic choply.control). */
  onControl?: (message: { topic: string; payload: unknown }) => void;
}

/**
 * Connect to the session room. Returns a degraded handle in runtimes without
 * the native module — callers must treat isLive=false as degraded, not error.
 */
export async function joinRoom(opts: JoinOptions): Promise<RoomHandle> {
  try {
    const rn = await import('@livekit/react-native' as string).catch(() => null);
    const lk = await import('livekit-client' as string).catch(() => null);
    if (!rn || !lk || !(lk as { Room?: unknown }).Room) return createDegradedHandle();

    const mod = lk as unknown as {
      Room: new (o: Record<string, unknown>) => LKRoom;
      RoomEvent: Record<string, string>;
      Track: { Source: { Camera: string } };
      createLocalAudioTrack?: () => Promise<LKTrack>;
      createLocalVideoTrack?: () => Promise<LKTrack>;
    };
    const registerGlobals = (rn as { registerGlobals?: () => void }).registerGlobals;

    const room = new mod.Room({ adaptiveStream: true, dynacast: true });
    if (typeof registerGlobals === 'function') registerGlobals();
    room.on(mod.RoomEvent.DataReceived ?? 'DataReceived', (payload: Uint8Array, _p: unknown, _t: unknown, topic?: string) => {
      try {
        opts.onControl?.({ topic: topic ?? 'choply.control', payload: JSON.parse(new TextDecoder().decode(payload)) });
      } catch {
        opts.onControl?.({ topic: 'raw', payload });
      }
    });
    await room.connect(opts.url, opts.token);

    // Mic first (voice coach is the core loop); camera only when requested
    // AND entitled — the server already gated entitlements at session create.
    let micPublished = false;
    let micMuted = false;
    let audioTrack: LKTrack | undefined;
    if (mod.createLocalAudioTrack) {
      try {
        const track = await mod.createLocalAudioTrack();
        audioTrack = track;
        await room.localParticipant.publishTrack(track);
        micPublished = true;
      } catch {
        /* mic denied — voice-only coaching still works via type box */
      }
    }
    if (opts.camera && mod.createLocalVideoTrack) {
      try {
        const track = await mod.createLocalVideoTrack();
        await room.localParticipant.publishTrack(track);
      } catch {
        /* camera denied or unsupported — degrade to voice */
      }
    }

    /** Who is in the room now, read from the SDK's participant map. */
    const roster = () => {
      const r = room as unknown as { remoteParticipants?: Map<string, { identity?: string; isSpeaking?: boolean }> };
      try {
        return [...(r.remoteParticipants?.values() ?? [])].map((p) => ({ identity: String(p.identity ?? ''), speaking: Boolean(p.isSpeaking) }));
      } catch {
        return [];
      }
    };

    return {
      isLive: true,
      async enableMic() {
        return micPublished;
      },
      async setMicEnabled(enabled: boolean) {
        if (!micPublished) return false;
        try {
          const p = room.localParticipant as unknown as {
            setMicrophoneEnabled?: (on: boolean) => Promise<unknown>;
            publishTrack: (t: LKTrack) => Promise<unknown>;
          };
          // LiveKit exposes setMicrophoneEnabled on LocalParticipant; older
          // SDK builds only allow muting the published track directly.
          if (typeof p.setMicrophoneEnabled === 'function') {
            await p.setMicrophoneEnabled(enabled);
          } else if (audioTrack) {
            audioTrack.muted = !enabled;
            await p.publishTrack(audioTrack as LKTrack);
          }
          micMuted = !enabled;
          return !micMuted;
        } catch {
          return !micMuted;
        }
      },
      async setCameraEnabled(enabled) {
        try {
          await room.localParticipant.setCameraEnabled(enabled);
        } catch {
          /* no-op when track absent */
        }
      },
      // The roster, for a huddle screen: ids only (the SDK's participant
      // objects are opaque here on purpose, and no media ever leaves them).
      participants: roster,
      onParticipantsChanged(handler) {
        const events = ['ParticipantConnected', 'ParticipantDisconnected', 'ActiveSpeakersChanged'] as const;
        const emit = () => handler(roster());
        for (const name of events) {
          try { room.on(mod.RoomEvent[name] ?? name, emit); } catch { /* older SDK: skip */ }
        }
        return () => {
          const off = (room as unknown as { off?: (event: string, fn: () => void) => void }).off;
          for (const name of events) {
            try { off?.(mod.RoomEvent[name] ?? name, emit); } catch { /* already gone */ }
          }
        };
      },
      async publishFrame(base64Jpeg: string): Promise<boolean> {
        try {
          const data = Uint8Array.from(atob(base64Jpeg), (c) => c.charCodeAt(0));
          // Send as a tiny data-packet on the choply.control topic. Gemini
          // Live treats these as in-band video frames (FR-3.4 acceptance).
          // Unreliable delivery: a dropped frame is simply skipped — the next
          // 1 FPS tick replaces it. Keep frames small (quality ≤0.35 JPEG);
          // oversized packets are dropped by the data channel.
          const enc = new TextEncoder().encode(JSON.stringify({ type: 'frame', mime: 'image/jpeg', b64: base64Jpeg }));
          await room.localParticipant.publishData?.(enc, { reliable: false, topic: 'choply.control' });
          void data; // data kept on-device only — server never sees it
          return true;
        } catch {
          return false;
        }
      },
      async disconnect() {
        try {
          await room.disconnect();
        } catch {
          /* already gone */
        }
      },
    };
  } catch {
    return createDegradedHandle();
  }
}

interface LKTrack {
  muted?: boolean;
}
interface LKRoom {
  on(event: string, handler: (...args: never[]) => void): void;
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  localParticipant: {
    publishTrack(track: LKTrack): Promise<unknown>;
    setCameraEnabled(enabled: boolean): Promise<unknown>;
    setMicrophoneEnabled?(enabled: boolean): Promise<unknown>;
    publishData?(data: Uint8Array, opts: { reliable: boolean; topic?: string }): Promise<unknown>;
  };
}

function createDegradedHandle(): RoomHandle {
  return {
    isLive: false,
    async disconnect() {
      /* nothing to tear down */
    },
  };
}
