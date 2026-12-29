// Cooking Partner agents worker entrypoint (docs/09 §2–3).
// Wires the session supervisor to LiveKit rooms: joins the session's room as
// an agent participant, subscribes to the cook's mic track, forwards audio to
// Gemini Live, publishes model audio back into the room, and mirrors control
// events (subtitles/task updates) onto the choply.control data channel.
//
// Deployment: `node --import tsx agents/agentWorker.ts` (or a container) with
// LIVEKIT_URL/API_KEY/SECRET + GEMINI_API_KEY set. One supervisor runs per
// active partner session; sessions register via POST /partner/sessions which
// stamps livekitRoom — this worker polls for active rooms and supervises each.
//
// The heavy media path is intentionally thin here: LiveKit SDK handles
// publish/subscribe; the supervisor owns ONLY the Gemini socket lifecycle.
// When @livekit/agents-node or livekit-server-sdk is installed its RoomService
// API mutes/manages tracks; without it we degrade to data-channel-only
// guidance (REST loop keeps working — nothing is a dead end).
import { SessionSupervisor, type SupervisorState } from './sessionSupervisor';
import { makeToolRouter } from './toolRouter';
import { db } from './_db';
import { partnerSessions, sessionTasks, recipes, recipeIngredients } from '@choply/db';
import { FrameBridge } from './frameBridge';
import { NativeAudioPublisher } from './nativeAudio';
import { startAudioBridge, type AudioBridge } from './audioBridge';
import { createWhistleDetector } from '@choply/shared';
import { maybeEnqueueVisionDiff, resetVisionTicker } from './visionTicker';
import { startNudgeWatcher, resetNudgeWatcher } from './nudgeWatcher';
import { routeModel } from '@choply/ai';
import { initWorkerSentry, captureWorkerError } from '../src/lib/sentry';
import { eq, inArray } from 'drizzle-orm';

interface ActiveSupervision {
  supervisor: SessionSupervisor;
  startedAt: number;
  bridge?: FrameBridge | null;
  /** FR-3.2 worker-owned mic→Gemini audio bridge (null when LiveKit absent). */
  audioBridge?: AudioBridge | null;
  /** Worker-owned native-audio publisher (null when LiveKit creds absent). */
  audio?: NativeAudioPublisher | null;
  /** FR-3.4 nudge poll loop — stops the AI from keeping silent about an
   *  off-path camera verdict. */
  stopNudges?: () => void;
}

const supervised = new Map<string, ActiveSupervision>();
const ROTATION_POLL_MS = 15_000;

