// Onboarding (FR-1.5/FR-9.3): language, measurement system, diet, skill —
// written to PATCH /me/settings.
//
// A4 — "every recipe end-to-end encrypted": vault setup is a non-skippable
// step that runs BEFORE the user can finish onboarding. If the user has no
// vault yet (GET /me/keys returns hasPublicKey: false) we redirect to
// /(auth)/vault-setup; the page returns here on success and `vaultReady`
// is set. The "Finish setup" button stays disabled until vaultReady is true
// — by design (docs/10 §2.6: "key loss = data loss").
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Pressable, Alert, ScrollView, Image } from 'react-native';
import { typeScale } from '@choply/config';
import { router, useFocusEffect } from 'expo-router';
import { useSession } from '@/lib/session';
import { updateMeSettings, getMeKeys, migrateExistingRecipes, type MeSettings } from '@/lib/endpoints';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n';
import { setLanguage, getLanguage, t, type LanguageCode } from '@/lib/i18n';
import { Illustrations } from '@/lib/illustrations';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

/**
 * Same order as the first-run chooser (task C4): Tamil, then English, then the
 * rest by native name. Onboarding shows a language list too, and it must not
 * contradict the choice the cook just made on the chooser.
 */
const LANGUAGE_FIRST = ['ta', 'en'] as const;
const ORDERED_LANGUAGES = (() => {
  const rank = (code: string) => {
    const i = (LANGUAGE_FIRST as readonly string[]).indexOf(code);
    return i === -1 ? LANGUAGE_FIRST.length : i;
  };
  return [...SUPPORTED_LANGUAGES].sort(
    (a, b) => rank(a.code) - rank(b.code) || a.nativeLabel.localeCompare(b.nativeLabel),
  );
})();

type Unit = 'metric' | 'us';

