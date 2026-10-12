// Language & units (F9): writes /me/settings. This is the single language
// switcher — settings/appearance.tsx stays theme-only.
import { useState } from 'react';
import { View, Text, Pressable, Alert, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { updateMeSettings } from '@/lib/endpoints';
import { SUPPORTED_LANGUAGES, setLanguage, getLanguage } from '@/lib/i18n';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function LanguageScreen() {
  const theme = useTheme();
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
    <View style={{ flex: 1, padding: 20, gap: 12, backgroundColor: theme.bg }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.languageUnits')}</Text>
      <Text style={[label, { color: theme.text }]}>{t('settings.languageTitle')}</Text>
      {SUPPORTED_LANGUAGES.map((l) => (
        <Pressable key={l.code} onPress={() => setLang(l.code)} style={[chip(theme), language === l.code && chipActive(theme)]}>
          <Text style={language === l.code ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{l.label}</Text>
        </Pressable>
      ))}
      <Text style={[label, { color: theme.text }]}>{t('onboarding.unitsLabel')}</Text>
      {(['metric', 'us'] as const).map((u) => (
        <Pressable key={u} onPress={() => setUnits(u)} style={[chip(theme), units === u && chipActive(theme)]}>
          <Text style={units === u ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{u === 'metric' ? t('onboarding.metric') : t('onboarding.us')}</Text>
        </Pressable>
      ))}
      <Pressable onPress={save} disabled={busy} style={{ marginTop: 8, padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.save')}</Text>}
      </Pressable>
    </View>
  );
}

const label = { fontSize: 15, fontWeight: '600', marginTop: 8 } as const;
const chip = (theme: { border: string; surface: string }) => ({ alignSelf: 'flex-start', borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 6 } as const);
const chipActive = (theme: { ai: string }) => ({ backgroundColor: theme.ai, borderColor: theme.ai } as const);
