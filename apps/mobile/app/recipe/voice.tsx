import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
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
    <Screen>
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">Voice note</AppText>
        <Meta>Say your ingredients and method — Choply writes them down</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}
      {note ? (
        <View style={[styles.note, { backgroundColor: theme.successSoft }]}>
          <Icon name="circle-check" size={16} color={theme.success} />
          <AppText tone="secondary" variant="caption">{note}</AppText>
        </View>
      ) : null}

      <View style={styles.recorder}>
        <View style={[styles.mic, { backgroundColor: recording ? theme.ai : theme.surface, borderColor: recording ? theme.ai : theme.border }]}>
          <Icon name={recording ? 'mic' : 'mic-off'} size={32} color={recording ? theme.onAi : theme.textSecondary} />
        </View>
        <AppText variant="titleMedium">
          {recording ? 'Listening…' : recordedUri ? 'Recording ready' : 'Ready when you are'}
        </AppText>
        <Button
          label={recording ? 'Stop' : recordedUri ? 'Record again' : 'Start recording'}
          variant={recording ? 'danger' : 'ink'}
          small
          onPress={recording ? stop : start}
        />
      </View>

      {recordedUri ? (
        <Card>
          <Meta>Your recording will be transcribed and turned into a recipe draft.</Meta>
        </Card>
      ) : null}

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
  heading: { gap: 8 },
  recorder: { alignItems: 'center', gap: 12, paddingVertical: 20 },
  mic: { width: 88, height: 88, borderRadius: 44, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10 },
});
