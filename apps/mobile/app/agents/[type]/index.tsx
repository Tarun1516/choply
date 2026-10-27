// Single agent screen — description, suggested prompts, voice/text invocation,
// and a recent runs list. Mirrors the existing /agents/[type] launcher but
// lives at the nested route /agents/[type]/index so the agents subtree is
// routable from the hub.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, Pressable, TextInput, ActivityIndicator, Alert } from 'react-native';
import { typeScale } from '@choply/config';
import Icon from '@/components/Icon';
import { router, useLocalSearchParams } from 'expo-router';
import { useAudioRecorder, RecordingPresets, requestRecordingPermissionsAsync } from 'expo-audio';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import type { I18nKey } from '@choply/shared/src/i18n/generated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

const AGENT_META: Record<string, { nameKey: I18nKey; descKey: I18nKey; prompts: string[] }> = {
  shopping: {
    nameKey: 'agents.shopping',
    descKey: 'agents.shoppingDesc',
    prompts: ['Order what I am missing for this week', 'Find cheaper alternatives for my cart', 'Add staples to my next draft'],
  },
  nutrition: {
    nameKey: 'agents.nutrition',
    descKey: 'agents.nutritionDesc',
    prompts: ['How am I doing on protein this week?', 'Suggest a higher-fiber dinner', 'Show my weekly macro split'],
  },
  budget: {
    nameKey: 'agents.budget',
    descKey: 'agents.budgetDesc',
    prompts: ['How much did I spend this month?', 'Find cheaper swaps for the curry I cooked yesterday', 'Project next month based on this month'],
  },
  learning: {
    nameKey: 'agents.learning',
    descKey: 'agents.learningDesc',
    prompts: ['Explain tempering', 'Why did my rice stick last time?', 'Show me a 5-minute knife skills primer'],
  },
  recipe_improvement: {
    nameKey: 'agents.recipeImprovement',
    descKey: 'agents.recipeImprovementDesc',
    prompts: ['Improve my paneer tikka recipe', 'Suggest a more balanced version of my dal'],
  },
  event_planning: {
    nameKey: 'agents.eventPlanning',
    descKey: 'agents.eventPlanningDesc',
    prompts: ['Plan a 12-person Diwali dinner', 'Scale my biryani for 20 guests'],
  },
  kitchen_management: {
    nameKey: 'agents.kitchenManagement',
    descKey: 'agents.kitchenManagementDesc',
    prompts: ['What should I restock this week?', 'Show waste patterns for the past month'],
  },
};

