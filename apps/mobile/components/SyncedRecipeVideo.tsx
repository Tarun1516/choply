// NF1 — "Cook with the video" (new_features.md): the imported recipe's
// reference video plays IN SYNC with the user's actual task progress. The
// active task's step seeks the video to that step's referenceTimestampS; a
// replay button re-watches just the current step. Telemetry rides
// POST /partner/sessions/:id/video-events (server gates the entitlement —
// a 402 here simply means the button stays quiet).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Video, ResizeMode, type AVPlaybackStatus } from 'expo-av';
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
  const videoRef = useRef<Video>(null);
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

  // NF1 core behavior: task changes → the video seeks to that step's moment.
  useEffect(() => {
    if (currentStepRef == null || steps.length === 0) return;
    const step = steps.find((s) => s.stepOrder === currentStepRef) ?? null;
    const seekTo = step?.referenceTimestampS;
    if (seekTo != null) {
      void videoRef.current?.setPositionAsync(seekTo * 1000);
      void videoRef.current?.playAsync().catch(() => undefined);
    }
  }, [currentStepRef, steps]);

  const replayStep = useCallback(() => {
    if (currentStepRef == null) return;
    const step = steps.find((s) => s.stepOrder === currentStepRef);
    if (step?.referenceTimestampS != null) {
      void videoRef.current?.setPositionAsync(step.referenceTimestampS * 1000);
      void videoRef.current?.playAsync().catch(() => undefined);
    }
    void reportVideoSync(sessionId, recipeId, currentStepRef).catch(() => undefined);
    track(ANALYTICS_EVENTS.stepReplayed, { recipeId, stepOrder: currentStepRef });
  }, [currentStepRef, steps, sessionId, recipeId]);

  const activeStep = currentStepRef != null ? steps.find((s) => s.stepOrder === currentStepRef) : null;
  const videoSource = activeStep?.mediaUrl
    ? { uri: activeStep.mediaUrl }
    : steps.find((s) => s.mediaUrl)?.mediaUrl
      ? { uri: steps.find((s) => s.mediaUrl)!.mediaUrl! }
      : null;

  const onStatus = (status: AVPlaybackStatus) => {
    if (!announced.current && status.isLoaded) {
      announced.current = true;
      void reportVideoSync(sessionId, recipeId).catch(() => undefined);
      track(ANALYTICS_EVENTS.videoSyncUsed, { recipeId });
    }
  };

  if (loadFailed || steps.length === 0) return null;

  return (
    <View style={{ borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: theme.ai, backgroundColor: theme.aiSoft, gap: 8 }}>
      {videoSource ? (
        <Video
          ref={videoRef}
          source={videoSource}
          useNativeControls
          resizeMode={ResizeMode.CONTAIN}
          style={{ width: '100%', height: 200, backgroundColor: '#0C0A09' }}
          onPlaybackStatusUpdate={onStatus}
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
        <AppText style={{ color: theme.onAi, ...typeScale.captionStrong }}>{t('nf.videoSyncReplay')}</AppText>
      </Pressable>
    </View>
  );
}
