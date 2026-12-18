// NF1 — "Cook with the video" (new_features.md): the imported recipe's
// reference video plays IN SYNC with the user's actual task progress. The
// active task's step seeks the video to that step's referenceTimestampS; a
// replay button re-watches just the current step. Telemetry rides
// POST /partner/sessions/:id/video-events (server gates the entitlement —
// a 402 here simply means the button stays quiet).
//
// Playback is expo-video (expo-av is deprecated and its native module fails to
// load on RN 0.86 — `UnsatisfiedLinkError` in libexpo-av.so at app start).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEvent } from 'expo';
import { fetchRecipe, reportVideoSync } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';

interface SyncedStep {
  stepOrder: number;
  text: string;
  timerMinutes?: number | null;
  referenceTimestampS?: number | null;
  mediaUrl?: string | null;
}

interface Props {
  sessionId: string;
  recipeId: string;
  /** taskOrder→stepRef of the ACTIVE task (null = none active). */
  currentStepRef: number | null;
}

export default function SyncedRecipeVideo({ sessionId, recipeId, currentStepRef }: Props) {
  const theme = useTheme();
  const [steps, setSteps] = useState<SyncedStep[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const announced = useRef(false);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await fetchRecipe(recipeId);
        if (!alive) return;
        const stepsIn = ((r as unknown as { steps?: SyncedStep[] }).steps ?? []);
        setSteps(stepsIn.filter((s) => s.referenceTimestampS != null || s.mediaUrl));
      } catch {
        if (alive) setLoadFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [recipeId]);

  const activeStep = currentStepRef != null ? steps.find((s) => s.stepOrder === currentStepRef) : null;
  const mediaUrl = activeStep?.mediaUrl
    ?? steps.find((s) => s.mediaUrl)?.mediaUrl
    ?? null;

  // One player for the component's lifetime; the source is swapped in place so
  // the view (and its position) survives a step change on the same clip.
  const player = useVideoPlayer(mediaUrl, (p) => {
    p.loop = false;
  });

  useEffect(() => {
    if (!player) return;
    if (mediaUrl) void player.replaceAsync(mediaUrl);
    else player.pause();
  }, [player, mediaUrl]);

  // A player that cannot load the source must not leave the screen on a black
  // box: fall back to the step text like the no-video case.
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  if (status === 'error' && !loadFailed) setLoadFailed(true);

  // NF1 core behavior: task changes → the video seeks to that step's moment.
  useEffect(() => {
    if (currentStepRef == null || steps.length === 0 || !player) return;
    const step = steps.find((s) => s.stepOrder === currentStepRef) ?? null;
    const seekTo = step?.referenceTimestampS;
    if (seekTo != null) {
      player.currentTime = seekTo;
      player.play();
    }
  }, [currentStepRef, steps, player]);

  // Announce telemetry once, as soon as the clip is actually playable.
  useEffect(() => {
    if (announced.current || status !== 'readyToPlay') return;
    announced.current = true;
    void reportVideoSync(sessionId, recipeId).catch(() => undefined);
    track(ANALYTICS_EVENTS.videoSyncUsed, { recipeId });
  }, [status, sessionId, recipeId]);

  const replayStep = useCallback(() => {
    if (currentStepRef == null || !player) return;
    const step = steps.find((s) => s.stepOrder === currentStepRef);
    if (step?.referenceTimestampS != null) {
      player.currentTime = step.referenceTimestampS;
      player.play();
    }
    void reportVideoSync(sessionId, recipeId, currentStepRef).catch(() => undefined);
    track(ANALYTICS_EVENTS.stepReplayed, { recipeId, stepOrder: currentStepRef });
  }, [currentStepRef, steps, sessionId, recipeId, player]);

  if (loadFailed || steps.length === 0) return null;

  return (
    <View style={{ borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: theme.ai, backgroundColor: theme.aiSoft, gap: 8 }}>
      {mediaUrl ? (
        <VideoView
          player={player}
          nativeControls
          contentFit="contain"
          style={{ width: '100%', height: 200, backgroundColor: '#000000' }}
        />
      ) : (
        <View style={{ padding: 16, alignItems: 'center' }}>
          <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>
            {activeStep?.text ?? t('partner.cookingPartner')}
          </AppText>
        </View>
      )}
      <Pressable
        onPress={replayStep}
        disabled={currentStepRef == null}
        accessibilityRole="button"
        accessibilityLabel={t('nf.videoSyncReplay')}
        style={{ padding: 12, alignItems: 'center', minHeight: 44, justifyContent: 'center', backgroundColor: theme.ai }}
      >
        <AppText style={{ color: theme.onFilled, ...typeScale.captionStrong }}>{t('nf.videoSyncReplay')}</AppText>
      </Pressable>
    </View>
  );
}
