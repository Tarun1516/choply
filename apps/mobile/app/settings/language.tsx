// Language & units (F9): writes /me/settings. This is the single language
// switcher — settings/appearance.tsx stays theme-only.
//
// Presentation: 36 languages cannot be a paragraph of text, but they also must
// not become a wall of identical grey chips. So they are filters in the same
// grammar as the recipe library: a wrapped rail where the chosen one is an ink
// plate carrying a tick. Units are a short radio pair below, and Save is the
// screen's one filled plate.
import { useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { updateMeSettings } from '@/lib/endpoints';
import { SUPPORTED_LANGUAGES, setLanguage, getLanguage, t } from '@/lib/i18n';
import { spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

export default function LanguageScreen() {
  const [language, setLang] = useState<string>(() => getLanguage());
  const [units, setUnits] = useState<'metric' | 'us'>('metric');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setLanguage(language as 'en');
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
      router.back();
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
                label={l.label}
                selected={language === l.code}
                onPress={() => setLang(l.code)}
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
