// Cooking Partner session (FR-3.2–3.12): live task list, timers, subtitles,
// type-instead-of-speak, substitution replan, vision path-check (1 FPS), minute
// metering heartbeat, low-minutes banner, auto-end. REST polling is the
// durable fallback; when @livekit/react-native + livekit-client are present
// (EAS dev build) the screen joins the LiveKit room, publishes mic/camera,
// and consumes choply.control subtitles + task ticks in realtime (docs/09 §3).
// Live sessions force DARK per docs/11 §7 (kitchen/night cook default).
import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, FlatList, Alert, ActivityIndicator, TextInput, Modal, AppState } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  fetchPartnerSession,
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
} from '@/lib/endpoints';
import SubtitleOverlay from '@/components/SubtitleOverlay';
import TimerPill from '@/components/TimerPill';
import TaskListItem from '@/components/TaskListItem';
import { saveActiveSession, clearActiveSession } from '@/lib/powersync';
import { useResumeSnapshot } from '@/lib/useResumeSnapshot';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { configureSessionAudioMode, watchSessionAppState, activateSessionKeepAwake, deactivateSessionKeepAwake, showSessionForegroundNotification, dismissSessionForegroundNotification } from '@/lib/backgroundAudio';
import { speakPartnerLine, stopPartnerVoice, getVoiceEnabled, setVoiceEnabled } from '@/lib/speech';
import { scheduleTimerAlarm, cancelTimerAlarm } from '@/lib/notifications';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import type { RoomHandle } from '@/lib/livekit';

