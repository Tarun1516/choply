// Onboarding (FR-1.5/FR-9.3): a short demo, then one question per screen (goal,
// what gets in the way, units and skill, how they found us), then the secure
// backup step and, for Free accounts, the plans. Answers are written to
// PATCH /me/settings. Vault setup is a required step for paid plans (PRD §9.6:
// vaultEncryption=false on Free) and runs before finish.
//
// The draft is kept on the device: vault setup replaces this route when it is
// done, and the cook must come back to their answers, not to the first screen.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/lib/session';
import { updateMeSettings, getMeKeys, migrateExistingRecipes, type MeSettings } from '@/lib/endpoints';
import { getLanguage, setLanguage, t } from '@/lib/i18n';
import { storageGet, storageSet } from '@/lib/storage';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import { StatusPill } from '@/components/ui';
import Icon from '@/components/Icon';
import PaywallSheet from '@/components/PaywallSheet';
import Mascot, { type PipMood } from '@/components/onboarding/Mascot';
import DemoVideo from '@/components/onboarding/DemoVideo';

type Answers = NonNullable<MeSettings['onboarding']>;
interface Draft extends Answers {
  step: number;
  units: 'metric' | 'imperial';
  skill: NonNullable<MeSettings['skillLevel']>;
}

const DRAFT_KEY = 'choply.onboarding.draft';
const START: Draft = { step: 0, units: 'metric', skill: 'beginner' };
const STEPS = 6; // demo, goal, obstacle, kitchen, source, ready
const VAULT_PLANS = new Set(['pro', 'ai_pro_plus', 'team', 'enterprise']);

const GOALS = [
  ['save_recipes', 'onboarding.goalSave'],
  ['plan_meals', 'onboarding.goalPlan'],
  ['waste_less', 'onboarding.goalWaste'],
  ['learn_to_cook', 'onboarding.goalLearn'],
  ['save_money', 'onboarding.goalMoney'],
] as const;
const OBSTACLES = [
  ['deciding', 'onboarding.obstacleDeciding'],
  ['time', 'onboarding.obstacleTime'],
  ['missing_ingredients', 'onboarding.obstacleMissing'],
  ['scattered_recipes', 'onboarding.obstacleScattered'],
  ['skills', 'onboarding.obstacleSkills'],
] as const;
const SOURCES = [
  ['friend', 'onboarding.sourceFriend'],
  ['instagram', 'onboarding.sourceInstagram'],
  ['youtube', 'onboarding.sourceYoutube'],
  ['app_store', 'onboarding.sourceStore'],
  ['search', 'onboarding.sourceSearch'],
  ['x_twitter', 'onboarding.sourceX'],
  ['other', 'onboarding.sourceOther'],
] as const;

/** What to try first, said back to the cook from their own answer. */
const FIRST_STEP = {
  save_recipes: 'onboarding.firstSave',
  plan_meals: 'onboarding.firstPlan',
  waste_less: 'onboarding.firstWaste',
  learn_to_cook: 'onboarding.firstLearn',
  save_money: 'onboarding.firstMoney',
} as const;

