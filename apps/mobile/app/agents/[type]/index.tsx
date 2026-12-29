// Single agent screen — description, suggested prompts, voice/text invocation,
// and a recent runs list. Mirrors the existing /agents/[type] launcher but
// lives at the nested route /agents/[type]/index so the agents subtree is
// routable from the hub.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useAudioRecorder, RecordingPresets, requestRecordingPermissionsAsync } from 'expo-audio';
import UneatsTopBar from '@/components/UneatsTopBar';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import type { I18nKey } from '@uneats/shared/src/i18n/generated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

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
  meal_plan_optimizer: {
    nameKey: 'agents.mealPlanOptimizer',
    descKey: 'agents.mealPlanOptimizerDesc',
    prompts: ['Plan a week of dinners under ₹1500', 'Use up what is expiring first'],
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
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">{t(meta.nameKey)}</AppText>
          <Meta>{t(meta.descKey)} — {t('agents.runsLoggedNote')}</Meta>
        </View>
      </Reveal>

      {/* Suggested prompts — one tap fills the ask, so they are the fastest path
          into this agent and come first, as quiet rows rather than buttons. */}
      {meta.prompts.length > 0 ? (
        <Reveal index={1}>
          <View style={styles.section}>
            <SectionHeader title={t('agents.suggestedPrompts')} />
            <Card padded={false}>
              {meta.prompts.map((p, i) => (
                <MotionPressable
                  key={p}
                  onPress={() => setInput(p)}
                  accessibilityRole="button"
                  accessibilityLabel={t('agents.usePromptLabel', { prompt: p })}
                  style={[styles.promptRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{p}</AppText>
                  <Icon name="corner-down-right" size={18} color={theme.textSecondary} />
                </MotionPressable>
              ))}
            </Card>
          </View>
        </Reveal>
      ) : null}

      {/* The ask. One filled plate on the screen: Run. */}
      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('agents.askInOwnWords')} />
          <Card level={1} style={styles.plate}>
            <Input
              value={input}
              onChangeText={setInput}
              placeholder={t('agents.inputPlaceholder')}
              accessibilityLabel={t('agents.inputPlaceholder')}
              multiline
              multilineHeight={96}
            />
            <View style={styles.actions}>
              <Button
                label={t('agents.runAgent')}
                onPress={() => void run(input)}
                loading={busy}
                disabled={busy || !input.trim()}
                style={styles.flex}
              />
              <Button
                label={recording ? t('agents.stopAndRun') : t('agents.voice')}
                variant={recording ? 'support' : 'outline'}
                icon={<Icon name={recording ? 'mic-off' : 'mic'} size={18} color={recording ? theme.onInverseSurface : theme.text} />}
                onPress={() => void (recording ? stopVoiceAndRun() : startVoice())}
                loading={voiceBusy}
                disabled={voiceBusy || busy}
              />
            </View>
            {recording ? <StatusPill icon="mic" label={t('agents.voiceCommand')} tone="ai" /> : null}
          </Card>
        </View>
      </Reveal>

      <Reveal index={3}>
        <MotionPressable
          onPress={() => router.push('/agents/history')}
          accessibilityRole="button"
          accessibilityLabel={t('agents.seeAllRuns')}
          style={[styles.linkRow, { borderColor: theme.border }]}
        >
          <Icon name="clock" size={18} color={theme.textSecondary} />
          <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{t('agents.recentRuns')}</AppText>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </MotionPressable>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  section: { gap: spacing[3] },
  plate: { gap: spacing[3] },
  promptRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 56, paddingHorizontal: spacing[4], paddingVertical: spacing[3],
  },
  actions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  linkRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 56, paddingHorizontal: spacing[4], borderRadius: radius.card, borderWidth: 1,
  },
});