const POLL_MS = 5000;
const HEARTBEAT_MS = 60_000;
const AUTO_FRAME_MS = 30_000; // docs/09 §3 supervisor ticker (vision-diff pass cadence)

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
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();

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
  const [micMuted, setMicMuted] = useState(false);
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
  const cameraRef = useRef<{ takePictureAsync: (o: Record<string, unknown>) => Promise<{ base64?: string }> } | null>(null);
  const liveHandleRef = useRef<RoomHandle | null>(null);
  const endedRef = useRef(false);
  // FR-3.10 reconnect UX pill (spec §3.1: "Reconnecting…" after media loss;
  // local task list + timers keep running meanwhile).
  const [reconnecting, setReconnecting] = useState(false);
  // FR-3.10 resume affordance: "Resume from step N?" after an app kill.
  const resume = useResumeSnapshot(id, tasks.map((x) => ({ taskOrder: x.taskOrder, status: x.status })));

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
  // cook hears Choply from the phone speaker (all 16 locales via OS TTS).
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
      setSession(s);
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
      Alert.alert(t('channel.couldNotPost'));
    } finally {
      setCtSending(false);
    }
  }, [id, ctText, ctSending]);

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
  // ticks, timer announcements and vision flags arrive over choply.control.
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
            if (type === 'subtitle' || type === 'choply.control:subtitle') {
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
                void scheduleTimerAlarm(tm.id, tm.label, tm.endsAt ?? new Date(Date.now() + 5 * 60000));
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
              // Fallback: any choply.control text frame → subtitle.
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
        if (res.exhausted && res.minutesRemaining !== -1 && !endedRef.current) {
          endedRef.current = true;
          Alert.alert(t('partner.minutesUsedUpTitle'), t('partner.minutesUsedUpBody'), [
            { text: t('common.ok'), onPress: () => router.replace('/(tabs)/home') },
          ]);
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

  const endSession = useCallback(() => {
    if (!id) return;
    Alert.alert(t('partner.endSessionTitle'), t('partner.endSessionBody'), [
      { text: t('partner.keepCooking'), style: 'cancel' },
      {
        text: t('partner.endSessionAction'),
        style: 'destructive',
        onPress: async () => {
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
              Alert.alert(
                t('partner.pantryDeductTitle'),
                t('partner.pantryDeductBody', { n: items.length }),
                [
                  { text: t('common.skip'), style: 'cancel', onPress: () => router.back() },
                  {
                    text: t('partner.deduct'),
                    onPress: () => {
                      void applyPantryDecrement(id).catch(() => undefined);
                      router.back();
                    },
                  },
                ],
              );
            }
          } catch (e) {
            Alert.alert(t('partner.couldNotEndSession'), e instanceof Error ? e.message : t('errors.unknown'));
          } finally {
            setEnding(false);
          }
        },
      },
    ]);
  }, [id]);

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
        Alert.alert(
          t('partner.allergenConfirmTitle'),
          t('partner.allergenConfirmBody', { items: (res.allergens ?? []).join(', ') }),
          [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('partner.confirmSwap'), onPress: () => void applyReplan(true) },
          ],
        );
        return;
      }
      setTasks(res.tasks);
      setSubtitle(res.announcement);
      setReplanVisible(false);
      setSubFrom('');
      setSubTo('');
    } catch (e) {
      Alert.alert(t('partner.replanFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [id, subFrom, subTo]);

  // FR-6.2: host a cook-together from the live session and share the code.
  const hostTogether = useCallback(async () => {
    if (!id) return;
    try {
      const res = await startCookTogether(id);
      Alert.alert(
        t('sharing.hostedTitle'),
        t('sharing.hostedBody', { code: res.joinCode }),
        [
          { text: t('common.ok'), style: 'cancel' },
          { text: t('sharing.openRoom'), onPress: () => router.push(`/cook-together/${res.id}`) },
        ],
      );
    } catch (e) {
      Alert.alert(t('sharing.hostFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [id]);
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
        Alert.alert(
          t('partner.nextStepTitle'),
          t('partner.nextStepAskFirst', { guess: res.guess }),
          [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('partner.addStep'), onPress: () => void suggestNextStep(true, note) },
          ],
        );
        return;
      }
      setSubtitle(res.guess);
      await refreshTasks();
    } catch (e) {
      Alert.alert(t('partner.replanFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [id]);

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
  // and foregrounded — silent unless off-path.
  useEffect(() => {
    if (!id || !session?.camera || session.state === 'ended' || !isLive) return;
    const iv = setInterval(() => {
      if (!checkingFrame && appActive) void runFrameCheck();
    }, AUTO_FRAME_MS);
    return () => clearInterval(iv);
  }, [id, session?.camera, session?.state, isLive, checkingFrame, runFrameCheck, appActive]);

  // A2 — continuous 1 FPS video publish. When the LiveKit room is active
  // the camera frames ride the data channel and Gemini Live does path-check
  // natively. When the room is degraded (Expo Go / no native module) we
  // fall back to the per-frame HTTP path at 1 FPS so vision_diff is still
  // triggered at every frame instead of every 45 s.
  useEffect(() => {
    if (!id || !session?.camera || session.state === 'ended') return;
    let cancelled = false;
    const publishLoop = async () => {
      while (!cancelled) {
        if (!appActiveRef.current) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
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
        await new Promise((r) => setTimeout(r, 1000));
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
      if (created.endsAt) void scheduleTimerAlarm(created.id, created.label, created.endsAt);
      setSubtitle(t('partner.timerSetSubtitle', { label: timerLabel.trim(), mins }));
      setTimerModalVisible(false);
      setTimerLabel('');
    } catch (e) {
      Alert.alert(t('partner.timerFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [id, timerLabel, timerMinutes]);

  if (error) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <Text style={{ color: theme.error }}>{error}</Text>
        <Pressable onPress={() => void load()}>
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('common.retry')}</Text>
        </Pressable>
      </View>
    );
  }

  if (!session) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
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
        contentContainerStyle={{ padding: 20, gap: 12 }}
        data={tasks}
        keyExtractor={(t) => `${t.taskOrder}`}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('partner.cookingPartner')}</Text>
            <Text style={{ color: theme.textSecondary }}>
              {session.state} · {session.servings ?? 4} {t('partner.servingsUnit')} · {session.language}
              {' · '}
              {unlimitedMinutes
                ? t('partner.unlimitedPartnerTime')
                : minutesRemaining !== null ? t('partner.minLeft', { n: Math.floor(minutesRemaining) }) : t('partner.minUsed', { n: session.minutesConsumed })}
              {isLive ? ` · ${t('partner.liveDot')}` : session.livekit ? ` · ${t('partner.connecting')}` : ''}
            </Text>

            {session.camera && cameraView ? (
              <View style={{ height: 140, borderRadius: 12, overflow: 'hidden', backgroundColor: theme.bg, borderWidth: 1, borderColor: isLive ? theme.ai : theme.border }}>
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

            {timers.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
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
              <View style={{ padding: 10, borderRadius: 12, backgroundColor: theme.warning }}>
                <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>
                  {t('partner.onlyNMinutesLeft', { n: minutesRemaining })}
                </Text>
              </View>
            ) : null}
            {allDone ? (
              <Pressable onPress={endSession} disabled={ending} style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.success }}>
                <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.allDoneFinish')}</Text>
              </Pressable>
            ) : null}
            {/* FR-3.10 reconnect pill — task list + timers below keep running locally */}
            {reconnecting ? (
              <View style={{ padding: 10, borderRadius: 12, backgroundColor: theme.warning }}>
                <Text style={{ color: theme.onPrimary, fontWeight: '600', textAlign: 'center' }}>{t('partner.reconnecting')}</Text>
              </View>
            ) : null}
            {/* FR-3.10 resume banner — "Resume from step N?" after an app kill */}
            {resume.showBanner ? (
              <Pressable
                onPress={resume.dismiss}
                accessibilityRole="button"
                accessibilityLabel={t('partner.resumeSession')}
                style={{ padding: 12, borderRadius: 12, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai }}
              >
                <Text style={{ color: theme.ai, fontWeight: '700' }}>{t('partner.resumeSession')}</Text>
                <Text style={{ color: theme.ai }}>{t('partner.stepSubtitle', { n: resume.stepN, label: '' })}</Text>
              </Pressable>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Pressable
                onPress={() => setTimerModalVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={t('partner.timerLabel')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>+ {t('partner.timerLabel')}</Text>
              </Pressable>
              <Pressable
                onPress={() => setReplanVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={t('partner.swapIngredient')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('partner.swapIngredient')}</Text>
              </Pressable>
              {/* FR-3.6 own-recipe intelligence: guess the next step when improvising */}
              <Pressable
                onPress={() => void suggestNextStep()}
                accessibilityRole="button"
                accessibilityLabel={t('partner.suggestNext')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('partner.suggestNext')}</Text>
              </Pressable>
              <Pressable
                onPress={() => void runFrameCheck()}
                disabled={checkingFrame}
                accessibilityRole="button"
                accessibilityLabel={checkingFrame ? t('partner.checking') : t('partner.checkMyPan')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>{checkingFrame ? t('partner.checking') : t('partner.checkMyPan')}</Text>
              </Pressable>
              {/* FR-6.2: host a cook-together room from the live session */}
              <Pressable
                onPress={() => void hostTogether()}
                accessibilityRole="button"
                accessibilityLabel={t('sharing.hostTogether')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('sharing.hostTogether')}</Text>
              </Pressable>
              <Pressable
                onPress={toggleVoice}
                accessibilityRole="switch"
                accessibilityState={{ checked: voiceOn }}
                accessibilityLabel={voiceOn ? t('partner.voiceOn') : t('partner.voiceOff')}
                style={[styles.chip, { backgroundColor: theme.aiSoft, borderColor: theme.ai }]}
              >
                <Text style={{ color: theme.ai, fontWeight: '600' }}>
                  {voiceOn ? `🔊 ${t('partner.voiceLabel')}` : `🔇 ${t('partner.voiceLabel')}`}
                </Text>
              </Pressable>
            </View>

            <Text style={{ fontWeight: '600', color: theme.text }}>{t('partner.sessionTasks')}</Text>
          </View>
        }
        ListEmptyComponent={<Text style={{ color: theme.textSecondary }}>{t('partner.noTasksYet')}</Text>}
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
          <View style={{ gap: 10, marginTop: 10, marginBottom: 90 }}>
            {ctSupported ? (
              <View style={{ gap: 8, padding: 14, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
                <Text style={{ fontWeight: '700', color: theme.text }}>{t('sharing.cookTogether')}</Text>
                {ctMessages.length === 0 ? (
                  <Text style={{ color: theme.textSecondary }}>{t('channel.noPosts')}</Text>
                ) : (
                  ctMessages.slice(-20).map((m) => (
                    <View key={m.id} style={{ gap: 2 }}>
                      <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: '600' }}>{m.senderName}</Text>
                      <Text style={{ color: theme.text }}>{m.body}</Text>
                    </View>
                  ))
                )}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    value={ctText}
                    onChangeText={setCtText}
                    placeholder={t('channel.composerPlaceholder')}
                    placeholderTextColor={theme.textSecondary}
                    onSubmitEditing={() => void sendCtChat()}
                    style={{ flex: 1, backgroundColor: theme.surfaceMuted, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, color: theme.text }}
                  />
                  <Pressable onPress={() => void sendCtChat()} disabled={ctSending} style={{ justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, backgroundColor: theme.ai }}>
                    {ctSending ? <ActivityIndicator size="small" color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('channel.post')}</Text>}
                  </Pressable>
                </View>
              </View>
            ) : null}
            {/* FR-3.2 mic mute — keeps the AI talking + subtitles on, stops
                the cook's voice reaching the model. */}
            <Pressable
              onPress={() => void toggleMic()}
              accessibilityRole="button"
              accessibilityState={{ selected: micMuted }}
              accessibilityLabel={micMuted ? t('partner.unmuteMic') : t('partner.muteMic')}
              style={[
                styles.chip,
                {
                  backgroundColor: micMuted ? theme.error : theme.aiSoft,
                  borderColor: micMuted ? theme.error : theme.ai,
                  flexDirection: 'row', alignItems: 'center', gap: 6,
                },
              ]}
            >
              <Text style={{ fontSize: 15 }}>{micMuted ? '🔇' : '🎙️'}</Text>
              <Text style={{ color: micMuted ? theme.onPrimary : theme.text, fontWeight: '700', fontSize: 13 }}>
                {micMuted ? t('partner.unmuteMic') : t('partner.muteMic')}
              </Text>
            </Pressable>
            {/* P2-32: End Recipe sits in a FIXED trailing slot in saffron (the
                brand primary), not in the destructive red where it read as a
                delete action and moved with the rest of the control row. The
                action is still destructive, so the label carries that meaning. */}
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
                paddingVertical: 14,
                paddingHorizontal: 20,
                borderRadius: 999,
                alignItems: 'center',
                backgroundColor: theme.primary,
                opacity: ending ? 0.7 : 1,
              }}
            >
              {ending ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.endRecipe')}</Text>}
            </Pressable>
          </View>
        }
      />

      {/* FR-3.2 live subtitles */}
      <SubtitleOverlay text={subtitle} />

      {/* Type-instead-of-speak composer */}
      <View style={{ position: 'absolute', left: 12, right: 12, bottom: 16, flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={typedText}
          onChangeText={setTypedText}
          placeholder={t('partner.askOrType')}
          placeholderTextColor={theme.textSecondary}
          onSubmitEditing={() => void sendTyped()}
          style={{ flex: 1, backgroundColor: theme.surfaceMuted, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10, color: theme.text }}
        />
        <Pressable onPress={() => void sendTyped()} disabled={thinking} style={{ justifyContent: 'center', paddingHorizontal: 16, borderRadius: 999, backgroundColor: theme.ai }}>
          {thinking ? <ActivityIndicator size="small" color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.send')}</Text>}
        </Pressable>
      </View>

      {/* Substitution sheet (FR-3.5) */}
      <Modal visible={replanVisible} transparent animationType="slide" onRequestClose={() => setReplanVisible(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
          <View style={{ backgroundColor: theme.surface, padding: 20, borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 10 }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>{t('partner.swapTitle')}</Text>
            <Text style={{ color: theme.textSecondary }}>{t('partner.swapBody')}</Text>
            <TextInput placeholder={t('partner.iUsed')} placeholderTextColor={theme.textSecondary} value={subFrom} onChangeText={setSubFrom} style={[sheetInput, { backgroundColor: theme.surfaceMuted, color: theme.text }]} />
            <TextInput placeholder={t('partner.insteadOf')} placeholderTextColor={theme.textSecondary} value={subTo} onChangeText={setSubTo} style={[sheetInput, { backgroundColor: theme.surfaceMuted, color: theme.text }]} />
            <Pressable onPress={() => void applyReplan()} style={{ backgroundColor: theme.ai, borderRadius: 12, padding: 14, alignItems: 'center' }}>
              <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.replanRemaining')}</Text>
            </Pressable>
            <Pressable onPress={() => setReplanVisible(false)} style={{ padding: 8, alignItems: 'center' }}>
              <Text style={{ color: theme.textSecondary }}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* FR-3.11 summary card — what was cooked, substitutions, duration, and a
          rating control. Rendered over the session so the cook reads it before
          navigating away. Carries the FR-3.13 "AI can make mistakes" line. */}
      <Modal visible={summaryCard !== null} transparent animationType="slide" onRequestClose={() => setSummaryCard(null)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
          <View style={{ backgroundColor: theme.surface, padding: 20, borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 12 }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>{t('partner.summary')}</Text>
            {summaryCard ? (
              <>
                <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>
                  {summaryCard.cookedTitle ?? t('memory.cookedDish')}
                </Text>
                <Text style={{ color: theme.textSecondary }}>
                  {`${t('partner.duration')}: ${summaryCard.duration} min · ${summaryCard.tasksCompleted}/${summaryCard.tasksTotal} ${t('partner.sessionTasks').toLowerCase()}`}
                </Text>
                {summaryCard.substitutions.filter(Boolean).length > 0 ? (
                  <View style={{ gap: 4 }}>
                    <Text style={{ color: theme.textSecondary, fontWeight: '600', fontSize: 12 }}>{t('partner.substitutions')}</Text>
                    {summaryCard.substitutions.filter(Boolean).map((sub, i) => (
                      <Text key={`${i}`} style={{ color: theme.text }}>
                        {sub!.fromIngredient} → {sub!.toIngredient}
                      </Text>
                    ))}
                  </View>
                ) : null}
                <View style={{ gap: 6 }}>
                  <Text style={{ color: theme.textSecondary, fontWeight: '600', fontSize: 12 }}>{t('partner.rateSession')}</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <Pressable
                        key={n}
                        onPress={() => setSummaryCard({ ...summaryCard, rating: n })}
                        accessibilityRole="button"
                        accessibilityLabel={`${n}`}
                        style={{
                          width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
                          backgroundColor: (summaryCard.rating ?? 0) >= n ? theme.primary : theme.surfaceMuted,
                        }}
                      >
                        <Text style={{ color: (summaryCard.rating ?? 0) >= n ? theme.onPrimary : theme.text, fontWeight: '700' }}>{n}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
                {summaryDisclaimer ? (
                  <Text style={{ color: theme.textSecondary, fontSize: 12, fontStyle: 'italic' }}>{summaryDisclaimer}</Text>
                ) : null}
              </>
            ) : null}
            <Pressable
              onPress={() => {
                const card = summaryCard;
                setSummaryCard(null);
                if (card?.rating) void rateSession(id, card.rating);
                router.back();
              }}
              style={{ backgroundColor: theme.primary, borderRadius: 12, padding: 14, alignItems: 'center' }}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.done')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Timer sheet */}
      <Modal visible={timerModalVisible} transparent animationType="slide" onRequestClose={() => setTimerModalVisible(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }}>
          <View style={{ backgroundColor: theme.surface, padding: 20, borderTopLeftRadius: 20, borderTopRightRadius: 20, gap: 10 }}>
            <Text style={{ color: theme.text, fontSize: 18, fontWeight: '700' }}>{t('partner.timerSheetTitle')}</Text>
            <TextInput placeholder={t('partner.timerLabelPlaceholder')} placeholderTextColor={theme.textSecondary} value={timerLabel} onChangeText={setTimerLabel} style={[sheetInput, { backgroundColor: theme.surfaceMuted, color: theme.text }]} />
            <TextInput placeholder={t('partner.minutes')} placeholderTextColor={theme.textSecondary} value={timerMinutes} onChangeText={setTimerMinutes} keyboardType="decimal-pad" style={[sheetInput, { backgroundColor: theme.surfaceMuted, color: theme.text }]} />
            <Pressable onPress={() => void addTimer()} style={{ backgroundColor: theme.ai, borderRadius: 12, padding: 14, alignItems: 'center' }}>
              <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.startTimer')}</Text>
            </Pressable>
            <Pressable onPress={() => setTimerModalVisible(false)} style={{ padding: 8, alignItems: 'center' }}>
              <Text style={{ color: theme.textSecondary }}>{t('common.cancel')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = {
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    // background + borderColor are applied at render time using theme.aiSoft
    // / theme.ai so the dark/light variants land correctly.
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'transparent',
  },
};

const sheetInput = {
  // backgroundColor + color are overridden at render time using theme tokens
  // so the same screen works in both light and dark modes.
  backgroundColor: 'transparent',
  borderRadius: 12,
  paddingHorizontal: 14,
  paddingVertical: 12,
  color: 'transparent',
};