export default function OnboardingScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { user } = useSession();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [language] = useState(() => getLanguage());

  useEffect(() => {
    void storageGet(DRAFT_KEY).then((raw) => {
      let saved: Partial<Draft> = {};
      try { saved = raw ? (JSON.parse(raw) as Partial<Draft>) : {}; } catch { /* start over */ }
      setDraft({ ...START, ...saved });
    });
  }, []);

  const change = useCallback((patch: Partial<Draft>) => {
    setDraft((prev) => {
      const next = { ...(prev ?? START), ...patch };
      void storageSet(DRAFT_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  // Vault gate: applies to PAID plans only (PRD §9.6). Free users skip
  // vault-setup entirely — forcing it would contradict the entitlement matrix.
  const plan = (user as { plan?: string } | null)?.plan ?? 'free';
  const vaultRequired = useMemo(() => VAULT_PLANS.has(plan), [plan]);

  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  const checkVault = useCallback(async () => {
    try {
      const k = await getMeKeys();
      setVaultReady(Boolean(k.hasPublicKey && k.hasBackup));
    } catch {
      setVaultReady(false);
    }
  }, []);

  useEffect(() => { void checkVault(); }, [checkVault]);
  useFocusEffect(useCallback(() => { void checkVault(); }, [checkVault]));

  const leave = () => router.replace('/(tabs)/home');

  const finish = async () => {
    if (!draft || (vaultRequired && !vaultReady)) return;
    setBusy(true);
    const answers: Answers = { goal: draft.goal, obstacle: draft.obstacle, heardFrom: draft.heardFrom };
    try {
      await setLanguage(language);
      await updateMeSettings({
        language,
        units: draft.units,
        voice: { speechLocale: language },
        skillLevel: draft.skill,
        onboarding: answers,
      });
      track(ANALYTICS_EVENTS.onboardingCompleted, answers);
      // Auto-fire the vault migration for paid plans; best-effort (re-trigger
      // later from Settings → Privacy & vault).
      if (vaultRequired) {
        try { await migrateExistingRecipes(); } catch { /* best-effort */ }
      }
    } catch {
      // Settings failure must not lock the user out of the app.
    }
    await storageSet(DRAFT_KEY, '');
    setBusy(false);
    if (plan === 'free') setPlansOpen(true);
    else leave();
  };

  if (!draft) return <View style={{ flex: 1, backgroundColor: theme.bg }} />;

  const step = Math.min(Math.max(draft.step, 0), STEPS - 1);
  const mood: PipMood = step === 0 ? 'hello' : step === STEPS - 1 ? 'cheer' : 'think';
  const question = [
    t('onboarding.introTitle'),
    t('onboarding.goalTitle'),
    t('onboarding.obstacleTitle'),
    t('onboarding.kitchenTitle'),
    t('onboarding.sourceTitle'),
    t('onboarding.readyTitle'),
  ][step];

  const options = <K extends 'goal' | 'obstacle' | 'heardFrom'>(
    field: K,
    list: ReadonlyArray<readonly [NonNullable<Draft[K]>, Parameters<typeof t>[0]]>,
  ) => (
    <View style={{ gap: spacing[2] }}>
      {list.map(([value, key]) => (
        <Tag
          key={value}
          label={t(key)}
          selected={draft[field] === value}
          onPress={() => change({ [field]: value } as Partial<Draft>)}
          style={{ alignSelf: 'stretch' }}
        />
      ))}
    </View>
  );

  const groupTitle = (label: string) => (
    <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{label}</AppText>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top + spacing[3] }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4], minHeight: 44 }}>
        {step > 0 ? (
          <Button label={t('common.back')} variant="quiet" small inline onPress={() => change({ step: step - 1 })} />
        ) : null}
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 1, max: STEPS, now: step + 1 }}
          accessibilityLabel={t('onboarding.progress', { n: step + 1, total: STEPS })}
          style={{ flex: 1, flexDirection: 'row', gap: spacing[1] }}
        >
          {Array.from({ length: STEPS }, (_, i) => (
            <View key={i} style={{ flex: 1, height: 4, borderRadius: radius.pill, backgroundColor: i <= step ? theme.primary : theme.surfaceMuted }} />
          ))}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: spacing[4], paddingTop: spacing[4], paddingBottom: spacing[4], gap: spacing[5], width: '100%', maxWidth: 480, alignSelf: 'center' }}
      >
        <View style={{ alignItems: 'center', gap: spacing[2] }}>
          <Mascot mood={mood} size={step === 0 ? 92 : 108} label={t('onboarding.pipLabel')} />
          <AppText accessibilityRole="header" style={[typeScale.title, { color: theme.text, textAlign: 'center' }]}>{question}</AppText>
        </View>

        {step === 0 ? (
          <View style={{ gap: spacing[3] }}>
            <AppText style={[typeScale.body, { color: theme.textSecondary, textAlign: 'center' }]}>{t('onboarding.introBody')}</AppText>
            <DemoVideo height={Math.max(240, Math.min(460, height - 420))} label={t('onboarding.demoLabel')} />
          </View>
        ) : null}
        {step === 1 ? options('goal', GOALS) : null}
        {step === 2 ? options('obstacle', OBSTACLES) : null}
        {step === 3 ? (
          <View style={{ gap: spacing[5] }}>
            <View style={{ gap: spacing[2] }}>
              {groupTitle(t('onboarding.unitsLabel'))}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] }}>
                <Tag label={t('onboarding.metric')} selected={draft.units === 'metric'} onPress={() => change({ units: 'metric' })} />
                <Tag label={t('onboarding.us')} selected={draft.units === 'imperial'} onPress={() => change({ units: 'imperial' })} />
              </View>
            </View>
            <View style={{ gap: spacing[2] }}>
              {groupTitle(t('onboarding.skillLabel'))}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] }}>
                <Tag label={t('onboarding.beginner')} selected={draft.skill === 'beginner'} onPress={() => change({ skill: 'beginner' })} />
                <Tag label={t('onboarding.homeCook')} selected={draft.skill === 'home'} onPress={() => change({ skill: 'home' })} />
                <Tag label={t('onboarding.pro')} selected={draft.skill === 'pro'} onPress={() => change({ skill: 'pro' })} />
              </View>
            </View>
          </View>
        ) : null}
        {step === 4 ? options('heardFrom', SOURCES) : null}
        {step === 5 ? (
          <View style={{ gap: spacing[4] }}>
            <AppText style={[typeScale.bodyLarge, { color: theme.textSecondary, textAlign: 'center' }]}>
              {t(draft.goal ? FIRST_STEP[draft.goal] : 'onboarding.firstSave')}
            </AppText>
            <View style={{ gap: spacing[2], padding: spacing[4], borderRadius: radius.card, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.primarySoft }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
                <Icon name="lock" size={18} color={theme.primary} />
                <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>{t('onboarding.vaultStepTitle')}</AppText>
              </View>
              <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{t('onboarding.vaultStepBody')}</AppText>
              {vaultReady ? (
                <StatusPill icon="check" label={t('onboarding.vaultReady')} tone="ok" />
              ) : (
                <Button label={t('onboarding.vaultSetupCta')} variant="outline" small onPress={() => router.push('/(auth)/vault-setup')} />
              )}
            </View>
          </View>
        ) : null}
      </ScrollView>

      <View style={{ paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: insets.bottom + spacing[4], gap: spacing[1], width: '100%', maxWidth: 480, alignSelf: 'center' }}>
        {step === STEPS - 1 ? (
          <Button
            label={t('onboarding.finish')}
            variant="action"
            loading={busy}
            disabled={vaultRequired && !vaultReady}
            onPress={() => { void finish(); }}
          />
        ) : (
          <Button
            label={step === 0 ? t('onboarding.getStarted') : t('common.continue')}
            variant="action"
            onPress={() => change({ step: step + 1 })}
          />
        )}
      </View>

      <PaywallSheet visible={plansOpen} trigger="onboarding" onClose={() => { setPlansOpen(false); leave(); }} />
    </View>
  );
}