export default function AgentDetailScreen() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const key = (type as string) ?? 'shopping';
  const meta = AGENT_META[key] ?? { nameKey: 'agents.shopping' as I18nKey, descKey: 'agents.shoppingDesc' as I18nKey, prompts: [] };
  const theme = useTheme();
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);


  const run = useCallback(
    async (voiceOrText: string) => {
      if (!voiceOrText.trim()) return;
      setBusy(true);
      try {
        const res = await api.post<{ runId: string; status: string }>(
          `/agents/${key}/runs`,
          { input: {}, voiceTranscript: voiceOrText.trim() },
          `ag-${Date.now()}`,
        );
        router.push(`/agents/run/${res.runId}`);
      } catch (e) {
        Alert.alert(t('agents.couldNotStart'), e instanceof Error ? e.message : t('common.unknown'));
      } finally {
        setBusy(false);
      }
    },
    [key],
  );
  // FR-4.1 voice invocation: hold-to-record a ≤2-min command → POST
  // /agents/transcribe → run with voiceTranscript (quota-metered server-side).
  const [recording, setRecording] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (recTimer.current) clearTimeout(recTimer.current); }, []);

  const stopVoiceAndRun = useCallback(async () => {
    if (recTimer.current) clearTimeout(recTimer.current);
    setRecording(false);
    setVoiceBusy(true);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) throw new Error('No recording captured');
      const startedAt = Date.now();
      const clip = await fetch(uri);
      const bytes = await clip.blob();
      const token = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
      const bearer = token ? await token.getToken() : null;
      const res = await fetch(`${token?.baseUrl ?? ''}/agents/transcribe?durationS=${Math.min(120, Math.round((Date.now() - startedAt) / 1000) + 5)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/webm', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: bytes as unknown as BodyInit,
      });
      if (!res.ok) throw new Error(`Transcription failed (${res.status})`);
      const { transcript } = (await res.json()) as { transcript: string };
      if (!transcript?.trim()) {
        Alert.alert(t('agents.voiceTitle'), t('agents.voiceHeardNothing'));
        return;
      }
      setInput(transcript.trim());
      await run(transcript.trim());
    } catch (e) {
      Alert.alert(t('agents.voiceTitle'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setVoiceBusy(false);
    }
  }, [recorder, run]);

  const startVoice = useCallback(async () => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(t('recipe.micNeededTitle'), t('recipe.micNeededBody'));
        return;
      }
      setRecording(true);
      // 2-minute command cap mirrors POST /agents/transcribe.
      recTimer.current = setTimeout(() => void stopVoiceAndRun(), 120_000);
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      Alert.alert(t('recipe.recorderUnavailableTitle'), t('recipe.recorderUnavailableBody'));
      setRecording(false);
    }
  }, [recorder, stopVoiceAndRun]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t(meta.nameKey)}</AppText>
      <AppText style={{ color: theme.textSecondary }}>{t(meta.descKey)} — {t('agents.runsLoggedNote')}</AppText>

      <View style={{ padding: 16, borderRadius: 16, gap: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('agents.suggestedPrompts')}</AppText>
        {meta.prompts.map((p) => (
          <Pressable
            key={p}
            onPress={() => setInput(p)}
            accessibilityRole="button"
            accessibilityLabel={t('agents.usePromptLabel', { prompt: p })}
            style={{ padding: 12, borderRadius: 10, backgroundColor: theme.surfaceMuted }}
          >
            <AppText style={{ color: theme.text }}>{p}</AppText>
          </Pressable>
        ))}
      </View>

      <View style={{ gap: 8 }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('agents.askInOwnWords')}</AppText>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder={t('agents.inputPlaceholder')}
          placeholderTextColor={theme.textSecondary}
          style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text, minHeight: 80 }}
          multiline
        />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable
            onPress={() => void run(input)}
            disabled={busy || !input.trim()}
            accessibilityRole="button"
            accessibilityLabel={t('agents.runAgent')}
            style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai, opacity: busy || !input.trim() ? 0.6 : 1 }}
          >
            {busy ? <ActivityIndicator color={theme.onAi} /> : <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{t('agents.runAgent')}</AppText>}
          </Pressable>
          <Pressable
            onPress={() => void (recording ? stopVoiceAndRun() : startVoice())}
            disabled={voiceBusy || busy}
            accessibilityRole="button"
            accessibilityLabel={t('agents.voiceCommand')}
            style={{ padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.ai, backgroundColor: recording ? theme.error : 'transparent', opacity: voiceBusy || busy ? 0.6 : 1 }}
          >
            {voiceBusy
              ? <ActivityIndicator color={theme.ai} />
              : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Icon name="mic" size={16} color={recording ? theme.onError : theme.ai} />
                    <AppText style={{ ...typeScale.bodyStrong, color: recording ? theme.onError : theme.ai }}>{recording ? t('agents.stopAndRun') : t('agents.voice')}</AppText>
                  </View>
                )}
          </Pressable>
        </View>
      </View>

      <Pressable
        onPress={() => router.push('/agents/history')}
        accessibilityRole="button"
        accessibilityLabel={t('agents.seeAllRuns')}
        style={{ alignSelf: 'flex-start', padding: 8 }}
      >
        <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('agents.recentRuns')}</AppText>
      </Pressable>
    </ScrollView>
  );
}
