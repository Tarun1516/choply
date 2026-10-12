// Pre-session sheet (FR-3.1): servings, dietary tweaks, camera, language, voice.
// Renders inside a Stack screen so it can be pushed from any recipe.
import { useEffect, useState } from 'react';
import { View, Text, Pressable, Alert, ActivityIndicator, Switch, ScrollView, TextInput } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { startPartnerSession, fetchEntitlements } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n/languages';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function PartnerSetupScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId: string }>();
  const theme = useTheme();
  const [servings, setServings] = useState(4);
  const [dietary, setDietary] = useState('');
  // FR-9.3: camera defaults ON for plans with full vision (AI Pro+ and above).
  // It was hardcoded off, so an entitled user had to find the toggle every
  // session. Still fully user-controllable, and the switch stays visible.
  const [camera, setCamera] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const me = await fetchEntitlements();
        const mode = me?.entitlements?.visionMode;
        if (!cancelled && mode === 'full') setCamera(true);
      } catch {
        /* signed out or offline: keep the conservative default */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const [language, setLanguage] = useState('en');
  const [voice, setVoice] = useState('default');
  const [busy, setBusy] = useState(false);

  const start = async () => {
    if (!recipeId) {
      Alert.alert(t('partner.missingRecipeTitle'), t('partner.missingRecipeBody'));
      return;
    }
    setBusy(true);
    try {
      const session = await startPartnerSession({
        recipeId,
        servings,
        camera,
        language,
        voice,
        dietaryTweaks: dietary.trim() ? dietary.trim() : undefined,
      });
      track(ANALYTICS_EVENTS.partnerSessionStarted, { recipe_id: recipeId, camera });
      router.replace(`/partner/session/${session.id}`);
    } catch (e) {
      Alert.alert(t('partner.couldNotStartSession'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 16 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('partner.setup')}</Text>

      <Text style={label(theme)}>{t('partner.servings')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[1, 2, 4, 6, 8].map((s) => (
          <Pressable key={s} onPress={() => setServings(s)} style={[chip(theme), servings === s && chipActive(theme)]}>
            <Text style={servings === s ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{s}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={label(theme)}>{t('partner.dietaryTweaks')}</Text>
      <TextInput
        value={dietary}
        onChangeText={setDietary}
        placeholder={t('partner.dietaryPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, color: theme.text, backgroundColor: theme.surface }}
      />

      <Text style={label(theme)}>{t('partner.language')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {SUPPORTED_LANGUAGES.map((l) => (
          <Pressable key={l.code} onPress={() => setLanguage(l.code)} style={[chip(theme), language === l.code && chipActive(theme)]}>
            <Text style={language === l.code ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{l.nativeLabel}</Text>
          </Pressable>
        ))}
      </View>

      <Text style={label(theme)}>{t('partner.voice')}</Text>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {(['default', 'female', 'male'] as const).map((v) => (
          <Pressable key={v} onPress={() => setVoice(v)} style={[chip(theme), voice === v && chipActive(theme)]}>
            <Text style={voice === v ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text, textTransform: 'capitalize' }}>{t(`partner.voice_${v}`)}</Text>
          </Pressable>
        ))}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <Text style={{ fontWeight: '600', color: theme.text }}>{t('partner.cameraSeePot')}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('partner.cameraBody')}</Text>
        </View>
        <Switch value={camera} onValueChange={setCamera} trackColor={{ true: theme.ai }} accessibilityLabel={t('partner.cameraToggle')} />
      </View>

      <Pressable onPress={start} disabled={busy} style={{ marginTop: 10, padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.beginSession')}</Text>}
      </Pressable>

      {/* FR-3.13: uncertainty + safety disclaimer at first session entry */}
      <Text style={{ color: theme.textSecondary, fontSize: 12, textAlign: 'center', marginTop: 4 }}>
        {t('partner.aiMistakesDisclaimer')}
      </Text>
    </ScrollView>
  );
}

const label = (theme: { text: string }) => ({ fontSize: 15, fontWeight: '600', color: theme.text } as const);
const chip = (theme: { border: string; surface: string }) => ({ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 10 } as const);
const chipActive = (theme: { ai: string }) => ({ backgroundColor: theme.ai, borderColor: theme.ai } as const);