// Cooking Partner session (FR-3.2–3.12): live task list, timers, subtitles,
// type-instead-of-speak, substitution replan, vision path-check (1 FPS), minute
// metering heartbeat, low-minutes banner, auto-end. REST polling is the
// durable fallback; when @livekit/react-native + livekit-client are present
// (EAS dev build) the screen joins the LiveKit room, publishes mic/camera,
// and consumes uneats.control subtitles + task ticks in realtime (docs/09 §3).
// Live sessions force DARK per docs/11 §7 (kitchen/night cook default).
import { askForReviewAfterCook } from '@/lib/reviewPrompt';
import { whistleMessage } from '@uneats/shared';
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, Pressable, FlatList, Alert, ActivityIndicator, TextInput, Modal, AppState, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  fetchPartnerSession,
  fetchPartnerSessionTasks,
  fetchSessionTasks,
  endPartnerSession,
  rateSession,
  type PartnerSummaryCard,
  heartbeatPartnerSession,
  setSessionTimer,
  cancelSessionTimer,
  sendSessionMessage,
  replanSession,
  requestNextStep,
  startCookTogether,
  saveResumeToken,
  applyPantryDecrement,
  checkSessionFrame,
  listCookTogetherMessages,
  postCookTogetherMessage,
  type CookTogetherMessage,
  type PartnerSession,
  patchSessionFrameMode,
  tickPartnerPhase,
  type FrameMode,
  type PartnerPhase,
} from '@/lib/endpoints';
import UneatsTopBar from '@/components/UneatsTopBar';
import SubtitleOverlay from '@/components/SubtitleOverlay';
import SessionCostHud from '@/components/SessionCostHud';
import TimerPill from '@/components/TimerPill';
import TaskListItem from '@/components/TaskListItem';
import { Illustrations } from '@/lib/illustrations';
import ConfirmDialog from '@/components/ConfirmDialog';
import NotificationToast, { type NotificationToastTone } from '@/components/NotificationToast';
import SyncedRecipeVideo from '@/components/SyncedRecipeVideo';
import { saveActiveSession, clearActiveSession } from '@/lib/powersync';
import { useResumeSnapshot } from '@/lib/useResumeSnapshot';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { configureSessionAudioMode, watchSessionAppState, activateSessionKeepAwake, deactivateSessionKeepAwake, showSessionForegroundNotification, dismissSessionForegroundNotification } from '@/lib/backgroundAudio';
import { speakPartnerLine, stopPartnerVoice, getVoiceEnabled, setVoiceEnabled } from '@/lib/speech';
import { scheduleTimerAlarm, cancelTimerAlarm } from '@/lib/notifications';
import { t } from '@/lib/i18n';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { setLastFrameMode } from '@/lib/partnerMode';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import type { RoomHandle } from '@/lib/livekit';
import AppText from '@/components/AppText';

const POLL_MS = 5000;
const HEARTBEAT_MS = 60_000;
const MODE_OPTIONS: Array<{
  id: FrameMode;
  labelKey: 'partner.modeWatch' | 'partner.modeBalanced' | 'partner.modeSave';
}> = [
  { id: 'continuous', labelKey: 'partner.modeWatch' },
  { id: 'phase_auto', labelKey: 'partner.modeBalanced' },
  { id: 'ondemand', labelKey: 'partner.modeSave' },
];
const AUTO_FRAME_MS = 30_000; // docs/09 §3 supervisor ticker (vision-diff pass cadence)
/** Server-side floor between applied frame-mode switches (changes.md §4). */
const MODE_SWITCH_MIN_INTERVAL_MS = 5000;
/** `phase_auto` routing tick cadence (changes.md §10). */
const PHASE_TICK_MS = 10_000;
/** Waiting-phase cadence: 1 frame / 10s while a timer runs (changes.md §10). */
const WAITING_FRAME_MS = 10_000;

/** Capture a JPEG frame from the current camera handle (EAS dev build) or
 *  return null when neither the handle nor expo-camera are available. The
 *  image is small (quality 0.3) — we throw away the photo right after
 *  upload; FR-3.13 says frames never persist beyond the session. */
async function captureCurrentFrameB64(
  cameraRef: { takePictureAsync: (o: Record<string, unknown>) => Promise<{ base64?: string }> } | null,
): Promise<string | null> {
  try {
    if (cameraRef) {
      const shot = await cameraRef.takePictureAsync({ base64: true, quality: 0.3, skipProcessing: true, exif: false });
      return (shot as { base64?: string }).base64 ?? null;
    }
  } catch {
    /* try the dynamic import path next */
  }
  try {
    const mod = await import('expo-camera' as string).catch(() => null);
    if (!mod) return null;
    const camNS = mod as unknown as { CameraView?: unknown };
    if (!camNS.CameraView) return null;
    // No live preview mounted here; bail out and let the data-channel path
    // handle the feed. Real dev builds wire captureRef to the <CameraView />.
    return null;
  } catch {
    return null;
  }
}

