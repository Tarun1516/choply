// Voice note → recipe (FR-1.6). "Paper & Ink": the recorder is one material at
// a time — a hairline plate when idle, a solid ink disc while it listens — so
// the state is readable without a hue. One filled plate on the screen: Turn
// into recipe.
import React, { useState } from 'react';
import { View, StyleSheet, Image } from 'react-native';
import { router } from 'expo-router';
import { useAudioRecorder, RecordingPresets, requestRecordingPermissionsAsync } from 'expo-audio';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { Screen, Meta } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { recipeFromVoice } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import Reveal from '@/lib/motion/Reveal';
import { Illustrations } from '@/lib/illustrations';

export default function VoiceRecipeScreen() {
  const theme = useTheme();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [recordedUri, setRecordedUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    setNote(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) { setError('Microphone permission is required to record a voice note.'); return; }
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch (e) { setError(errorMessage(e)); }
  };

  const stop = async () => {
    try {
      await recorder.stop();
      setRecording(false);
      setRecordedUri(recorder.uri ?? null);
    } catch (e) { setError(errorMessage(e)); setRecording(false); }
  };

  const convert = async () => {
    if (!recordedUri) return;
    setBusy(true);
    setError(null);
    try {
      const result = await recipeFromVoice(recordedUri);
      setNote(result.recipeId ? 'Recipe created from your note.' : 'Voice note sent for extraction.');
      if (result.recipeId) router.replace(`/recipe/${result.recipeId}`);
      else if (result.importId) router.replace('/imports'); // review on the Imports screen (FR-1.3)
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">Voice note</AppText>
          <Meta>Say your ingredients and method — Choply writes them down</Meta>
        </View>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}
      {note ? (
        <View style={[styles.note, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
          <Icon name="circle-check" size={14} color={theme.text} />
          <AppText tone="secondary" variant="caption" style={styles.noteText}>{note}</AppText>
        </View>
      ) : null}

      <Reveal index={1}>
        <View style={styles.recorder}>
          {!recording && !recordedUri ? (
            <Image
              source={Illustrations.voiceRecipe}
              style={styles.hero}
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
          ) : null}
          {/* Idle is a hairline plate; listening is a block of ink. */}
          <View
            style={[
              styles.mic,
              recording
                ? { backgroundColor: theme.ink, borderColor: theme.ink }
                : { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Icon
              name={recording ? 'mic' : 'mic-off'}
              size={32}
              color={recording ? theme.onInverseSurface : theme.textSecondary}
            />
          </View>
          <AppText style={[typeScale.titleMedium, { color: theme.text }]}>
            {recording ? 'Listening…' : recordedUri ? 'Recording ready' : 'Ready when you are'}
          </AppText>
          <Button
            label={recording ? 'Stop' : recordedUri ? 'Record again' : 'Start recording'}
            variant={recording ? 'support' : 'outline'}
            onPress={recording ? stop : start}
          />
        </View>
      </Reveal>

      {recordedUri ? (
        <Reveal index={2}>
          <Card>
            <Meta>Your recording will be transcribed and turned into a recipe draft.</Meta>
          </Card>
        </Reveal>
      ) : null}

      {/* The screen's one filled plate. */}
      <Button
        label={busy ? 'Converting…' : 'Turn into recipe'}
        variant="action"
        loading={busy}
        disabled={!recordedUri}
        onPress={convert}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[2] },
  recorder: { alignItems: 'center', gap: spacing[3], paddingVertical: spacing[5] },
  hero: { width: 220, height: 220 },
  mic: { width: 88, height: 88, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  noteText: { flex: 1 },
});
