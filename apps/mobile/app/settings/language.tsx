// Language & units (F9): writes /me/settings. This is the single language
// switcher — settings/appearance.tsx stays theme-only.
//
// A tap applies the language immediately and everywhere (see I18nProvider);
// Save persists the choice to the account so other devices follow it. The
// picker order is shared with the first-run chooser: English, Tamizh, the rest,
// Hindi and Telugu last.
import { useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { updateMeSettings } from '@/lib/endpoints';
import { SUPPORTED_LANGUAGES, setLanguage, useAppLanguage, t } from '@/lib/i18n';
import { spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

export default function LanguageScreen() {
  // Subscribing here re-renders the whole screen on a language change, so the
  // labels themselves prove the switch worked.
  const activeLanguage = useAppLanguage();
  const [language, setLang] = useState<string>(() => activeLanguage);
  const [units, setUnits] = useState<'metric' | 'us'>('metric');
  const [busy, setBusy] = useState(false);

  const choose = (code: string) => {
    setLang(code);
    // Apply now, not on Save: a language picker that only changes after a
    // second button is the bug the user reported. Save remains for the
    // account-level record (units + voice locale).
    void setLanguage(code as 'en');
  };

  const save = async () => {
    setBusy(true);
    try {
      // Server contract (docs/06 §2.1 PATCH /me/settings): `units`
      // (metric|imperial) + `voice.speechLocale`. Legacy keys are still sent
      // for older backends but the contract fields are authoritative.
      await updateMeSettings({
        language,
        units: units === 'us' ? 'imperial' : 'metric',
        voice: { speechLocale: language },
        measurementSystem: units,
        aiLanguage: language,
      });
      Alert.alert(t('common.saved'));
      // Land on Home, not back on whatever pushed this screen: after choosing a
      // language the cook wants to see the app in it, and "stay on the same
      // page" made the save look like it did nothing.
      router.replace('/(tabs)/home');
    } catch (e) {
      Alert.alert(t('settings.couldNotSaveTitle'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.languageUnits')}</AppText>
          <Meta>{t('settings.languageDesc')}</Meta>
        </View>
      </Reveal>

      <Reveal index={1}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.languageTitle')} />
          <View style={styles.chipRail}>
            {SUPPORTED_LANGUAGES.map((l) => (
              <Tag
                key={l.code}
                label={l.nativeLabel}
                selected={language === l.code}
                onPress={() => choose(l.code)}
              />
            ))}
          </View>
        </View>
      </Reveal>

      <Reveal index={2}>
        <View style={styles.section}>
          <SectionHeader title={t('settings.unitsTitle')} />
          <View style={styles.chipRail}>
            {(['metric', 'us'] as const).map((u) => (
              <Tag
                key={u}
                label={u === 'metric' ? t('onboarding.metric') : t('onboarding.us')}
                selected={units === u}
                onPress={() => setUnits(u)}
              />
            ))}
          </View>
          <Meta>{t('settings.unitsDesc')}</Meta>
        </View>
      </Reveal>

      <Reveal index={3}>
        <Button
          label={t('common.save')}
          loading={busy}
          onPress={() => void save()}
          disabled={busy}
          style={styles.save}
        />
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  section: { gap: spacing[3] },
  chipRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  save: { alignSelf: 'stretch' },
});