/** Mint an agent join token for the session's room (HS256, same shape as the API). */
export async function mintAgentToken(room: string): Promise<string | null> {
  const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return null;
  const b64url = (input: Uint8Array | string) => {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  };
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = {
    iss: LIVEKIT_API_KEY,
    sub: `choply-agent-${room}`,
    jti: room,
    iat: now,
    nbf: now - 5,
    exp: now + 4 * 3600,
    video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true },
    name: 'Choply Partner',
  };
  const payload = b64url(JSON.stringify(claims));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(LIVEKIT_API_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

async function superviseSession(sessionId: string): Promise<void> {
  if (supervised.has(sessionId)) return;
  const d = db();
  const [session] = await d.select().from(partnerSessions).where(eq(partnerSessions.id, sessionId));
  if (!session || session.state === 'ended') return;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn('[supervisor] GEMINI_API_KEY not set — session stays on REST degraded mode');
    return;
  }
  // Config-driven (docs/09 §1); GEMINI_LIVE_MODEL still overrides.
  const model = process.env.GEMINI_LIVE_MODEL ?? routeModel('live_voice');

  // Initial state doc: recipe + compiled tasks (docs/09 §3.1 state document).
  const tasks = await d.query.sessionTasks.findMany({
    where: eq(sessionTasks.sessionId, sessionId),
    orderBy: (t, { asc }) => [asc(t.taskOrder)],
  });
  const [recipe] = await d.select().from(recipes).where(eq(recipes.id, session.recipeId));
  const ingredients = await d.query.recipeIngredients.findMany({
    where: eq(recipeIngredients.recipeId, session.recipeId),
    orderBy: (i, { asc }) => [asc(i.lineOrder)],
  });

  const state: SupervisorState = {
    sessionId,
    recipeId: session.recipeId,
    language: session.language,
    taskList: tasks.map((t) => ({ taskOrder: t.taskOrder, kind: t.kind, label: t.label, status: t.status, timerSeconds: null })),
    substitutionLog: [],
    // FR-3.10: adopt a previously-persisted handle so a worker restart (or a
    // crash-recover) continues the same conversation rather than restarting
    // the cook from a cold briefing.
    resumptionHandle: session.resumeTokenRef ?? null,
    // Cost-breaker ladder position (docs/09 §9.3). Seeded from the
    // persisted cost_usd so a worker restart resumes the same rung
    // instead of handing a mid-session cook a fresh budget.
    costSpentUsd: Number(session.costUsd ?? 0) || 0,
    compressedState: [
      recipe ? `RECIPE: ${recipe.title ?? 'Untitled'} (${recipe.servings ?? '?'} servings)` : '',
      ...ingredients.map((i) => `- ${i.quantity ?? ''}${i.unit ?? ''} ${i.name ?? ''}`.trim()),
      `TASKS: ${tasks.map((t) => `${t.taskOrder}.${t.status[0]?.toUpperCase()} ${t.label.slice(0, 40)}`).join(' | ')}`,
    ].join('\n'),
    lastCompressAt: Date.now(),
    // Supervisory backstop budget, seeded from the API-maintained column
    // (remaining minutes; -1 = unlimited). Pre-migration NULL rows default
    // to a generous 1000 — the heartbeat stays authoritative for billing.
    minutesBudget: session.minutesBudget == null ? 1000 : session.minutesBudget < 0 ? Infinity : Math.max(0, session.minutesBudget),
  };

  const tools = makeToolRouter({ db: db(), sessionId, recipeId: session.recipeId, language: session.language });
  const roomName = session.livekitRoom ?? `partner-${sessionId}`;
  const agentToken = await mintAgentToken(roomName);

  // Talkback + realtime control delivery (docs/06 §3.2 choply.control):
  // subtitles, task ticks, timers, and vision flags ride the LiveKit data
  // channel so the phone speaks them aloud with ~0s delay (REST polling is
  // only the fallback). Lazy RoomServiceClient — null when creds are absent,
  // in which case we log and the mobile client keeps polling.
  let roomSvc: import('livekit-server-sdk').RoomServiceClient | null = null;
  if (process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET) {
    try {
      const { RoomServiceClient } = await import('livekit-server-sdk');
      roomSvc = new RoomServiceClient(process.env.LIVEKIT_URL, process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
    } catch {
      roomSvc = null;
    }
  }

  // LiveKit env hoisted so both the native-audio publisher (rtc-node) and
  // the frame bridge (livekit-client data channel) share one credential check.
  const livekitUrl = process.env.LIVEKIT_URL;
  const livekitKey = process.env.LIVEKIT_API_KEY;
  const livekitSecret = process.env.LIVEKIT_API_SECRET;
  // Worker-owned media lifecycle: assigned after supervisor.start(); onEnded
  // disposes both (best-effort) so ended sessions never leak rooms/tracks.
  let bridge: FrameBridge | null = null;
  let audioPublisher: NativeAudioPublisher | null = null;
  let audioBridge: AudioBridge | null = null;

  // Hoisted so both the supervisor and the nudge watcher publish through one
  // path (previously the body lived inline in the supervisor deps, so nothing
  // outside the supervisor could reach the data channel).
  const depsPublish = (topic: string, payload: unknown): void => {
    // choply.control data-channel mirror (docs/06 §3.2). Live delivery via
    // RoomService.SendData when creds are present; the log line keeps local
    // runs observable either way and REST polling covers degraded clients.
    const body = JSON.stringify({ type: topic, ...(payload as Record<string, unknown>) });
    console.log(`[control] ${sessionId} ${topic}`, body.slice(0, 200));
    void agentToken; // token reserved for the participant-identity path
    if (roomSvc) {
      void (async () => {
        try {
          const { DataPacket_Kind } = await import('livekit-server-sdk');
          await roomSvc!.sendData(session.livekitRoom ?? `partner-${sessionId}`, new TextEncoder().encode(body), DataPacket_Kind.RELIABLE, {
            topic: 'choply.control',
          });
        } catch (e) {
          console.warn(`[control] ${sessionId} ${topic} send failed:`, e instanceof Error ? e.message : e);
        }
      })();
    }
  };

  // Single frame-entry path for FR-3.4. Every camera frame from the mobile
  // 1-FPS publish loop funnels through here: (1) native video-in to the Gemini
  // Live session, and (2) the throttled deferred reference-video diff
  // (maybeEnqueueVisionDiff → visionDiff.job.ts). Previously the FrameBridge
  // called supervisor.injectCameraFrame directly, so the vision-diff dispatch
  // in the onIncomingFrame dep was never reached — visionDiff.job.ts had zero
  // production dispatchers.
  const handleFrame = (frame: { b64?: string; mime?: string }) => {
    if (frame?.b64 && frame.mime === 'image/jpeg') {
      supervisor.injectCameraFrame(frame.b64);
      const activeStep = state.taskList.find((t) => t.status === 'active');
      if (activeStep) {
        void maybeEnqueueVisionDiff(
          { sessionId, sourceUrl: recipe?.sourceUrl ?? null },
          activeStep.taskOrder,
          frame.b64,
        );
      }
    }
  };

  const supervisor = new SessionSupervisor(state, {
    routeTool: async (name, args) => {
      const fn = (tools as Record<string, (a?: unknown) => Promise<Record<string, unknown>>>)[name];
      if (!fn) throw new Error(`unknown tool '${name}'`);
      return fn(args);
    },
    // Also accept frames via the supervisor dep (in-band path), routed through
    // the same handleFrame so vision-diff dispatch happens regardless of source.
    onIncomingFrame: handleFrame,
    // Native-audio out (progressive enhancement): forward each Gemini PCM16
    // chunk to the session's rtc-node AudioSource track. Best-effort — a
    // rejected enqueue only warns; subtitles + mobile OS TTS stay guaranteed.
    onAudio: (ev) => {
      if (!audioPublisher) return;
      void audioPublisher.enqueueBase64Pcm24k(ev.dataB64).catch((e) => {
        console.warn(`[audio] ${sessionId} enqueue failed:`, e instanceof Error ? e.message : e);
      });
    },
    // FR-3.10: persist the Gemini resumption handle so a worker restart resumes
    // the same conversation (handle is valid 2h server-side) instead of
    // re-briefing the model from a cold state doc.
    persistResumeHandle: (handle) => {
      void d
        .update(partnerSessions)
        .set({ resumeTokenRef: handle.slice(0, 512), updatedAt: new Date() })
        .where(eq(partnerSessions.id, sessionId))
        .catch((e) => console.warn(`[supervisor] resume-handle persist failed:`, e instanceof Error ? e.message : e));
    },
    // Cost breakers (docs/09 §9.3): persist the cumulative spend whenever the
    // ladder moves, so the ceiling survives a worker restart and the
    // partner-session record reflects what the cook actually cost.
    persistCost: (spentUsd) => {
      void d
        .update(partnerSessions)
        .set({ costUsd: spentUsd.toFixed(6), updatedAt: new Date() })
        .where(eq(partnerSessions.id, sessionId))
        .catch((e) => console.warn(`[supervisor] cost persist failed:`, e instanceof Error ? e.message : e));
    },
    // FR-3.2 real barge-in: drop queued outbound audio the moment the server
    // reports our turn was interrupted, so the AI stops talking over the cook.
    onBargeIn: () => {
      audioPublisher?.clearPending();
    },
    publishControl: depsPublish,
    compress: async (s, recentTranscript) => {
      // Flash-Lite summarizer pass (§3.1): compact the STATE DOC plus the live
      // conversation tail into one ≤800-token document. The previous version
      // only ever saw `s.compressedState`, i.e. its own previous output, which
      // made every compression an idempotent no-op and left the context window
      // unbounded for the whole cook (FR-3.10).
      const conversation = (recentTranscript ?? []).join('\n').trim();
      const source = [
        s.compressedState,
        conversation ? `--- CONVERSATION (newest last) ---\n${conversation}` : '',
      ].filter(Boolean).join('\n');
      if (!conversation) return s.compressedState;
      try {
        // docs/09 §1: model ids are config-driven. This pass is the
        // 'summarize' task (session compression); a hardcoded id here would
        // silently ignore a deprecation or price change routed elsewhere.
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${routeModel('summarize')}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: 'Compress this cooking-session context into a ≤800-token state doc: recipe id, current task position, completed/pending task ids, active timers, substitutions applied, user prefs stated this session, open questions. Plain text, no preamble.' }] },
            contents: [{ role: 'user', parts: [{ text: source.slice(0, 8000) }] }],
            generationConfig: { temperature: 0.1 },
          }),
        });
        const out = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
        const text = out.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text?.trim()) return text.slice(0, 3200);
      } catch {
        /* keep prior state doc */
      }
      // Deterministic fallback: fold the tail in verbatim (bounded) so the
      // window still shrinks when the summariser is unreachable.
      return `${s.compressedState}\n${conversation.slice(-1200)}`.slice(0, 3200);
    },
    openFallback: async () => {
      // OpenAI Realtime fallback rung (D3 failure ladder). The WHATWG global
      // WebSocket cannot set handshake headers, so OpenAI's `Authorization`
      // requirement made the naive `new WebSocket(url)` a dead rung (401 on
      // upgrade). Use the `ws` client, which can. Guarded dynamic import: if
      // `ws` is ever absent the rung returns null and the ladder falls to the
      // next rung instead of crashing the session.
      const oaiKey = process.env.OPENAI_API_KEY;
      const model = process.env.OPENAI_REALTIME_MODEL;
      if (!oaiKey || !model) return null;
      try {
        const { default: WS } = await import('ws');
        const ws = new WS(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
          headers: { Authorization: `Bearer ${oaiKey}` },
        });
        await new Promise<void>((resolve, reject) => {
          ws.on('open', () => resolve());
          ws.on('error', (e: Error) => reject(new Error(`fallback connect failed: ${e.message}`)));
          setTimeout(() => reject(new Error('fallback timeout')), 10_000);
        });
        // Configure the session before any turns: text in, audio+text out,
        // server VAD — the real-time API ignores client events sent pre-ready.
        ws.send(JSON.stringify({
          type: 'session.update',
          session: { modalities: ['text', 'audio'], input_audio_format: 'pcm16', output_audio_format: 'pcm16' },
        }));
        return {
          sendText: (t: string) => ws.send(JSON.stringify({ type: 'conversation.item.create', item: { role: 'user', content: [{ type: 'input_text', text: t }] } })),
          close: async () => { ws.close(); },
        };
      } catch {
        return null;
      }
    },
    onEnded: async (reason) => {
      await d.update(partnerSessions).set({ state: 'ended', endReason: reason === 'limit' ? 'auto' : reason, endedAt: new Date(), updatedAt: new Date() }).where(eq(partnerSessions.id, sessionId));
      supervised.delete(sessionId);
      resetVisionTicker(sessionId);
      resetNudgeWatcher(sessionId);
      stopNudges?.();
      // Own the publisher lifecycle: dispose audio + bridges on end.
      // RUNTIME-UNPROVEN: dispose path needs a live room to confirm the
      // track unpublishes cleanly (needs LIVEKIT creds + GEMINI key).
      await audioPublisher?.dispose().catch(() => undefined);
      audioPublisher = null;
      await audioBridge?.stop().catch(() => undefined);
      audioBridge = null;
      await bridge?.disconnect().catch(() => undefined);
      bridge = null;
    },
  });

  await supervisor.start(apiKey, model);

  // FR-3.4 — speak the verdict. The vision-diff job writes an off-path verdict
  // to session_events; this loop tails those rows and pushes a spoken nudge
  // into the live session (>= 0.7 confidence, once per observation).
  const stopNudges = startNudgeWatcher({
    sessionId,
    db: d,
    injectNudge: (text) => supervisor.injectNudge(text),
    publishControl: (topic, payload) => depsPublish(topic, payload),
    log: (m) => console.warn(m),
  });

  // Native-audio publish (progressive enhancement, agents/nativeAudio.ts):
  // join the session's room via @livekit/rtc-node and publish Gemini's
  // 24 kHz PCM as a real microphone-source audio track. Skipped silently
  // when creds/token are missing (subtitles + TTS keep working); connect
  // failures only warn so a LiveKit outage never kills the voice loop.
  // RUNTIME-UNPROVEN: needs LIVEKIT_URL/KEY/SECRET + GEMINI_API_KEY and a
  // subscribed client to confirm audible native voice.
  if (livekitUrl && livekitKey && livekitSecret && agentToken) {
    const publisher = new NativeAudioPublisher({ livekitUrl, token: agentToken });
    try {
      await publisher.connect();
      audioPublisher = publisher;
    } catch (e) {
      console.warn(`[audio] native publish unavailable for ${sessionId}:`, e instanceof Error ? e.message : e);
      await publisher.dispose().catch(() => undefined);
    }
  }

  // FR-3.2 (P0-5) — the missing INBOUND half of the voice loop. Join the same
  // LiveKit room as a participant, subscribe to the cook's mic track, and
  // forward every PCM frame into the Gemini Live socket. Before this, the loop
  // was outbound-only: `sendAudioChunk` had zero callers, so the model never
  // heard the user and barge-in could not work. Skipped silently when LiveKit
  // credentials are absent (subtitles + TTS still work).
  if (livekitUrl && livekitKey && livekitSecret && agentToken) {
    const whistles = createWhistleDetector();
    let whistleCount = 0;
    audioBridge = await startAudioBridge({
      url: livekitUrl,
      token: agentToken,
      onAudio: (chunkB64) => supervisor.injectAudioChunk(chunkB64),
      onPcm: (samples) => {
        const heard = whistles.push(samples);
        if (heard > 0) depsPublish('cooker.whistle', { count: (whistleCount += heard) });
      },
      onLog: (msg, extra) => console.warn(`[audio-in] ${sessionId} ${msg}`, extra ?? ''),
    });
  }

  // A2 — join the same LiveKit room as a participant so we can subscribe to
  // the mobile client's `choply.control` data-channel frames and forward them
  // to the Gemini Live session as native video-in. Skipped silently when
  // LiveKit credentials are missing (the supervisor still works without it —
  // just no vision path-check).
  if (livekitUrl && livekitKey && livekitSecret) {
    bridge = new FrameBridge({
      livekitUrl,
      apiKey: livekitKey,
      apiSecret: livekitSecret,
      room: session.livekitRoom ?? `partner-${sessionId}`,
      onFrame: handleFrame,
    });
    try {
      await bridge.connect();
      supervised.set(sessionId, { supervisor, startedAt: Date.now(), bridge, audioBridge, audio: audioPublisher, stopNudges });
      return;
    } catch (e) {
      console.warn(`[supervisor] frame bridge failed for ${sessionId}:`, e instanceof Error ? e.message : e);
      await bridge.disconnect().catch(() => undefined);
      bridge = null;
    }
  }
  supervised.set(sessionId, { supervisor, startedAt: Date.now(), bridge, audioBridge, audio: audioPublisher, stopNudges });
}

/** Re-exported for the supervisor audit probe and tests: supervise one session. */
export const superviseSessionForAudit = superviseSession;

/** Poll for newly-active sessions and reap ended ones (light-touch registry). */
async function tick(): Promise<void> {
  try {
    const d = db();
    const active = await d.query.partnerSessions.findMany({
      where: (p, { and }) => and(inArray(p.state, ['active', 'connecting'])),
      columns: { id: true },
      limit: 50,
    });
    for (const { id } of active) await superviseSession(id);
  } catch (e) {
    console.warn('[supervisor] poll failed:', e instanceof Error ? e.message : e);
    // A failed poll is either a DB outage or a supervisor bug; report it with
    // the error message as context. No-op without SENTRY_DSN.
    void initWorkerSentry().then(() => captureWorkerError(e, { task: 'agents:poll' }));
  }
}

if (process.env.CHOPLY_SUPERVISOR_STANDALONE !== 'off') {
  void initWorkerSentry(); // so a crash outside the poll is reported too
  void tick();
  setInterval(() => void tick(), ROTATION_POLL_MS);
  console.log('[supervisor] cooking-partner agents worker running');
}
