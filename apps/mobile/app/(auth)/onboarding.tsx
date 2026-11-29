// Onboarding (FR-1.5/FR-9.3): measurement system, skill, dietary notes —
// written to PATCH /me/settings. Vault setup is a required step for paid
// plans (PRD §9.6: vaultEncryption=false on Free) and runs before finish.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSession } from '@/lib/session';
import { updateMeSettings, getMeKeys, migrateExistingRecipes, type MeSettings } from '@/lib/endpoints';
import { getLanguage, setLanguage, t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import { StatusPill } from '@/components/ui';
import Icon from '@/components/Icon';

type Unit = 'metric' | 'imperial';
type Skill = 'beginner' | 'intermediate' | 'advanced';

const VAULT_PLANS = new Set(['pro', 'ai_pro_plus', 'team', 'enterprise']);

export default function OnboardingScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const [units, setUnits] = useState<Unit>('metric');
  const [skill, setSkill] = useState<Skill>('beginner');
  const [busy, setBusy] = useState(false);
  const [language] = useState(() => getLanguage());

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

  const finish = async () => {
    if (vaultRequired && !vaultReady) {
      Alert.alert(t('onboarding.vaultRequiredTitle'), t('onboarding.vaultRequiredBody'));
      return;
    }
    setBusy(true);
    try {
      await setLanguage(language);
      const settings: MeSettings = {
        language,
        units,
        voice: { speechLocale: language },
        aiLanguage: language,
        skillLevel: skill,
      };
      await updateMeSettings(settings);
      // Auto-fire the vault migration for paid plans; best-effort (re-trigger
      // later from Settings → Privacy & vault).
      if (vaultRequired) {
        try { await migrateExistingRecipes(); } catch { /* best-effort */ }
      }
      router.replace('/(tabs)/home');
    } catch {
      // Settings failure must not lock the user out of the app.
      router.replace('/(tabs)/home');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ paddingHorizontal: spacing[4], paddingTop: spacing[8], paddingBottom: spacing[8], gap: spacing[6] }}
    >
      <View style={{ gap: 4 }}>
        <AppText style={[typeScale.title, { color: theme.text }]}>Welcome to Choply</AppText>
        <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
          Two quick preferences, then we check your secure backup.
        </AppText>
      </View>

      <View style={{ gap: spacing[2] }}>
        <AppText style={[typeScale.titleMedium, { color: theme.text }]}>Units</AppText>
        <View style={{ flexDirection: 'row', gap: spacing[2] }}>
          <Tag label="Metric (g, ml)" selected={units === 'metric'} onPress={() => setUnits('metric')} />
          <Tag label="Imperial (oz, lb)" selected={units === 'imperial'} onPress={() => setUnits('imperial')} />
        </View>
      </View>

      <View style={{ gap: spacing[2] }}>
        <AppText style={[typeScale.titleMedium, { color: theme.text }]}>Skill level</AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] }}>
          <Tag label="Beginner" selected={skill === 'beginner'} onPress={() => setSkill('beginner')} />
          <Tag label="Home cook" selected={skill === 'intermediate'} onPress={() => setSkill('intermediate')} />
          <Tag label="Pro" selected={skill === 'advanced'} onPress={() => setSkill('advanced')} />
        </View>
      </View>

      <View style={{ gap: spacing[2], padding: spacing[4], borderRadius: radius.card, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.primarySoft }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
          <Icon name="lock" size={18} color={theme.primary} />
          <AppText style={[typeScale.titleMedium, { color: theme.text, flex: 1 }]}>
            {t('onboarding.vaultStepTitle')}
          </AppText>
        </View>
        <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
          {t('onboarding.vaultStepBody')}
        </AppText>
        {vaultReady ? (
          <StatusPill icon="check" label={t('onboarding.vaultReady')} tone="ok" />
        ) : (
          <Button
            label={t('onboarding.vaultSetupCta')}
            variant="action"
            small
            onPress={() => router.push('/(auth)/vault-setup')}
          />
        )}
      </View>

      <Button
        label={busy ? 'Saving…' : 'Finish setup'}
        variant="action"
        loading={busy}
        disabled={vaultRequired && !vaultReady}
        onPress={() => { void finish(); }}
      />
    </ScrollView>
  );
}
