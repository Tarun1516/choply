// NF2 — heirloom capture, "Grandma mode" (new_features.md): record a loved one
// cooking, keep the structured recipe + the original audio forever.
// Recording uses expo-audio, the same recorder the voice-note flow relies on
// (expo-av's native module no longer loads on RN 0.86); processing status polls
// the server.
//
// Presentation: this screen is one instrument and one archive. The instrument is
// a single 96pt ink disc — the largest touch target in the app, because it is
// used by someone holding a phone at arm's length — and the archive below is
// ruled rows where each recording states its pipeline as icon + word.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import { useAudioRecorder, RecordingPresets, requestRecordingPermissionsAsync } from 'expo-audio';
import {
  listHeirlooms, createHeirloom, uploadHeirloomAudio, fetchHeirloom, confirmHeirloom,
  reprocessHeirloom, deleteHeirloom, type HeirloomRecording,
} from '@/lib/endpoints';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

export default function HeirloomScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<HeirloomRecording[]>([]);
  const [language, setLanguage] = useState('hi');
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const startedAtRef = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listHeirlooms();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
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
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('common.error'), 'Microphone permission needed');
        return;
      }
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAtRef.current = Date.now();
      setRecording(true);
    } finally {
      setBusy(false);
    }
  };

  const stopAndUpload = async () => {
    if (!recording) return;
    try {
      setBusy(true);
      await recorder.stop();
      const uri = recorder.uri;
      const elapsedMs = startedAtRef.current ? Date.now() - startedAtRef.current : 0;
      startedAtRef.current = null;
      setRecording(false);
      if (!uri) return;
      const durationSec = Math.max(30, Math.round(elapsedMs / 1000));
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

  const remove = (row: HeirloomRecording) => Alert.alert(t('nf.deleteHeirloomTitle'), t('nf.deleteHeirloomBody'), [
    { text: t('common.cancel'), style: 'cancel' },
    { text: t('common.delete'), style: 'destructive', onPress: () => void deleteHeirloom(row.id).then(load).catch((e) => Alert.alert(t('nf.deleteHeirloomTitle'), e instanceof Error ? e.message : 'Unknown')) },
  ]);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.heirloomTitle')}</AppText>
            <Meta>{t('nf.heirloomSubtitle')}</Meta>
          </View>
          <MotionPressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.done')}
            style={styles.done}
          >
            <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.done')}</AppText>
          </MotionPressable>
        </View>
      </Reveal>

      {/* ── The instrument ──────────────────────────────────────────────── */}
      <Reveal index={1}>
        <Card level={2} style={styles.instrument}>
          <Input
            value={language}
            onChangeText={setLanguage}
            placeholder={t('nf.heirloomLanguage')}
            accessibilityLabel={t('nf.heirloomLanguage')}
            autoCapitalize="none"
            style={styles.languageField}
          />
          <View style={styles.recWrap}>
            {recording ? (
              <View pointerEvents="none" style={[styles.recRing, { borderColor: theme.ink }]} />
            ) : null}
            <MotionPressable
              onPress={() => void (recording ? stopAndUpload() : startRecording())}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={recording ? t('nf.heirloomStop') : t('nf.heirloomRecord')}
              accessibilityState={{ busy }}
              style={[styles.rec, { backgroundColor: theme.ink }]}
            >
              <Icon name={recording ? 'square' : 'mic'} size={32} color={theme.onInverseSurface} />
            </MotionPressable>
          </View>
          <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>
            {recording ? t('nf.heirloomStop') : t('nf.heirloomRecord')}
          </AppText>
          <Meta>{t('nf.heirloomLanguage')}</Meta>
        </Card>
      </Reveal>

      {/* ── The archive ─────────────────────────────────────────────────── */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={`${rows.length}`} />
          {loading ? (
            <View
              style={styles.skeleton}
              accessibilityRole="progressbar"
              accessibilityLabel={t('common.loadingContent')}
              accessibilityState={{ busy: true }}
            >
              {[0, 1].map((i) => (
                <Skeleton key={i} height={96} radius={radius.card} />
              ))}
            </View>
          ) : rows.length === 0 ? (
            <EmptyState
              icon="mic"
              title={t('nf.heirloomTitle')}
              body={t('nf.heirloomSubtitle')}
              actionLabel={t('nf.heirloomRecord')}
              onAction={() => void startRecording()}
            />
          ) : (
            <Card padded={false}>
              {rows.map((r, i) => (
                <View
                  key={r.id}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={styles.rowHead}>
                    <View style={styles.rowCopy}>
                      <AppText style={[typeScale.titleMedium, { color: theme.text }]} numberOfLines={2}>
                        {r.title ?? t('nf.heirloomTitle')}
                      </AppText>
                      <Meta>{r.language.toUpperCase()}</Meta>
                    </View>
                    <StatusPill
                      icon={r.status === 'ready' ? 'circle-check' : r.status === 'failed' ? 'octagon-alert' : 'loader-2'}
                      label={r.status === 'ready' ? t('nf.heirloomReady') : r.status === 'failed' ? t('nf.heirloomFailed') : t('nf.heirloomProcessing')}
                      tone={r.status === 'ready' ? 'ok' : r.status === 'failed' ? 'bad' : 'ai'}
                    />
                  </View>

                  {r.draft?.ingredients?.length ? (
                    <AppText style={[typeScale.body, { color: theme.textSecondary }]} numberOfLines={2}>
                      {r.draft.ingredients.map((ing) => ing.name).filter(Boolean).join(', ')}
                    </AppText>
                  ) : null}

                  <View style={styles.rowActions}>
                    {r.status === 'ready' && r.draft ? (
                      <Button
                        label={t('nf.heirloomConfirm')}
                        onPress={() => void confirm(r)}
                        small
                      />
                    ) : null}
                    {r.status === 'failed' ? (
                      <>
                        <Button
                          label={t('nf.heirloomRetry')}
                          variant="support"
                          small
                          onPress={() => void reprocessHeirloom(r.id).then(load)}
                        />
                        <Button
                          label={t('nf.deleteHeirloom')}
                          variant="quiet"
                          small
                          onPress={() => remove(r)}
                        />
                      </>
                    ) : null}
                    {r.recipeId ? (
                      <MotionPressable
                        onPress={() => router.push(`/recipe/${r.recipeId}`)}
                        accessibilityRole="button"
                        accessibilityLabel={t('nf.heirloomSaved')}
                        style={styles.savedLink}
                      >
                        <Icon name="check" size={14} color={theme.text} />
                        <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('nf.heirloomSaved')}</AppText>
                      </MotionPressable>
                    ) : null}
                    {r.status === 'ready' ? (
                      <MotionPressable
                        onPress={() => remove(r)}
                        accessibilityRole="button"
                        accessibilityLabel={t('nf.deleteHeirloom')}
                        style={styles.savedLink}
                      >
                        <AppText style={[typeScale.caption, { color: theme.error }]}>{t('nf.deleteHeirloom')}</AppText>
                      </MotionPressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </Card>
          )}
        </View>
      </Reveal>

      {error ? (
        <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  instrument: { alignItems: 'center', gap: spacing[3], paddingVertical: spacing[6] },
  languageField: { textAlign: 'center' },
  recWrap: { alignItems: 'center', justifyContent: 'center' },
  recRing: {
    position: 'absolute', width: 118, height: 118,
    borderRadius: radius.pill, borderWidth: 2,
  },
  rec: {
    width: 96, height: 96, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  section: { gap: spacing[3] },
  row: { padding: spacing[4], gap: spacing[2] },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2] },
  rowCopy: { flex: 1, gap: 2 },
  rowActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[2] },
  savedLink: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  skeleton: { gap: spacing[3] },
});