export default function PartnerSessionScreen() {
  const { id, micOn } = useLocalSearchParams<{ id: string; micOn?: string }>();
  const theme = useTheme();
  const { user } = useSession();

  // Force dark for the live session surface; restore on exit.
  //
  // This used to call setMode('dark') / setMode('system'), which now PERSISTS
  // the choice: starting a session overwrote the user's theme, and leaving it
  // reset an explicit 'light' back to 'system'. A transient override darkens
  // the surface without touching what the user picked.
  useEffect(() => {
    theme.setTransientMode('dark');
    return () => theme.setTransientMode(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [session, setSession] = useState<PartnerSession | null>(null);
  const [tasks, setTasks] = useState<Array<{ id: string; taskOrder: number; label: string; status: string; kind?: string }>>([]);
  const [timers, setTimers] = useState<Array<{ id: string; label: string; endsAt: string | null; status: string }>>([]);
  const [minutesRemaining, setMinutesRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [endConfirmVisible, setEndConfirmVisible] = useState(false);
  // In-app decision dialogs (design_changes.md item 11): the four flows that
  // used to call Alert.alert render ConfirmDialog instead, so the session
  // stays in the interface. Each holds just what its dialog needs.
  const [pantryProposalCount, setPantryProposalCount] = useState<number | null>(null);
  const [allergenConfirm, setAllergenConfirm] = useState<string | null>(null);
  const [hostedRoom, setHostedRoom] = useState<{ id: string; joinCode: string } | null>(null);
  const [nextStepGuess, setNextStepGuess] = useState<{ guess: string; note?: string } | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: NotificationToastTone } | null>(null);
  const [subtitle, setSubtitle] = useState<string | null>(null);
  const [typedText, setTypedText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [replanVisible, setReplanVisible] = useState(false);
  const [subFrom, setSubFrom] = useState('');
  const [subTo, setSubTo] = useState('');
  const [checkingFrame, setCheckingFrame] = useState(false);
  const [timerModalVisible, setTimerModalVisible] = useState(false);
  const [timerLabel, setTimerLabel] = useState('');
  const [timerMinutes, setTimerMinutes] = useState('5');
  const [isLive, setIsLive] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  // FR-3.2 mic mute: the cook keeps hearing the AI + subtitles, but their voice
  // stops reaching Gemini. Needed for "let me look at this" moments mid-cook.
  // FR-3.1: the pre-session mic switch carries through — a cook who turned the
  // mic off in setup joins muted (one tap unmutes; FR-3.2 barge-in flow).
  const [micMuted, setMicMuted] = useState(micOn === 'false');
  // changes.md §4/§6: capture mode + burn projection shown in the HUD; the
  // server owns the values and the PATCH response reconciles them.
  const [frameMode, setFrameMode] = useState<FrameMode>('phase_auto');
  const [burnRate, setBurnRate] = useState(1);
  const [estimatedRealMinutes, setEstimatedRealMinutes] = useState<number | null>(null);
  const [modeSwitching, setModeSwitching] = useState(false);
  // Live capture-loop reads (changes.md §10): the loop is a long-lived
  // while-loop whose deps intentionally exclude mode/phase — reading them
  // through refs lets a switch take effect on the NEXT frame without
  // restarting the loop or reconnecting LiveKit.
  const frameModeRef = useRef<FrameMode>('phase_auto');
  const phaseRef = useRef<PartnerPhase | null | undefined>(undefined);
  // FR-3.11 summary card — the API composes it on end; the UI finally shows it.
  const [summaryCard, setSummaryCard] = useState<PartnerSummaryCard | null>(null);
  const [summaryDisclaimer, setSummaryDisclaimer] = useState<string | null>(null);
  // Cook-together group chat (FR-6.2): probed once per session id. Partner
  // sessions are not cook-together sessions, so the probe 404s and the chat
  // section stays hidden; a cook-together id lights it up instead.
  const [ctSupported, setCtSupported] = useState<boolean | null>(null);
  const [ctMessages, setCtMessages] = useState<CookTogetherMessage[]>([]);
  const [ctText, setCtText] = useState('');
  const [ctSending, setCtSending] = useState(false);
  const [cameraView, setCameraView] = useState<unknown>(null);
  // Transient failures surface as an inline toast; native Alert is reserved
  // for genuinely blocking errors that need a decision.
  const showError = useCallback((message: string) => {
    setToast({ message, tone: 'error' });
  }, []);
  const hideToast = useCallback(() => setToast(null), []);
  const cameraRef = useRef<{ takePictureAsync: (o: Record<string, unknown>) => Promise<{ base64?: string }> } | null>(null);
  const liveHandleRef = useRef<RoomHandle | null>(null);
  // The room listener is set up once, so it reads the steps through a ref.
  const tasksRef = useRef<typeof tasks>([]);
  tasksRef.current = tasks;
  const whistleRef = useRef({ step: -2, from: 0 });
  const endedRef = useRef(false);
  // FR-3.10 reconnect UX pill (spec §3.1: "Reconnecting…" after media loss;
  // local task list + timers keep running meanwhile).
  const [reconnecting, setReconnecting] = useState(false);
  // FR-3.10 resume affordance: "Resume from step N?" after an app kill.
  const resume = useResumeSnapshot(id, tasks.map((x) => ({ taskOrder: x.taskOrder, status: x.status })));

  // NF1 "cook with the video" (new_features.md): user-toggled sync card. The
  // full task rows (with stepRef) load when the card opens; the ACTIVE task's
  // stepRef drives the video seek inside SyncedRecipeVideo.
  const [showVideoSync, setShowVideoSync] = useState(false);
  const [syncTasks, setSyncTasks] = useState<Array<{ taskOrder: number; stepRef: number | null; status: string }>>([]);
  const activeTaskStepRef = syncTasks.find((x) => x.status === 'active')?.stepRef ?? null;
  useEffect(() => {
    if (!showVideoSync) return;
    let alive = true;
    void fetchPartnerSessionTasks(id).then((r) => {
      if (alive) setSyncTasks(r.data as Array<{ taskOrder: number; stepRef: number | null; status: string }>);
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [showVideoSync, id, tasks.length]);

  // Talkback: hydrate the persisted voice toggle once per session.
  useEffect(() => {
    let cancelled = false;
    void getVoiceEnabled().then((on) => {
      if (!cancelled) setVoiceOn(on);
    });
    return () => {
      cancelled = true;
      void stopPartnerVoice();
    };
  }, []);

  // Talkback: speak every subtitle aloud in the session language so the
  // cook hears Uneats from the phone speaker (all 16 locales via OS TTS).
  // Barge-in: a new line interrupts the previous one.
  useEffect(() => {
    if (!subtitle?.trim() || !voiceOn) return;
    void speakPartnerLine(subtitle, session?.language ?? 'en');
  }, [subtitle, voiceOn, session?.language]);

  const toggleVoice = useCallback(() => {
    const next = !voiceOn;
    setVoiceOn(next);
    void setVoiceEnabled(next);
    if (!next) void stopPartnerVoice();
    else if (subtitle?.trim()) void speakPartnerLine(subtitle, session?.language ?? 'en');
  }, [voiceOn, subtitle, session?.language]);

  // FR-3.2 — mute/unmute the published mic track on the live room.
  const toggleMic = useCallback(async () => {
    const next = !micMuted;
    const handle = liveHandleRef.current;
    haptics.light();
    // Optimistic: reflect the cook's tap immediately, reconcile after the
    // track call so a denied track snaps back.
    setMicMuted(next);
    if (handle?.setMicEnabled) {
      try {
        const applied = await handle.setMicEnabled(!next);
        setMicMuted(!applied);
      } catch {
        setMicMuted(next);
      }
    }
    track(ANALYTICS_EVENTS.partnerMicToggled, { muted: next });
    // Barge-in = the user un-mutes to talk over the assistant. docs/12 tracks
    // it separately from a plain mute toggle because it measures "Session
    // quality", not microphone state.
    if (next === false) track(ANALYTICS_EVENTS.partnerBargeIn, { session_id: id });
  }, [micMuted]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const s = await fetchPartnerSession(id);
      // The detail route speaks `status`/`minutesUsed`; the create route speaks
      // `state`/`minutesConsumed`. Normalize once so every consumer sees one shape.
      setSession({
        ...s,
        state: s.state ?? s.status ?? 'active',
        minutesConsumed: s.minutesConsumed ?? String(s.minutesUsed ?? 0),
      });
      // API detail shape carries position; normalize to taskOrder.
      setTasks((s.tasks ?? []).map((t) => ({ id: t.id, taskOrder: t.taskOrder ?? t.position ?? 0, label: t.label, status: t.status, kind: t.kind })));
      setTimers(s.timers ?? []);
      setError(null);
      setReconnecting(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('partner.failedToLoadSession'));
      // FR-3.10 reconnect UX: show the "Reconnecting…" pill while polls fail;
      // task list + timers keep running locally from last known state.
      setReconnecting(true);
    }
  }, [id]);

  useEffect(() => {
    void load();
    const poll = setInterval(() => {
      if (!endedRef.current) void load();
    }, POLL_MS);
    return () => clearInterval(poll);
  }, [load]);

  // Server owns the mode/projection; mirror it whenever a poll or PATCH lands.
  useEffect(() => {
    if (!session) return;
    const mode = session.frameMode ?? 'phase_auto';
    setFrameMode(mode);
    frameModeRef.current = mode;
    setBurnRate(session.quotaBurnRate ?? 1);
    setEstimatedRealMinutes(session.estimatedRealMinutesRemaining ?? null);
  }, [session?.frameMode, session?.quotaBurnRate, session?.estimatedRealMinutesRemaining]);

  // changes.md §4: `phase_auto` transitions are telemetry-worthy. The first
  // observed phase primes the ref so we never emit a fake "null → active".
  useEffect(() => {
    const phase = session?.phase ?? null;
    const previous = phaseRef.current;
    phaseRef.current = phase;
    if (previous !== undefined && phase !== null && previous !== phase) {
      track(ANALYTICS_EVENTS.partnerPhaseChanged, { from: previous, to: phase });
    }
  }, [session?.phase]);

  // changes.md §4 client-side floor: a UI slider must not hammer the PATCH
  // endpoint; the server enforces the same 5s interval authoritatively.
  const lastModeSwitchAtRef = useRef<number>(0);
  const changeMode = useCallback(
    async (next: FrameMode) => {
      if (!id || modeSwitching || next === frameMode) return;
      if (Date.now() - lastModeSwitchAtRef.current < MODE_SWITCH_MIN_INTERVAL_MS) return;
      lastModeSwitchAtRef.current = Date.now();
      setModeSwitching(true);
      // Optimistic: the capture loop reads the ref, so the new cadence applies
      // on the very next frame — this is what makes an ondemand → continuous
      // switch land within ~1s rather than on the next poll (changes.md §4).
      frameModeRef.current = next;
      try {
        const res = await patchSessionFrameMode(id, next);
        setFrameMode(res.frameMode);
        frameModeRef.current = res.frameMode; // reconciles a debounced no-op
        if (typeof res.quotaBurnRate === 'number') setBurnRate(res.quotaBurnRate);
        if (typeof res.estimatedRealMinutesRemaining === 'number') {
          setEstimatedRealMinutes(res.estimatedRealMinutesRemaining);
        }
        if (res.applied) {
          track(ANALYTICS_EVENTS.partnerFrameModeChanged, { from: res.from ?? frameMode, to: res.frameMode });
          if (user?.id) void setLastFrameMode(user.id, res.frameMode);
        }
      } catch {
        // Roll the optimistic ref back — the server still owns the mode.
        frameModeRef.current = frameMode;
        showError(t('common.error'));
      } finally {
        setModeSwitching(false);
      }
    },
    [id, modeSwitching, frameMode, user?.id, showError],
  );

  // Cook-together chat probe + poll. Fails closed: any error (404 for a
  // partner-session id, offline) hides the section until the next session.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setCtSupported(null);
    setCtMessages([]);
    void listCookTogetherMessages(id)
      .then((res) => {
        if (cancelled) return;
        setCtMessages(res.data ?? []);
        setCtSupported(true);
      })
      .catch(() => {
        if (!cancelled) setCtSupported(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    if (!id || ctSupported !== true) return;
    const poll = setInterval(() => {
      if (endedRef.current) return;
      void listCookTogetherMessages(id)
        .then((res) => setCtMessages(res.data ?? []))
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(poll);
  }, [id, ctSupported]);

  const sendCtChat = useCallback(async () => {
    const body = ctText.trim();
    if (!id || !body || ctSending) return;
    setCtSending(true);
    try {
      const res = await postCookTogetherMessage(id, body);
      const msg = (res as { data?: CookTogetherMessage }).data ?? (res as CookTogetherMessage);
      if (msg && typeof msg === 'object' && 'id' in msg) setCtMessages((prev) => [...prev, msg as CookTogetherMessage]);
      else {
        const refreshed = await listCookTogetherMessages(id).catch(() => null);
        if (refreshed) setCtMessages(refreshed.data ?? []);
      }
      setCtText('');
    } catch {
      showError(t('channel.couldNotPost'));
    } finally {
      setCtSending(false);
    }
  }, [id, ctText, ctSending, showError]);

  // FR-3.10: track the live session id so a killed app can offer "Resume?".
  // The snapshot carries the active taskOrder (not just the id) so the
  // banner can offer "Resume from step N?".
  useEffect(() => {
    if (session && session.state !== 'ended') {
      const active = tasks.find((t) => t.status === 'active') ?? tasks.find((t) => t.status === 'pending');
      void saveActiveSession(id, { taskOrder: active?.taskOrder ?? null });
    } else if (session?.state === 'ended') void clearActiveSession();
  }, [id, session?.state, tasks]);

  // FR-3.12: locked-screen audio continues; camera pauses on background and
  // resumes on return. Audio-mode config is idempotent per launch.
  // B3.5: keep-awake + persistent foreground notification keep the OS from
  // killing the session when the screen is locked (Android foreground-service
  // requirement; iOS uses UIBackgroundModes audio already in app.json).
  useEffect(() => {
    void configureSessionAudioMode();
    void activateSessionKeepAwake();
    void showSessionForegroundNotification({
      title: t('partner.sessionNotificationTitle'),
      body: t('partner.sessionNotificationBody'),
    });
    const unsub = watchSessionAppState({
      onBackground: () => {
        setSubtitle(t('partner.bgSubtitle'));
        void liveHandleRef.current?.setCameraEnabled?.(false);
      },
      onForeground: () => {
        setSubtitle(null);
        if (session?.camera) void liveHandleRef.current?.setCameraEnabled?.(true);
      },
    });
    return () => {
      unsub?.();
      void deactivateSessionKeepAwake();
      void dismissSessionForegroundNotification();
    };
  }, [session?.camera]);

  // Load expo-camera CameraView when available (EAS dev build). Guarded so
  // Expo Go without the native module never crashes. We also request camera
  // permission eagerly when entering a camera-enabled session so the 1-FPS
  // publish loop (see below) never starts before the OS grants access.
  useEffect(() => {
    if (!session?.camera) return;
    let cancelled = false;
    void (async () => {
      try {
        const mod = (await import('expo-camera' as string).catch(() => null)) as unknown as {
          CameraView?: unknown;
          useCameraPermissions?: () => [
            { granted: boolean } | null,
            (r?: boolean) => Promise<{ granted: boolean }>,
          ];
          requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }>;
        } | null;
        if (!mod) return;
        // 1) Set up the <CameraView> JSX element so we can mount it.
        if (mod.CameraView && !cancelled) setCameraView(mod.CameraView as never);
        // 2) Ask for permission up front — silent deny still degrades gracefully,
        //    the 1-FPS loop will see no cameraRef and skip silently.
        if (mod.useCameraPermissions) {
          // hook variant — use it once to warm up so the in-tree <CameraView>
          // doesn't trigger a second prompt.
          try {
            const [, request] = mod.useCameraPermissions();
            await request();
          } catch {
            /* non-fatal */
          }
        } else if (mod.requestCameraPermissionsAsync) {
          try {
            await mod.requestCameraPermissionsAsync();
          } catch {
            /* non-fatal */
          }
        }
      } catch {
        /* Expo Go / no native module — stay degraded */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.camera]);

  // FR-3.2: join the LiveKit room when the backend minted creds are present.
  // Guarded dynamic import — returns a degraded no-op handle when the native
  // module is absent (Expo Go), so the screen never errors. Subtitles, task
  // ticks, timer announcements and vision flags arrive over uneats.control.
  useEffect(() => {
    const lk = (session as unknown as { livekit?: { url: string; participantToken: string } | null })?.livekit;
    if (!lk?.url || !lk?.participantToken || session?.state === 'ended') return;
    let cancelled = false;
    (async () => {
      try {
        const { joinRoom } = await import('@/lib/livekit');
        if (cancelled) return;
        const handle = await joinRoom({
          url: lk.url,
          token: lk.participantToken,
          camera: Boolean(session?.camera),
          onControl: (msg) => {
            const payload = msg.payload as Record<string, unknown> | null;
            const topic = msg.topic;
            if (!payload) return;
            const type = (payload as { type?: string }).type ?? topic;
            if (type === 'subtitle' || type === 'uneats.control:subtitle') {
              const text = (payload as { text?: string }).text;
              if (typeof text === 'string') setSubtitle(text);
            } else if (type === 'task.update' || type === 'task_update') {
              const t = (payload as { task?: { id?: string; taskOrder?: number; label?: string; status?: string } }).task;
              if (t && typeof t.taskOrder === 'number') {
                setTasks((prev) => prev.map((x) => (x.taskOrder === t.taskOrder ? { ...x, label: t.label ?? x.label, status: t.status ?? x.status } : x)));
                if ((payload as { announcement?: string }).announcement) setSubtitle((payload as { announcement: string }).announcement);
              }
            } else if (type === 'timer.set' || type === 'timer_set') {
              const tm = (payload as { timer?: { id: string; label: string; endsAt: string | null; status: string } }).timer;
              if (tm) {
                setTimers((prev) => [...prev.filter((x) => x.id !== tm.id), tm]);
                void scheduleTimerAlarm(tm.id, tm.label, tm.endsAt ?? new Date(Date.now() + 5 * 60000), id);
              }
            } else if (type === 'cooker.whistle') {
              const total = (payload as { count?: number }).count;
              if (typeof total === 'number') {
                // Counted per step: a new step starts again from one.
                const step = tasksRef.current.find((x) => x.status === 'active');
                const key = step?.taskOrder ?? -1;
                if (whistleRef.current.step !== key) whistleRef.current = { step: key, from: total - 1 };
                setSubtitle(whistleMessage(total - whistleRef.current.from, step?.label ?? null));
              }
            } else if (type === 'vision.flag' || type === 'vision_flag') {
              const m = (payload as { message?: string }).message ?? (payload as { observation?: string }).observation;
              if (typeof m === 'string') setSubtitle(t('partner.headsUp', { m }));
            } else if (type === 'resumption' || type === 'session.resumption') {
              // FR-3.10: rotation handle → server write-back for cross-restart resume.
              const handle = (payload as { token?: string; handle?: string }).token ?? (payload as { handle?: string }).handle;
              if (typeof handle === 'string' && handle.length >= 8 && id) {
                void saveResumeToken(id, handle).catch(() => undefined);
              }
            } else if (typeof (payload as { text?: string }).text === 'string') {
              // Fallback: any uneats.control text frame → subtitle.
              setSubtitle((payload as { text: string }).text);
            }
          },
        });
        if (cancelled) {
          void handle.disconnect();
          return;
        }
        liveHandleRef.current = handle;
        setIsLive(handle.isLive);
        if (handle.isLive) setSubtitle(t('partner.connectedLive'));
      } catch {
        // Degraded fallback already in place via polling.
      }
    })();
    return () => {
      cancelled = true;
      const h = liveHandleRef.current;
      liveHandleRef.current = null;
      setIsLive(false);
      if (h) void h.disconnect();
    };
  }, [session?.state, (session as unknown as { livekit?: { url: string; participantToken: string } | null })?.livekit?.participantToken]);

  // Minute heartbeat while the session is live (PRD §9.3). Stops on end or
  // exhaustion; drives the "2 minutes left" warning banner.
  useEffect(() => {
    if (!id || !session || session.state === 'ended') return;
    let cancelled = false;
    const beat = async () => {
      try {
        const res = await heartbeatPartnerSession(id, 1);
        if (cancelled) return;
        // -1 = unlimited* fair-use — never show "0 left" and never auto-end.
        setMinutesRemaining(res.minutesRemaining < 0 ? null : res.minutesRemaining);
        // changes.md §6: the burn rate rides the heartbeat so a mode switch
        // made elsewhere (or reconciled by the server) shows up within a beat.
        if (typeof res.quotaBurnRate === 'number') setBurnRate(res.quotaBurnRate);
        if (res.exhausted && res.minutesRemaining !== -1 && !endedRef.current) {
          endedRef.current = true;
          // Genuinely blocking: the session just ended under the cook. Native
          // Alert is the one surface that survives the redirect below; no
          // onPress — the billing replace already happened, OK only dismisses.
          Alert.alert(t('partner.minutesUsedUpTitle'), t('partner.minutesUsedUpBody'));
          await endPartnerSession(id, 'auto').catch(() => undefined);
          router.replace('/settings/billing');
        }
      } catch {
        /* transient network errors — next tick retries */
      }
    };
    void beat();
    const hb = setInterval(() => void beat(), HEARTBEAT_MS);
    return () => {
      cancelled = true;
      clearInterval(hb);
    };
  }, [id, session?.state]);

  // changes.md §10: `phase_auto` routing tick. The capture loop asks the
  // server which phase is in force before it captures; the ref below keeps
  // that phase current between 5s session polls.
  useEffect(() => {
    if (!id || frameMode !== 'phase_auto' || !session?.camera || session.state === 'ended') {
      phaseRef.current = null;
      return;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await tickPartnerPhase(id);
        if (!cancelled) {
          // The capture loop reads the phase through the ref so a transition
          // applies on the next frame instead of waiting for a re-render.
          phaseRef.current = res.phase;
        }
      } catch {
        /* offline — the next tick retries; the session poll still reconciles */
      }
    };
    void tick();
    const iv = setInterval(() => void tick(), PHASE_TICK_MS);
    return () => {
      cancelled = true;
      clearInterval(iv);
    };
  }, [id, frameMode, session?.camera, session?.state]);

  // FR-3.9 client side: all tasks done → offer immediate end; server sweep
  // force-ends 30s later regardless.
  const allDone = tasks.length > 0 && tasks.every((t) => t.status !== 'pending' && t.status !== 'active');

  const activeTask = useMemo(() => tasks.find((t) => t.status === 'active') ?? null, [tasks]);

  /** Announce state changes as subtitles (degraded-mode guidance). */
  useEffect(() => {
    if (activeTask) {
      setSubtitle(t('partner.stepSubtitle', { n: activeTask.taskOrder, label: activeTask.label.slice(0, 120) }));
    } else if (allDone) {
      setSubtitle(t('partner.allStepsComplete'));
    }
  }, [activeTask, allDone]);

  const endSession = useCallback(() => setEndConfirmVisible(true), []);

  const doEndSession = useCallback(async () => {
    if (!id) return;
    setEndConfirmVisible(false);
    setEnding(true);
    endedRef.current = true;
    void stopPartnerVoice();
    try {
      const res = await endPartnerSession(id, 'user');
      track(ANALYTICS_EVENTS.partnerSessionEnded, { reason: 'user' });
      await clearActiveSession();
      // FR-3.11 — keep the cook on the screen to read what they made and
      // rate it. Previously the summary card was computed server-side and
      // silently dropped here; the cook backed out with no record of the
      // session they just finished.
      setSummaryCard(res.summary ?? null);
      setSummaryDisclaimer(res.disclaimer ?? null);
      setEnding(false);
      // FR-5.4 consent-first: offer the pantry decrement (worker only
      // proposes via inbox; nothing was deducted silently).
      const items = res.pantryDecrementProposal?.items?.filter((i) => i.quantity != null) ?? [];
      if (items.length > 0) {
        setPantryProposalCount(items.length);
      }
    } catch (e) {
      showError(e instanceof Error ? e.message : t('partner.couldNotEndSession'));
    } finally {
      setEnding(false);
    }
  }, [id, showError]);

  const toggleTask = useCallback(
    async (order: number, next: 'done' | 'skipped' | 'active') => {
      if (!id) return;
      // Optimistic tick — the API call reconciles on the next poll.
      setTasks((prev) => prev.map((t) => (t.taskOrder === order ? { ...t, status: next === 'done' ? 'completed' : next === 'skipped' ? 'skipped' : 'active' } : t)));
      try {
        const { api } = await import('@/lib/client');
        await api.patch(`/partner/sessions/${id}/tasks/${id}:${order}`, { status: next });
        if (next === 'done') track(ANALYTICS_EVENTS.partnerTaskCompleted, {});
      } catch {
        /* poll reconciles */
      }
    },
    [id],
  );

  const sendTyped = useCallback(async () => {
    const text = typedText.trim();
    if (!id || !text || thinking) return;
    setThinking(true);
    setTypedText('');
    setSubtitle(t('common.loading'));
    try {
      const res = await sendSessionMessage(id, text);
      setSubtitle(res.reply);
    } catch (e) {
      setSubtitle(e instanceof Error ? e.message : t('partner.couldNotReach'));
    } finally {
      setThinking(false);
    }
  }, [id, typedText, thinking]);

  const applyReplan = useCallback(async (confirmed = false) => {
    if (!id || !subFrom.trim() || !subTo.trim()) return;
    try {
      const res = await replanSession(id, { fromIngredient: subFrom.trim(), toIngredient: subTo.trim(), confirmed });
      track(ANALYTICS_EVENTS.partnerSubstitution, {});
      // docs/09 §11 allergen double-confirm: the server holds the replan
      // until the user explicitly consents to the introduced allergen.
      if (res.requiresConfirm && !confirmed) {
        setAllergenConfirm((res.allergens ?? []).join(', '));
        return;
      }
      setTasks(res.tasks);
      setSubtitle(res.announcement);
      setReplanVisible(false);
      setSubFrom('');
      setSubTo('');
    } catch (e) {
      showError(e instanceof Error ? e.message : t('partner.replanFailed'));
    }
  }, [id, subFrom, subTo, showError]);

  // FR-6.2: host a cook-together from the live session and share the code.
  const hostTogether = useCallback(async () => {
    if (!id) return;
    try {
      const res = await startCookTogether(id);
      setHostedRoom({ id: res.id, joinCode: res.joinCode });
    } catch (e) {
      showError(e instanceof Error ? e.message : t('sharing.hostFailed'));
    }
  }, [id, showError]);
  // FR-3.6 own-recipe next-step: ask the AI to guess what comes next when
  // improvising. Low-confidence guesses ask first, then insert on confirm.
  const refreshTasks = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetchSessionTasks(id);
      setTasks(res.data ?? []);
    } catch { /* task list keeps its last known state */ }
  }, [id]);
  const suggestNextStep = useCallback(async (confirmed = false, note?: string) => {
    if (!id) return;
    try {
      const res = await requestNextStep(id, note ? { userNote: note, confirmed } : { confirmed });
      if (res.askFirst && !confirmed) {
        setNextStepGuess({ guess: res.guess, note });
        return;
      }
      setSubtitle(res.guess);
      await refreshTasks();
    } catch (e) {
      showError(e instanceof Error ? e.message : t('partner.replanFailed'));
    }
  }, [id, showError]);

  const runFrameCheck = useCallback(async () => {
    if (!id || checkingFrame) return;
    setCheckingFrame(true);
    try {
      setSubtitle(t('partner.checkingPan'));
      let b64: string | null = null;
      // Prefer a live CameraView snapshot when the EAS dev build has expo-camera.
      if (cameraRef.current) {
        try {
          const shot = await cameraRef.current.takePictureAsync({ base64: true, quality: 0.35, skipProcessing: true, exif: false });
          b64 = (shot as { base64?: string }).base64 ?? null;
        } catch {
          /* fall through to permission flow */
        }
      }
      if (!b64) {
        const cameraMod = await import('expo-camera' as string).catch(() => null);
        if (!cameraMod) throw new Error('Camera module not available in this build — install expo-camera in a dev build.');
        const camNS = cameraMod as unknown as { Camera?: { requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }> }; requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }> };
        const perm =
          (await camNS.Camera?.requestCameraPermissionsAsync?.()) ??
          (await camNS.requestCameraPermissionsAsync?.()) ??
          ({ granted: false } as { granted: boolean });
        if (!perm.granted) throw new Error('Camera permission denied — please allow camera access to use vision check.');
        // If no live view is mounted yet, the user needs to grant and retry;
        // without a CameraView we cannot capture a real frame.
        throw new Error('Point the camera at your pan — the preview will appear once permission is granted.');
      }
      const verdict = await checkSessionFrame(id, b64);
      if (!verdict.onPath && verdict.confidence >= 0.7) {
        setSubtitle(t('partner.headsUp', { m: verdict.observation }));
      } else if (!verdict.onPath) {
        setSubtitle(verdict.observation);
      } else {
        setSubtitle(t('partner.onTrack'));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('partner.visionUnavailable');
      // The API throws when camera is disabled for the session; surface honestly.
      setSubtitle(msg);
    } finally {
      setCheckingFrame(false);
    }
  }, [id, checkingFrame]);

  // FR-3.12: camera frames pause while backgrounded, resume on return.
  // React Native has no `document` global — the previous code probed it for
  // visibility, which throws ReferenceError on native (optional chaining does
  // NOT protect an undeclared identifier). `tsc` could not catch it because the
  // Expo tsconfig includes the DOM lib. AppState is the correct native signal.
  const [appActive, setAppActive] = useState(true);
  // The publish loop is a long-lived async while-loop; a stale closure would
  // pin it to the state at mount time, so read the live value through a ref.
  const appActiveRef = useRef(true);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const active = next === 'active' || next === 'unknown';
      appActiveRef.current = active;
      setAppActive(active);
    });
    const initial = AppState.currentState === 'active' || AppState.currentState === 'unknown';
    appActiveRef.current = initial;
    setAppActive(initial);
    return () => sub.remove();
  }, []);

  // FR-3.4 auto check every 30 s while the camera session is live
  // and foregrounded — silent unless off-path. Disabled entirely in
  // "Save minutes" (ondemand): that mode means NO frames unless the cook or
  // the AI asks for one (changes.md §3).
  useEffect(() => {
    if (!id || !session?.camera || session.state === 'ended' || !isLive) return;
    if (frameMode === 'ondemand') return;
    const iv = setInterval(() => {
      if (!checkingFrame && appActive) void runFrameCheck();
    }, AUTO_FRAME_MS);
    return () => clearInterval(iv);
  }, [id, session?.camera, session?.state, isLive, checkingFrame, runFrameCheck, appActive, frameMode]);

  // A2 — mode-aware video publish (changes.md §3, §10):
  //   Watch closely (continuous)  → 1 frame / 1 s, always.
  //   Balanced (phase_auto)       → 1 FPS while a task is active; 1 frame / 10 s
  //                                 while a timer runs; no frames during Q&A.
  //   Save minutes (ondemand)     → no automatic frames at all.
  // The loop is one long-lived async while-loop, so mode/phase are read through
  // refs: a stale closure would pin it to the state at mount time, and restarting
  // the loop on every phase tick would reset its cadence for no reason.
  // The mode/phase are in-stream parameters — switching never tears down the
  // LiveKit room (that would burn the socket cap + force a resume round-trip).
  useEffect(() => {
    if (!id || !session?.camera || session.state === 'ended') return;
    let cancelled = false;
    const publishLoop = async () => {
      while (!cancelled) {
        if (!appActiveRef.current) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        const mode = frameModeRef.current;
        // Save minutes: frames only when asked — sleep and re-check the mode.
        if (mode === 'ondemand') {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        let waitMs = 1000;
        if (mode === 'phase_auto') {
          const p = phaseRef.current;
          if (p === 'qa') {
            // The cook is talking, not cooking — no frames this tick.
            await new Promise((r) => setTimeout(r, 2000));
            continue;
          }
          if (p === 'waiting') waitMs = WAITING_FRAME_MS;
        }
        try {
          const b64 = await captureCurrentFrameB64(cameraRef.current);
          if (b64) {
            // Prefer the live room's data-channel publish when the LiveKit media
            // session is active; otherwise (Expo Go / no native module) fall back
            // to the per-frame HTTP path so the worker still receives a feed and
            // vision_diff keeps firing. Gating the whole loop on isLive made the
            // degraded fallback below unreachable.
            const h = liveHandleRef.current as { publishFrame?: (b: string) => Promise<unknown> } | null;
            if (isLive && h && typeof h.publishFrame === 'function') {
              await h.publishFrame(b64);
            } else {
              await checkSessionFrame(id, b64).catch(() => undefined);
            }
          }
        } catch {
          /* one bad frame shouldn't kill the loop */
        }
        await new Promise((r) => setTimeout(r, waitMs));
      }
    };
    void publishLoop();
    return () => {
      cancelled = true;
    };
  }, [id, session?.camera, session?.state, isLive]);

  const addTimer = useCallback(async () => {
    if (!id || !timerLabel.trim()) return;
    const mins = Math.max(0.1, Number(timerMinutes) || 5);
    try {
      const created = await setSessionTimer(id, timerLabel.trim(), Math.round(mins * 60));
      setTimers((prev) => [...prev.filter((x) => x.id !== created.id), { id: created.id, label: created.label, endsAt: created.endsAt ?? null, status: created.status }]);
      if (created.endsAt) void scheduleTimerAlarm(created.id, created.label, created.endsAt, id);
      setSubtitle(t('partner.timerSetSubtitle', { label: timerLabel.trim(), mins }));
      setTimerModalVisible(false);
      setTimerLabel('');
    } catch (e) {
      showError(e instanceof Error ? e.message : t('partner.timerFailed'));
    }
  }, [id, timerLabel, timerMinutes, showError]);

  if (error) {
    return (
      <View style={[styles.stateScreen, { backgroundColor: theme.bg }]}>
      <UneatsTopBar />
        <View style={[styles.stateCard, { backgroundColor: theme.surface, borderColor: theme.inkBorder }]}>
          <Icon name="octagon-alert" size={20} color={theme.text} />
          <AppText style={[typeScale.body, styles.flex, { color: theme.text }]}>{error}</AppText>
        </View>
        <Button label={t('common.retry')} variant="outline" onPress={() => void load()} />
      </View>
    );
  }

  if (!session) {
    return (
      <View style={[styles.stateScreen, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  const showLowWarning = minutesRemaining !== null && minutesRemaining > 0 && minutesRemaining <= 2;
  const unlimitedMinutes = session.minutesRemaining === -1;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <FlatList
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={tasks}
        keyExtractor={(t) => `${t.taskOrder}`}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <Reveal>
              <View style={{ gap: spacing[2] }}>
                <AppText variant="display">{t('partner.cookingPartner')}</AppText>
                <AppText style={{ color: theme.textSecondary, fontVariant: ['tabular-nums'] }}>
                  {session.state}, {session.servings ?? 4} {t('partner.servingsUnit')}, {session.language}
                  {', '}
                  {unlimitedMinutes
                    ? t('partner.unlimitedPartnerTime')
                    : minutesRemaining !== null ? t('partner.minLeft', { n: Math.floor(minutesRemaining) }) : t('partner.minUsed', { n: session.minutesConsumed })}
                  {isLive ? `, ${t('partner.liveDot')}` : session.livekit ? `, ${t('partner.connecting')}` : ''}
                </AppText>
              </View>
            </Reveal>

            <SessionCostHud
              frameMode={frameMode}
              minutesRemaining={minutesRemaining ?? session.minutesRemaining ?? null}
              minutesUsed={Number(session.minutesConsumed) || 0}
              burnRate={burnRate}
              estimatedRealMinutesRemaining={estimatedRealMinutes}
              phase={session.phase ?? null}
            />

            {/* Capture mode: three plates, and the selected one is a block of
                ink. Same "selected" grammar as the dock — no hue needed. */}
            {session.state === 'active' ? (
              <View style={{ flexDirection: 'row', gap: spacing[2], opacity: modeSwitching ? 0.6 : 1 }}>
                {MODE_OPTIONS.map((option) => {
                  const selected = frameMode === option.id;
                  return (
                    <MotionPressable
                      key={option.id}
                      accessibilityRole="button"
                      accessibilityLabel={t(option.labelKey)}
                      accessibilityState={{ selected, disabled: modeSwitching }}
                      disabled={modeSwitching}
                      onPress={() => void changeMode(option.id)}
                      style={{
                        flex: 1,
                        minHeight: 44,
                        paddingHorizontal: spacing[2],
                        paddingVertical: spacing[2],
                        borderRadius: radius.control,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderWidth: 1,
                        borderColor: selected ? theme.ink : theme.border,
                        backgroundColor: selected ? theme.ink : theme.surface,
                      }}
                    >
                      <AppText
                        style={[
                          typeScale.captionStrong,
                          { color: selected ? theme.onInverseSurface : theme.textSecondary, textAlign: 'center' },
                        ]}
                        numberOfLines={1}
                      >
                        {t(option.labelKey)}
                      </AppText>
                    </MotionPressable>
                  );
                })}
              </View>
            ) : null}

            {session.camera && cameraView ? (
              <View
                style={{
                  height: 140,
                  borderRadius: radius.control,
                  overflow: 'hidden',
                  backgroundColor: theme.bg,
                  borderWidth: 1,
                  borderColor: isLive ? theme.ink : theme.border,
                }}
              >
                {createElement(cameraView as never, {
                  // `as never` on cameraView already satisfies the ref type; the
                  // dynamic import is guarded at runtime.
                  ref: (r: unknown) => {
                    cameraRef.current = r as never;
                  },
                  style: { flex: 1 },
                  facing: 'back',
                } as never)}
              </View>
            ) : null}

            {/* NF1 "cook with the video" (new_features.md): the reference video
                tracks the active task's step; replay re-watches just that step. */}
            <ActionChip
              icon="video"
              label={showVideoSync ? t('common.done') : t('nf.videoSyncOpen')}
              a11yLabel={t('nf.videoSyncOpen')}
              active={showVideoSync}
              onPress={() => setShowVideoSync((v) => !v)}
              style={styles.wide}
            />
            {showVideoSync && session.recipeId ? (
              <SyncedRecipeVideo
                sessionId={id}
                recipeId={session.recipeId}
                currentStepRef={activeTaskStepRef}
              />
            ) : null}

            {timers.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] }}>
                {timers.map((t) => (
                  <TimerPill
                    key={t.id}
                    label={t.label}
                    endsAt={t.endsAt}
                    status={t.status}
                    onCancel={() => {
                      void cancelTimerAlarm(t.id);
                      void cancelSessionTimer(id!, t.id).then(load);
                    }}
                  />
                ))}
              </View>
            ) : null}

            {showLowWarning ? (
              <View style={[styles.notice, { backgroundColor: theme.inkSoft, borderColor: theme.inkBorder }]}>
                <Icon name="octagon-alert" size={18} color={theme.text} />
                <AppText style={{ color: theme.text, ...typeScale.captionStrong, flex: 1 }}>
                  {t('partner.onlyNMinutesLeft', { n: minutesRemaining })}
                </AppText>
              </View>
            ) : null}
            {allDone ? (
              <Button label={t('partner.allDoneFinish')} variant="support" disabled={ending} onPress={endSession} style={styles.wide} />
            ) : null}
            {/* FR-3.10 reconnect pill — task list + timers below keep running locally */}
            {reconnecting ? (
              <View style={[styles.notice, { backgroundColor: theme.inkSoft, borderColor: theme.inkBorder }]}>
                <Icon name="info" size={18} color={theme.text} />
                <AppText style={{ color: theme.text, ...typeScale.captionStrong, flex: 1 }}>{t('partner.reconnecting')}</AppText>
              </View>
            ) : null}
            {/* FR-3.10 resume banner — "Resume from step N?" after an app kill */}
            {resume.showBanner ? (
              <MotionPressable
                onPress={resume.dismiss}
                accessibilityRole="button"
                accessibilityLabel={t('partner.resumeSession')}
                style={[styles.notice, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <Icon name="play" size={18} color={theme.text} />
                <View style={{ flex: 1, gap: spacing[1] }}>
                  <AppText style={{ color: theme.text, ...typeScale.captionStrong }}>{t('partner.resumeSession')}</AppText>
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('partner.stepSubtitle', { n: resume.stepN, label: '' })}</AppText>
                </View>
              </MotionPressable>
            ) : null}

            {/* Every one of these is a paper plate with a hairline: the glyph
                plus the word says what it does, and nothing here competes with
                the one filled plate pinned at the bottom. */}
            <View style={{ flexDirection: 'row', gap: spacing[2], flexWrap: 'wrap' }}>
              <ActionChip icon="plus" label={t('partner.timerLabel')} onPress={() => setTimerModalVisible(true)} />
              <ActionChip icon="arrow-up-down" label={t('partner.swapIngredient')} onPress={() => setReplanVisible(true)} />
              {/* FR-3.6 own-recipe intelligence: guess the next step when improvising */}
              <ActionChip icon="lightbulb" label={t('partner.suggestNext')} onPress={() => void suggestNextStep()} />
              <ActionChip
                icon="camera"
                label={checkingFrame ? t('partner.checking') : t('partner.checkMyPan')}
                disabled={checkingFrame}
                onPress={() => void runFrameCheck()}
              />
              {/* FR-6.2: host a cook-together room from the live session */}
              <ActionChip icon="users" label={t('sharing.hostTogether')} onPress={() => void hostTogether()} />
              <ActionChip
                icon={voiceOn ? 'volume-2' : 'volume-x'}
                label={t('partner.voiceLabel')}
                a11yLabel={voiceOn ? t('partner.voiceOn') : t('partner.voiceOff')}
                role="switch"
                checked={voiceOn}
                active={voiceOn}
                onPress={toggleVoice}
              />
            </View>

            <AppText variant="titleMedium">{t('partner.sessionTasks')}</AppText>
            {/* The illustration is for an EMPTY list. It used to render when
                tasks existed, so a session with a checklist showed the empty
                art and a session with none showed nothing. */}
            {tasks.length === 0 ? (
              <Image
                source={Illustrations.liveChecklist}
                style={styles.taskArt}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={<AppText style={{ color: theme.textSecondary }}>{t('partner.noTasksYet')}</AppText>}
        renderItem={({ item }) => (
          <TaskListItem
            order={item.taskOrder}
            label={item.label}
            status={item.status}
            onToggle={() => {
              const isDone = item.status === 'done' || item.status === 'completed';
              void toggleTask(item.taskOrder, isDone ? 'active' : 'done');
            }}
            onSkip={() => void toggleTask(item.taskOrder, 'skipped')}
          />
        )}
        ListFooterComponent={
          <View style={{ gap: spacing[3], marginTop: spacing[3], marginBottom: 88 }}>
            {ctSupported ? (
              <View style={[styles.sectionPlate, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <AppText variant="titleMedium">{t('sharing.cookTogether')}</AppText>
                {ctMessages.length === 0 ? (
                  <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>{t('channel.noPosts')}</AppText>
                ) : (
                  ctMessages.slice(-20).map((m) => (
                    <View key={m.id} style={{ gap: spacing[1] }}>
                      <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong }}>{m.senderName}</AppText>
                      <AppText style={{ color: theme.text, ...typeScale.body }}>{m.body}</AppText>
                    </View>
                  ))
                )}
                <View style={{ flexDirection: 'row', gap: spacing[2], alignItems: 'center' }}>
                  <TextInput
                    value={ctText}
                    onChangeText={setCtText}
                    placeholder={t('channel.composerPlaceholder')}
                    placeholderTextColor={theme.textSecondary}
                    onSubmitEditing={() => void sendCtChat()}
                    style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text }]]}
                  />
                  <Button label={t('channel.post')} variant="support" loading={ctSending} onPress={() => void sendCtChat()} />
                </View>
              </View>
            ) : null}
            {/* FR-3.2 mic mute — keeps the AI talking + subtitles on, stops
                the cook's voice reaching the model. Muted is the quieter
                material; the glyph and the word say which it is. */}
            <MotionPressable
              onPress={() => void toggleMic()}
              accessibilityRole="button"
              accessibilityState={{ selected: micMuted }}
              accessibilityLabel={micMuted ? t('partner.unmuteMic') : t('partner.muteMic')}
              style={[
                styles.micPlate,
                {
                  backgroundColor: micMuted ? theme.inkSoft : theme.surface,
                  borderColor: micMuted ? theme.inkBorder : theme.border,
                },
              ]}
            >
              <Icon name={micMuted ? 'mic-off' : 'mic'} size={18} color={theme.text} />
              <AppText style={{ color: theme.text, ...typeScale.body }}>
                {micMuted ? t('partner.unmuteMic') : t('partner.muteMic')}
              </AppText>
            </MotionPressable>
            {/* P2-32: End Recipe sits in a FIXED trailing slot, and it is the
                one filled plate on this screen: a solid ink block with paper
                type. The action is still destructive, so the label carries
                that meaning rather than a hue. */}
            <Pressable
              onPress={endSession}
              disabled={ending}
              accessibilityRole="button"
              accessibilityLabel={t('partner.endRecipe')}
              style={{
                // Pinned to the trailing edge, ABOVE the composer + control bar
                // which are themselves absolutely positioned at bottom: 16.
                // Sits at the same trailing edge on every screen size and
                // cannot shift with the number of control pills.
                // `end` rather than `right`: I18nManager.forceRTL flips logical
                // edges, so a physical `right` would strand this on the left in
                // Arabic/Hebrew. Physical `right` is not auto-mirrored by Yoga.
                position: 'absolute',
                end: 12,
                bottom: 84,
                minWidth: 132,
                minHeight: 48,
                paddingVertical: spacing[4],
                paddingHorizontal: spacing[4],
                borderRadius: radius.control,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme.primary,
                opacity: ending ? 0.7 : 1,
              }}
            >
              {ending ? <ActivityIndicator color={theme.onFilled} /> : <AppText style={{ color: theme.onFilled, ...typeScale.titleMedium }}>{t('partner.endRecipe')}</AppText>}
            </Pressable>
          </View>
        }
      />

      {/* FR-3.2 live subtitles */}
      <SubtitleOverlay text={subtitle} />

      {/* Type-instead-of-speak composer. Paper plate for the field, an ink
          rule on the send plate: the filled plate on this screen is End
          Recipe, so the composer is the strong secondary, not a second lead. */}
      <View style={styles.composer}>
        <TextInput
          value={typedText}
          onChangeText={setTypedText}
          placeholder={t('partner.askOrType')}
          placeholderTextColor={theme.textSecondary}
          onSubmitEditing={() => void sendTyped()}
          style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text }]]}
        />
        <Button label={t('common.send')} variant="support" loading={thinking} onPress={() => void sendTyped()} />
      </View>

      {/* Substitution sheet (FR-3.5) */}
      <Modal visible={replanVisible} transparent animationType="slide" onRequestClose={() => setReplanVisible(false)}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: theme.surface }, elevation(3, theme, theme.mode)]}>
            <AppText variant="title">{t('partner.swapTitle')}</AppText>
            <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>{t('partner.swapBody')}</AppText>
            <TextInput placeholder={t('partner.iUsed')} placeholderTextColor={theme.textSecondary} value={subFrom} onChangeText={setSubFrom} style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text }]]} />
            <TextInput placeholder={t('partner.insteadOf')} placeholderTextColor={theme.textSecondary} value={subTo} onChangeText={setSubTo} style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text }]]} />
            {/* A sheet is its own surface, so its confirm may be filled. */}
            <Button label={t('partner.replanRemaining')} variant="action" onPress={() => void applyReplan()} style={styles.wide} />
            <Button label={t('common.cancel')} variant="quiet" onPress={() => setReplanVisible(false)} style={styles.wide} />
          </View>
        </View>
      </Modal>

      {/* FR-3.11 summary card — what was cooked, substitutions, duration, and a
          rating control. Rendered over the session so the cook reads it before
          navigating away. Carries the FR-3.13 "AI can make mistakes" line. */}
      <Modal visible={summaryCard !== null} transparent animationType="slide" onRequestClose={() => setSummaryCard(null)}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: theme.surface }, elevation(3, theme, theme.mode)]}>
            <AppText variant="title">{t('partner.summary')}</AppText>
            {summaryCard ? (
              <>
                <Image
                  source={Illustrations.cookComplete}
                  style={styles.summaryArt}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
                <AppText style={{ color: theme.text, ...typeScale.titleMedium }}>
                  {summaryCard.cookedTitle ?? t('memory.cookedDish')}
                </AppText>
                <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
                  {`${t('partner.duration')}: ${summaryCard.duration} min, ${summaryCard.tasksCompleted}/${summaryCard.tasksTotal} ${t('partner.sessionTasks').toLowerCase()}`}
                </AppText>
                {summaryCard.substitutions.filter(Boolean).length > 0 ? (
                  <View style={{ gap: spacing[1] }}>
                    <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong }}>{t('partner.substitutions')}</AppText>
                    {summaryCard.substitutions.filter(Boolean).map((sub, i) => (
                      <View key={`${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[1] }}>
                        <AppText style={{ color: theme.text, ...typeScale.body }}>{sub!.fromIngredient}</AppText>
                        <Icon name="arrow-right" size={14} color={theme.textSecondary} />
                        <AppText style={{ color: theme.text, ...typeScale.body }}>{sub!.toIngredient}</AppText>
                      </View>
                    ))}
                  </View>
                ) : null}
                <View style={{ gap: spacing[2] }}>
                  <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong }}>{t('partner.rateSession')}</AppText>
                  {/* Rating: the chosen numerals are ink discs. Value, not hue. */}
                  <View style={{ flexDirection: 'row', gap: spacing[2] }}>
                    {[1, 2, 3, 4, 5].map((n) => {
                      const on = (summaryCard.rating ?? 0) >= n;
                      return (
                        <Pressable
                          key={n}
                          onPress={() => setSummaryCard({ ...summaryCard, rating: n })}
                          accessibilityRole="button"
                          accessibilityLabel={`${n}`}
                          accessibilityState={{ selected: on }}
                          style={{
                            width: 44, height: 44, borderRadius: radius.pill,
                            alignItems: 'center', justifyContent: 'center',
                            backgroundColor: on ? theme.ink : theme.surfaceMuted,
                          }}
                        >
                          <AppText style={{ color: on ? theme.onInverseSurface : theme.text, ...typeScale.captionStrong }}>{n}</AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
                {summaryDisclaimer ? (
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption, fontStyle: 'italic' }}>{summaryDisclaimer}</AppText>
                ) : null}
              </>
            ) : null}
            {session?.recipeId && summaryCard && summaryCard.tasksCompleted > 0 ? (
              <Button
                label="Update pantry and keep notes"
                variant="support"
                onPress={() => {
                  if (summaryCard.rating) void rateSession(id, summaryCard.rating);
                  setSummaryCard(null);
                  router.replace({ pathname: '/agents/debrief', params: { recipeId: session.recipeId } });
                }}
                style={styles.wide}
              />
            ) : null}
            <Button
              label={t('common.done')}
              variant="action"
              onPress={() => {
                const card = summaryCard;
                setSummaryCard(null);
                if (card?.rating) void rateSession(id, card.rating);
                router.back();
                // Only a cook that actually happened earns the question.
                if (card && card.tasksCompleted > 0) void askForReviewAfterCook();
              }}
              style={styles.wide}
            />
          </View>
        </View>
      </Modal>

      {/* Timer sheet */}
      <Modal visible={timerModalVisible} transparent animationType="slide" onRequestClose={() => setTimerModalVisible(false)}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <View style={[styles.sheet, { backgroundColor: theme.surface }, elevation(3, theme, theme.mode)]}>
            <AppText variant="titleMedium">{t('partner.timerSheetTitle')}</AppText>
            <TextInput placeholder={t('partner.timerLabelPlaceholder')} placeholderTextColor={theme.textSecondary} value={timerLabel} onChangeText={setTimerLabel} style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text }]]} />
            <TextInput placeholder={t('partner.minutes')} placeholderTextColor={theme.textSecondary} value={timerMinutes} onChangeText={setTimerMinutes} keyboardType="decimal-pad" style={[{ fontFamily: fontFamily.system }, [styles.field, { backgroundColor: theme.surfaceMuted, color: theme.text, fontVariant: ['tabular-nums'] }]]} />
            <Button label={t('partner.startTimer')} variant="action" onPress={() => void addTimer()} style={styles.wide} />
            <Button label={t('common.cancel')} variant="quiet" onPress={() => setTimerModalVisible(false)} style={styles.wide} />
          </View>
        </View>
      </Modal>

      {/* Destructive confirmation belongs in the interface, not a native Alert. */}
      <ConfirmDialog
        visible={endConfirmVisible}
        title={t('partner.endSessionTitle')}
        message={t('partner.endSessionBody')}
        confirmLabel={t('partner.endSessionAction')}
        cancelLabel={t('partner.keepCooking')}
        tone="danger"
        onCancel={() => setEndConfirmVisible(false)}
        onConfirm={() => void doEndSession()}
      />

      {/* FR-5.4 pantry decrement proposal — skip or apply, then leave. */}
      <ConfirmDialog
        visible={pantryProposalCount !== null}
        title={t('partner.pantryDeductTitle')}
        message={t('partner.pantryDeductBody', { n: pantryProposalCount ?? 0 })}
        confirmLabel={t('partner.deduct')}
        cancelLabel={t('common.skip')}
        onCancel={() => {
          setPantryProposalCount(null);
          router.back();
        }}
        onConfirm={() => {
          setPantryProposalCount(null);
          if (id) void applyPantryDecrement(id).catch(() => undefined);
          router.back();
        }}
      />

      {/* docs/09 §11 allergen double-confirm for substitutions. */}
      <ConfirmDialog
        visible={allergenConfirm !== null}
        title={t('partner.allergenConfirmTitle')}
        message={t('partner.allergenConfirmBody', { items: allergenConfirm ?? '' })}
        confirmLabel={t('partner.confirmSwap')}
        onCancel={() => setAllergenConfirm(null)}
        onConfirm={() => {
          setAllergenConfirm(null);
          void applyReplan(true);
        }}
      />

      {/* FR-6.2 hosted room — show the join code, offer to open it. */}
      <ConfirmDialog
        visible={hostedRoom !== null}
        title={t('sharing.hostedTitle')}
        message={t('sharing.hostedBody', { code: hostedRoom?.joinCode ?? '' })}
        confirmLabel={t('sharing.openRoom')}
        cancelLabel={t('common.ok')}
        onCancel={() => setHostedRoom(null)}
        onConfirm={() => {
          const room = hostedRoom;
          setHostedRoom(null);
          if (room) router.push(`/cook-together/${room.id}`);
        }}
      />

      {/* FR-3.6 low-confidence next-step guess — add or dismiss. */}
      <ConfirmDialog
        visible={nextStepGuess !== null}
        title={t('partner.nextStepTitle')}
        message={t('partner.nextStepAskFirst', { guess: nextStepGuess?.guess ?? '' })}
        confirmLabel={t('partner.addStep')}
        onCancel={() => setNextStepGuess(null)}
        onConfirm={() => {
          const guess = nextStepGuess;
          setNextStepGuess(null);
          void suggestNextStep(true, guess?.note);
        }}
      />

      {/* Transient failures (post/end/replan/timer/host) surface here instead. */}
      <NotificationToast
        visible={toast !== null}
        message={toast?.message ?? ''}
        tone={toast?.tone ?? 'error'}
        onHide={hideToast}
      />
    </View>
  );
}

/**
 * A quiet control plate for the session: paper, hairline, glyph plus word.
 * State (on / off, busy) is a material change — never a hue — and every one of
 * these carries the same accessibility role, label and state it had inline.
 */
function ActionChip({
  icon,
  label,
  a11yLabel,
  onPress,
  disabled = false,
  active = false,
  role = 'button',
  checked,
  style,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  a11yLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
  role?: 'button' | 'switch';
  checked?: boolean;
  style?: React.ComponentProps<typeof MotionPressable>['style'];
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityLabel={a11yLabel ?? label}
      accessibilityState={checked === undefined ? (disabled ? { disabled: true } : undefined) : { checked, disabled }}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing[2],
          paddingHorizontal: spacing[3],
          minHeight: 44,
          borderRadius: radius.control,
          borderWidth: 1,
          backgroundColor: active ? theme.inkSoft : theme.surface,
          borderColor: active ? theme.inkBorder : theme.border,
          opacity: disabled ? 0.5 : 1,
        },
        style,
      ]}
    >
      <Icon name={icon} size={14} color={theme.text} />
      <AppText style={{ color: theme.text, ...typeScale.captionStrong }}>{label}</AppText>
    </MotionPressable>
  );
}

// One sheet of styles for the session surface. Everything here is a token, so
// the forced-dark kitchen stage and the light stage both read correctly.
const styles = StyleSheet.create({
  stateScreen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[6] },
  // Transparent-line-art slots: contained, never cropped, on both themes.
  taskArt: { width: '100%', height: 140 },
  summaryArt: { width: '100%', height: 160 },
  stateCard: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[4], borderRadius: radius.card, borderWidth: 1,
  },
  flex: { flex: 1 },
  wide: { width: '100%' },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 44,
  },
  micPlate: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2],
    paddingHorizontal: spacing[4], minHeight: 48,
    borderRadius: radius.control, borderWidth: 1,
  },
  sectionPlate: { gap: spacing[2], padding: spacing[4], borderRadius: radius.card, borderWidth: 1 },
  field: {
    flex: 1, minHeight: 44,
    borderRadius: radius.control,
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
  },
  composer: {
    position: 'absolute', left: 12, right: 12, bottom: 16,
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
  },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    padding: spacing[4], gap: spacing[3],
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
  },
});
