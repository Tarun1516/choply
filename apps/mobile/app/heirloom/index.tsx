// NF2 — heirloom capture, "Grandma mode" (new_features.md): record a loved one
// cooking, keep the structured recipe + the original audio forever.
// Recording uses expo-av's shared Audio.Recording (same session shape the
// voice-note flow already relies on); processing status polls the server.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Pressable, ScrollView, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import { Audio } from 'expo-av';
import {
  listHeirlooms, createHeirloom, uploadHeirloomAudio, fetchHeirloom, confirmHeirloom,
  reprocessHeirloom, deleteHeirloom, type HeirloomRecording,
} from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';

export default function HeirloomScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<HeirloomRecording[]>([]);
  const [language, setLanguage] = useState('hi');
  const [recording, setRecording] = useState<Audio.Recording | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listHeirlooms();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [load]);

  const startRecording = async () => {
    try {
      setBusy(true);
      const perm = await Audio.requestPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('common.error'), 'Microphone permission needed');
        return;
      }
      await Audio.setAudioModeAsync({ allowsRecordingIOS: true, playsInSilentModeIOS: true });
      const { recording: rec } = await Audio.Recording.createAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
      setRecording(rec);
    } finally {
      setBusy(false);
    }
  };

  const stopAndUpload = async () => {
    if (!recording) return;
    try {
      setBusy(true);
      await recording.stopAndUnloadAsync();
      const uri = recording.getURI();
      setRecording(null);
      if (!uri) return;
      const durationSec = Math.max(30, Math.round((Date.now() - (recording._finalDurationMillis ?? 30_000)) / 1000));
      const created = await createHeirloom({ language, durationSec: Math.min(900, durationSec) });
      track(ANALYTICS_EVENTS.heirloomRecorded, { language, durationSec: Math.min(900, durationSec) });
      await uploadHeirloomAudio(created.id, uri);
      await load();
      // Poll until the pipeline lands (ready|failed) or 5 minutes pass.
      if (pollRef.current) clearInterval(pollRef.current);
      pollRef.current = setInterval(() => {
        void (async () => {
          const row = await fetchHeirloom(created.id).catch(() => null);
          if (row && (row.status === 'ready' || row.status === 'failed')) {
            if (pollRef.current) clearInterval(pollRef.current);
            await load();
          }
        })();
      }, 5000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (msg.includes('402') || msg.toLowerCase().includes('plan')) router.push('/settings/billing');
      else Alert.alert(t('common.error'), msg || 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (row: HeirloomRecording) => {
    if (!row.draft) return;
    try {
      const res = await confirmHeirloom(row.id, {
        title: row.draft.title ?? row.title ?? t('nf.heirloomTitle'),
        body: row.draft as Record<string, unknown>,
        language: row.language,
        servings: row.draft.servings ?? undefined,
      });
      track(ANALYTICS_EVENTS.heirloomRecipeCreated, { language: row.language });
      Alert.alert(t('nf.heirloomSaved'), '', [
        { text: t('common.view'), onPress: () => router.push(`/recipe/${res.recipeId}`) },
        { text: 'OK' },
      ]);
      await load();
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : 'Could not save');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.display, color: theme.text }}>{t('nf.heirloomTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.heirloomSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      <View style={{ padding: 20, borderRadius: 16, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai, alignItems: 'center', gap: 12 }}>
        <TextInput
          value={language}
          onChangeText={setLanguage}
          placeholder={t('nf.heirloomLanguage')}
          placeholderTextColor={theme.textSecondary}
          style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surface, color: theme.text, alignSelf: 'stretch', textAlign: 'center' }}
        />
        <Pressable
          onPress={() => void (recording ? stopAndUpload() : startRecording())}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={recording ? t('nf.heirloomStop') : t('nf.heirloomRecord')}
          style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: recording ? theme.error : theme.primary, alignItems: 'center', justifyContent: 'center' }}
        >
          <AppText style={{ color: theme.onPrimary, ...typeScale.body }}>{recording ? '■' : '●'}</AppText>
        </Pressable>
        <AppText style={{ ...typeScale.body, color: recording ? theme.error : theme.textSecondary }}>
          {recording ? t('nf.heirloomStop') : t('nf.heirloomRecord')}
        </AppText>
      </View>

      {rows.map((r) => (
        <View key={r.id} style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ ...typeScale.body, color: theme.text }}>{r.title ?? t('nf.heirloomTitle')}</AppText>
            <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>{r.language.toUpperCase()}</AppText>
          </View>
          <AppText style={{ ...typeScale.caption, color: r.status === 'failed' ? theme.error : theme.ai }}>
            {r.status === 'ready' ? t('nf.heirloomReady') : r.status === 'failed' ? t('nf.heirloomFailed') : t('nf.heirloomProcessing')}
          </AppText>
          {r.status === 'failed' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <Pressable onPress={() => void reprocessHeirloom(r.id).then(load)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
                <AppText style={{ color: theme.ai }}>{t('nf.heirloomRetry')}</AppText>
              </Pressable>
              <Pressable
                onPress={() => Alert.alert(t('nf.deleteHeirloomTitle'), t('nf.deleteHeirloomBody'), [
                  { text: t('common.cancel'), style: 'cancel' },
                  { text: t('common.delete'), style: 'destructive', onPress: () => void deleteHeirloom(r.id).then(load).catch((e) => Alert.alert(t('nf.deleteHeirloomTitle'), e instanceof Error ? e.message : 'Unknown')) },
                ])}
                accessibilityRole="button"
                accessibilityLabel={t('nf.deleteHeirloom')}
                style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' }}
              >
                <Icon name="x" size={16} color={theme.error} />
              </Pressable>
            </View>
          ) : null}
          {r.status === 'ready' ? (
            <Pressable
              onPress={() => Alert.alert(t('nf.deleteHeirloomTitle'), t('nf.deleteHeirloomBody'), [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('common.delete'), style: 'destructive', onPress: () => void deleteHeirloom(r.id).then(load).catch((e) => Alert.alert(t('nf.deleteHeirloomTitle'), e instanceof Error ? e.message : 'Unknown')) },
              ])}
              accessibilityRole="button"
              accessibilityLabel={t('nf.deleteHeirloom')}
              style={{ alignSelf: 'flex-start', paddingVertical: 8 }}
            >
              <AppText style={{ color: theme.error, ...typeScale.caption }}>{t('nf.deleteHeirloom')}</AppText>
            </Pressable>
          ) : null}
          {r.status === 'ready' && r.draft ? (
            <>
              {r.draft.ingredients?.length ? (
                <AppText style={{ ...typeScale.body, color: theme.textSecondary }} numberOfLines={2}>
                  {r.draft.ingredients.map((i) => i.name).filter(Boolean).join(', ')}
                </AppText>
              ) : null}
              <Pressable onPress={() => void confirm(r)} accessibilityRole="button" style={{ padding: 12, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
                <AppText style={{ color: theme.onPrimary }}>{t('nf.heirloomConfirm')}</AppText>
              </Pressable>
            </>
          ) : null}
          {r.recipeId ? (
            <Pressable onPress={() => router.push(`/recipe/${r.recipeId}`)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="check" size={14} color={theme.success} />
                <AppText style={{ color: theme.success }}>{t('nf.heirloomSaved')}</AppText>
              </View>
            </Pressable>
          ) : null}
        </View>
      ))}

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}
    </ScrollView>
  );
}
