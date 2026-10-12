// Voice note → recipe (FR-1.6): record a ≤10-min clip, upload for Sarvam STT,
// land in Imports as queued. Quota errors (402 ENTITLEMENT_LIMIT) surface the
// paywall trigger per PRD §9.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, Alert, ActivityIndicator, ScrollView, TextInput } from 'react-native';
import { router } from 'expo-router';
import {
  useAudioRecorder,
  RecordingPresets,
  requestRecordingPermissionsAsync,
} from 'expo-audio';
import { api } from '@/lib/client';
import { saveDraftRecipe, type VoiceDraft } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import PaywallSheet from '@/components/PaywallSheet';

const MAX_SECONDS = 600; // FR-1.6 edge case: 10-minute clip cap

export default function VoiceRecipeScreen() {
  const theme = useTheme();
  const [phase, setPhase] = useState<'idle' | 'recording' | 'uploading' | 'queued'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [paywall, setPaywall] = useState(false);
  // FR-1.6 — the PRD requires the transcript to be visible and the structured
  // recipe to be reviewed before saving. The flow previously discarded both
  // (the API computed the transcript and never returned it) and just alerted
  // "queued", so the cook had no way to check or correct what was understood.
  const [transcript, setTranscript] = useState<string | null>(null);
  const [draft, setDraft] = useState<VoiceDraft | null>(null);
  const [structuring, setStructuring] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

  const stopAndUpload = useCallback(async () => {
    if (timer.current) clearInterval(timer.current);
    setPhase('uploading');
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('No recording captured');

      // Read the clip and POST raw audio (the /recipes/from-voice contract:
      // audio/* body, durationS ≤600, metered by voiceNotesCount).
      const clip = await fetch(uri);
      const bytes = await clip.blob();
      track(ANALYTICS_EVENTS.recipeCreated, { mode: 'voice' });
      setStructuring(true);
      const res = await api.request<{
        importId: string;
        transcript?: string;
        draft?: VoiceDraft | null;
      }>('/recipes/from-voice?structure=true', {
        method: 'POST',
        headers: { 'Content-Type': 'audio/webm' },
        body: bytes as unknown as BodyInit,
        idempotencyKey: `voice-${Date.now()}`,
      });
      setTranscript(res.transcript ?? null);
      setDraft(res.draft ?? null);
      setPhase('queued');
      // No blocking alert any more: the transcript + draft render inline below
      // so the cook can review, correct, and save in place.
      if (!res.draft) {
        Alert.alert(t('recipe.voiceSavedTitle'), t('recipe.voiceSavedBody'), [
          { text: t('recipe.openLibrary'), onPress: () => router.replace('/(tabs)/library') },
        ]);
      }
    } catch (e) {
      setPhase('idle');
      setStructuring(false);
      const err = e as Error & { isEntitlement?: boolean };
      if (err.isEntitlement) {
        // 402 → paywall (PRD §9: never a silent cutoff).
        setPaywall(true);
      } else {
        Alert.alert(t('recipe.couldNotUpload'), err.message);
      }
    }
  }, [recorder]);

  const startRecording = useCallback(async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('recipe.micNeededTitle'), t('recipe.micNeededBody'));
        return;
      }
      setPhase('recording');
      setSeconds(0);
      timer.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS) void stopAndUpload();
          return s + 1;
        });
      }, 1000);
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      // Native module absent (Expo Go) or hardware issue.
      Alert.alert(t('recipe.recorderUnavailableTitle'), t('recipe.recorderUnavailableBody'));
      setPhase('idle');
    }
  }, [recorder, stopAndUpload]);

  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  const [saving, setSaving] = useState(false);
  const saveDraft = useCallback(async () => {
    if (!draft || saving) return;
    setSaving(true);
    try {
      const saved = await saveDraftRecipe(draft);
      setDraft(null);
      setTranscript(null);
      Alert.alert(t('recipe.voiceSavedTitle'), t('recipe.voiceSavedBody'), [
        { text: t('common.ok'), onPress: () => router.replace(`/recipe/${saved.id}`) },
      ]);
    } catch (e) {
      Alert.alert(t('recipe.couldNotUpload'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setSaving(false);
    }
  }, [draft, saving]);

  const draftIsNotARecipe = draft != null && draft.isRecipe === false;
  const draftIsEmpty = draft != null && !draftIsNotARecipe && draft.ingredients.length === 0 && draft.steps.length === 0;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 24, gap: 18 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('recipe.speakYourRecipe')}</Text>
      <Text style={{ color: theme.textSecondary }}>
        {t('recipe.speakYourRecipeBody')}
      </Text>

      <View style={{ alignItems: 'center', gap: 8, paddingVertical: 20 }}>
        <Text style={{ fontSize: 44, fontWeight: '700', color: phase === 'recording' ? theme.error : theme.text }}>{mmss}</Text>
        {phase === 'recording' ? <Text style={{ color: theme.error }}>{t('recipe.recMax', { max: '10:00' })}</Text> : null}
      </View>

      {phase === 'recording' ? (
        <Pressable onPress={() => void stopAndUpload()} style={{ padding: 16, borderRadius: 999, alignItems: 'center', backgroundColor: theme.primary }}>
          <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.stopAndTranscribe')}</Text>
        </Pressable>
      ) : (
        <Pressable
          onPress={() => void startRecording()}
          disabled={phase === 'uploading'}
          style={{ padding: 16, borderRadius: 999, alignItems: 'center', backgroundColor: phase === 'queued' ? theme.success : theme.ai, opacity: phase === 'uploading' ? 0.6 : 1 }}
        >
          {phase === 'uploading' ? (
            <ActivityIndicator color={theme.onAi} />
          ) : (
            <Text style={{ color: theme.onAi, fontWeight: '700' }}>{phase === 'queued' ? t('recipe.queuedRecordAnother') : t('recipe.startRecording')}</Text>
          )}
        </Pressable>
      )}

      {/* FR-1.6 review-and-save: what the STT heard, and the structured draft
          the LLM produced from it, both editable before anything is filed. */}
      {transcript ? (
        <View style={{ gap: 6, padding: 14, borderRadius: 12, backgroundColor: theme.surfaceMuted }}>
          <Text style={{ fontWeight: '700', color: theme.text, fontSize: 12 }}>{t('recipe.voiceTranscriptLabel')}</Text>
          <Text style={{ color: theme.textSecondary }}>{transcript}</Text>
        </View>
      ) : null}

      {structuring ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ActivityIndicator size="small" color={theme.ai} />
          <Text style={{ color: theme.textSecondary }}>{t('recipe.voiceStructuring')}</Text>
        </View>
      ) : null}

      {draftIsNotARecipe ? (
        <View style={{ padding: 14, borderRadius: 12, borderWidth: 1, borderColor: theme.warning }}>
          <Text style={{ color: theme.warning, fontWeight: '700' }}>{t('recipe.voiceNotARecipe')}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('recipe.voiceNotARecipeBody')}</Text>
        </View>
      ) : null}

      {draft && !draftIsNotARecipe && !draftIsEmpty ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontWeight: '700', color: theme.text }}>{t('recipe.voiceDraftLabel')}</Text>
          <TextInput
            value={draft.title}
            onChangeText={(v) => setDraft({ ...draft, title: v })}
            placeholder={t('recipe.title')}
            placeholderTextColor={theme.textSecondary}
            style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
            accessibilityLabel={t('recipe.title')}
          />
          <Text style={{ fontWeight: '700', color: theme.textSecondary, fontSize: 12 }}>{t('recipe.ingredients')}</Text>
          {draft.ingredients.map((ing, i) => (
            <View key={`ing-${i}`} style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                value={ing.quantity == null ? '' : String(ing.quantity)}
                onChangeText={(v) => {
                  const next = [...draft.ingredients];
                  next[i] = { name: next[i]!.name, quantity: v.trim() === '' ? null : Number(v), unit: next[i]!.unit };
                  setDraft({ ...draft, ingredients: next });
                }}
                keyboardType="decimal-pad"
                placeholder="qty"
                placeholderTextColor={theme.textSecondary}
                style={{ width: 70, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, backgroundColor: theme.surface, color: theme.text }}
              />
              <TextInput
                value={ing.unit ?? ''}
                onChangeText={(v) => {
                  const next = [...draft.ingredients];
                  next[i] = { name: next[i]!.name, quantity: next[i]!.quantity, unit: v.trim() || null };
                  setDraft({ ...draft, ingredients: next });
                }}
                placeholder={t('recipe.unit')}
                placeholderTextColor={theme.textSecondary}
                style={{ width: 80, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, backgroundColor: theme.surface, color: theme.text }}
              />
              <TextInput
                value={ing.name}
                onChangeText={(v) => {
                  const next = [...draft.ingredients];
                  next[i] = { name: v, quantity: next[i]!.quantity, unit: next[i]!.unit };
                  setDraft({ ...draft, ingredients: next });
                }}
                placeholder={t('recipe.ingredient')}
                placeholderTextColor={theme.textSecondary}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, backgroundColor: theme.surface, color: theme.text }}
              />
            </View>
          ))}
          <Text style={{ fontWeight: '700', color: theme.textSecondary, fontSize: 12 }}>{t('recipe.steps')}</Text>
          {draft.steps.map((st, i) => (
            <TextInput
              key={`st-${i}`}
              value={st.text}
              multiline
              onChangeText={(v) => {
                const next = [...draft.steps];
                next[i] = { text: v, position: next[i]!.position };
                setDraft({ ...draft, steps: next });
              }}
              placeholder={t('recipe.step')}
              placeholderTextColor={theme.textSecondary}
              style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 10, minHeight: 52, backgroundColor: theme.surface, color: theme.text, textAlignVertical: 'top' }}
            />
          ))}
          <Pressable
            onPress={() => void saveDraft()}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={t('recipe.saveDraftRecipe')}
            style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: saving ? 0.6 : 1 }}
          >
            {saving ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.saveDraftRecipe')}</Text>}
          </Pressable>
        </View>
      ) : null}

      <Pressable onPress={() => router.back()} style={{ alignItems: 'center', paddingVertical: 8 }}>
        <Text style={{ color: theme.textSecondary }}>{t('common.cancel')}</Text>
      </Pressable>

      <PaywallSheet visible={paywall} trigger="voice_note" onClose={() => setPaywall(false)} />
    </ScrollView>
  );
}