export default function OnboardingScreen() {
  const theme = useTheme();

const chip = { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, marginBottom: 8, alignSelf: 'flex-start' } as const;const chipActive = { backgroundColor: theme.ai, borderColor: theme.ai, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 999, marginBottom: 8 } as const;
  const vaultCard = { padding: 16, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.primarySoft, marginBottom: 8 } as const;
  const { user } = useSession();
  const [language, setLang] = useState<LanguageCode>(() => getLanguage());
  const [units, setUnits] = useState<Unit>('metric');
  const [skills, setSkills] = useState<Array<'beginner' | 'intermediate' | 'advanced'>>([]);
  const [busy, setBusy] = useState(false);
  // A4: vault must be set up before the user can leave onboarding. We check
  // the server's GET /me/keys on focus so returning from vault-setup flips
  // this to true without a full reload.
  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  // M-F6.5: the vault gate applies to PAID plans only (PRD §9.6:
  // vaultEncryption=false on Free). Free users skip vault-setup entirely —
  // forcing it contradicted the entitlement matrix.
  const plan = (user as { plan?: string } | null)?.plan ?? 'free';
  const vaultRequired = useMemo(
    () => new Set(['pro', 'ai_pro_plus', 'team', 'enterprise']).has(plan),
    [plan],
  );

  const toggleSkill = (s: 'beginner' | 'intermediate' | 'advanced') =>
    setSkills((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]));

  const checkVault = useCallback(async () => {
    try {
      const k = await getMeKeys();
      setVaultReady(Boolean(k.hasPublicKey && k.hasBackup));
    } catch {
      setVaultReady(false);
    }
  }, []);

  useEffect(() => {
    void checkVault();
  }, [checkVault]);

  useFocusEffect(
    useCallback(() => {
      void checkVault();
    }, [checkVault]),
  );

  const goToVaultSetup = () => {
    // We do NOT auto-redirect; the user must explicitly tap the vault CTA
    // (or we surface it as a non-skippable "Set up secure backup" step
    // below). This keeps the page legible.
    router.push('/(auth)/vault-setup');
  };

  const finish = async () => {
    if (vaultRequired && !vaultReady) {
      Alert.alert(t('onboarding.vaultRequiredTitle'), t('onboarding.vaultRequiredBody'));
      return;
    }
    setBusy(true);
    setLanguage(language);
    try {
      const settings: MeSettings = {
        language,
        units: units === 'us' ? 'imperial' : 'metric',
        voice: { speechLocale: language },
        aiLanguage: language,
        measurementSystem: units,
        skillLevel: skills[0] ?? 'beginner',
      };
      await updateMeSettings(settings);
      // A4 — auto-fire the vault migration for paid plans. Free tier keeps
      // its recipes plaintext (per the entitlement matrix: vaultEncryption=false
      // on Free). migrateExistingRecipes() returns false silently if the DEK
      // material isn't on globalThis (e.g. someone called finish() without
      // passing through vault-setup first — shouldn't happen since the
      // vaultReady gate enforces that).
      try {
        const plan = (user as { plan?: string } | null)?.plan ?? 'free';
        const vaultPlans = new Set(['pro', 'ai_pro_plus', 'team', 'enterprise']);
        if (vaultPlans.has(plan)) {
          await migrateExistingRecipes();
        }
      } catch {
        // Migration is best-effort — if it fails the user can re-trigger
        // from Settings → Vault → "Encrypt all existing recipes" (which is
        // already wired in apps/mobile/app/settings/vault.tsx).
      }
      router.replace('/(tabs)/home');
    } catch (e) {
      Alert.alert(t('common.error'), e instanceof Error ? e.message : t('errors.unknown'));
      router.replace('/(tabs)/home');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 24, backgroundColor: theme.bg, flexGrow: 1 }} style={{ flex: 1, backgroundColor: theme.bg }}>
      <Image
        source={Illustrations.onboarding}
        style={{ width: '100%', height: 180, borderRadius: 16, marginBottom: 16 }}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
      />
      <AppText style={{ ...typeScale.titleL, marginBottom: 4 }}>{t('onboarding.title')}</AppText>
      <AppText style={{ color: theme.textSecondary, marginBottom: 20 }}>{t('onboarding.subtitle')}</AppText>

      {/* A4: vault-setup step — required for paid plans (PRD §9.6 vault),
          optional for Free (plaintext by plan). */}
      {vaultRequired ? (
        <View style={vaultCard}>
          <AppText style={{ ...typeScale.titleS,}}>{t('onboarding.vaultStepTitle')}</AppText>
          <AppText style={{ color: theme.textSecondary, marginTop: 4, marginBottom: 12 }}>{t('onboarding.vaultStepBody')}</AppText>
          {vaultReady === null ? (
            <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText>
          ) : vaultReady ? (
            <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('onboarding.vaultReady')}</AppText>
          ) : (
            <Pressable
              onPress={goToVaultSetup}
              accessibilityRole="button"
              accessibilityLabel={t('onboarding.vaultSetupCta')}
              style={[chipActive, { alignSelf: 'flex-start' }]}
            >
              <AppText style={{ color: theme.onAi, fontWeight: '600' }}>{t('onboarding.vaultSetupCta')}</AppText>
            </Pressable>
          )}
        </View>
      ) : null}

      <AppText style={label}>{t('onboarding.languageLabel')}</AppText>
      {ORDERED_LANGUAGES.map((l) => (
        <Pressable
          key={l.code}
          onPress={() => { setLang(l.code as LanguageCode); void setLanguage(l.code as LanguageCode); }}
          accessibilityLabel={l.nativeLabel}
          style={[chip, language === l.code && chipActive]}
        >
          {/* C3: native script only — the same affordance as the chooser. */}
          <AppText style={language === l.code ? { color: theme.onAi, fontWeight: '600' } : {}}>{l.nativeLabel}</AppText>
        </Pressable>
      ))}

      <AppText style={label}>{t('onboarding.unitsLabel')}</AppText>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['metric', 'us'] as const).map((u) => (
          <Pressable key={u} onPress={() => setUnits(u)} style={[chip, units === u && chipActive]}>
            <AppText style={units === u ? { color: theme.onAi, fontWeight: '600' } : {}}>{u === 'metric' ? t('onboarding.metric') : t('onboarding.us')}</AppText>
          </Pressable>
        ))}
      </View>

      <AppText style={label}>{t('onboarding.skillLabel')}</AppText>
      {(['beginner', 'intermediate', 'advanced'] as const).map((s) => (
        <Pressable key={s} onPress={() => toggleSkill(s)} style={[chip, skills.includes(s) && chipActive]}>
          <AppText style={skills.includes(s) ? { color: theme.onAi, fontWeight: '600' } : {}}>{t(`onboarding.skill.${s}`)}</AppText>
        </Pressable>
      ))}

      <Pressable
        onPress={finish}
        disabled={busy || (vaultRequired && !vaultReady)}
        accessibilityRole="button"
        accessibilityLabel={t('onboarding.finish')}
        style={{
          marginTop: 24,
          padding: 16,
          borderRadius: 12,
          alignItems: 'center',
          backgroundColor: vaultRequired && !vaultReady ? theme.textSecondary : theme.primary,
        }}
      >
        <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{user ? t('onboarding.finish') : t('common.continue')}</AppText>
      </Pressable>
    </ScrollView>
  );
}

const label = { ...typeScale.titleS, marginTop: 16, marginBottom: 8 } as const;

