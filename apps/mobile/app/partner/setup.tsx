// Pre-session sheet (FR-3.1): servings, dietary tweaks, camera, language, voice.
// Renders inside a Stack screen so it can be pushed from any recipe.
import { useEffect, useState } from 'react';
import { View, Pressable, Alert, ActivityIndicator, Switch, ScrollView, TextInput } from 'react-native';
import { typeScale } from '@choply/config';
import { router, useLocalSearchParams } from 'expo-router';
import { startPartnerSession, fetchEntitlements } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n/languages';
import { useTheme } from '@/lib/theme/ThemeProvider';
import PartnerModeSheet from '@/components/PartnerModeSheet';
import {
  DEFAULT_MODE,
  markModeSheetSeen,
  mirrorModeSheetToServer,
  resolveModeSheetState,
  setLastFrameMode,
  type FrameModePref,
} from '@/lib/partnerMode';
import { api } from '@/lib/client';
import { useSession } from '@/lib/session';
import AppText from '@/components/AppText';

export default function PartnerSetupScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId: string }>();
  const theme = useTheme();
  const { user } = useSession();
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
  // changes.md §5: the capture-mode sheet is shown once per account, then the
  // last pick becomes the starting mode for every later session.
  const [frameMode, setFrameMode] = useState<FrameModePref>(DEFAULT_MODE);
  const [seenModeSheet, setSeenModeSheet] = useState<boolean | null>(null);
  const [modeSheetVisible, setModeSheetVisible] = useState(false);

  useEffect(() => {
    if (!user?.id) {
      setSeenModeSheet(true);
      return;
    }
    let cancelled = false;
    // The server mirror decides on a fresh install with a seen-account
    // (changes.md §5 — keyed to the account, not the device).
    void resolveModeSheetState(user.id, api)
      .then(({ seen, lastMode }) => {
        if (cancelled) return;
        setSeenModeSheet(seen);
        setFrameMode(lastMode);
      })
      .catch(() => {
        if (!cancelled) setSeenModeSheet(true);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const start = async (mode: FrameModePref = frameMode) => {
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
        frameMode: mode,
      });
      track(ANALYTICS_EVENTS.partnerSessionStarted, { recipe_id: recipeId, camera });
      router.replace(`/partner/session/${session.id}`);
    } catch (e) {
      Alert.alert(t('partner.couldNotStartSession'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  };

  const begin = async () => {
    if (!recipeId) {
      Alert.alert(t('partner.missingRecipeTitle'), t('partner.missingRecipeBody'));
      return;
    }
    if (seenModeSheet === false) {
      setModeSheetVisible(true);
      return;
    }
    await start(frameMode);
  };

  const chooseMode = (mode: FrameModePref) => {
    setModeSheetVisible(false);
    setFrameMode(mode);
    if (user?.id) {
      void markModeSheetSeen(user.id);
      void setLastFrameMode(user.id, mode);
      // Mirror the seen-flag + pick to the account so a reinstall on the same
      // account never re-shows the sheet. Fire-and-forget.
      mirrorModeSheetToServer(api, { hasSeenModeSheet: true, lastFrameMode: mode });
    }
    void start(mode);
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('partner.setup')}</AppText>

      <AppText style={label(theme)}>{t('partner.servings')}</AppText>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[1, 2, 4, 6, 8].map((s) => (
          <Pressable key={s} onPress={() => setServings(s)} style={[chip(theme), servings === s && chipActive(theme)]}>
            <AppText style={servings === s ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{s}</AppText>
          </Pressable>
        ))}
      </View>

      <AppText style={label(theme)}>{t('partner.dietaryTweaks')}</AppText>
      <TextInput
        value={dietary}
        onChangeText={setDietary}
        placeholder={t('partner.dietaryPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, color: theme.text, backgroundColor: theme.surface }}
      />

      <AppText style={label(theme)}>{t('partner.language')}</AppText>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {SUPPORTED_LANGUAGES.map((l) => (
          <Pressable key={l.code} onPress={() => setLanguage(l.code)} style={[chip(theme), language === l.code && chipActive(theme)]}>
            <AppText style={language === l.code ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text }}>{l.nativeLabel}</AppText>
          </Pressable>
        ))}
      </View>

      <AppText style={label(theme)}>{t('partner.voice')}</AppText>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {(['default', 'female', 'male'] as const).map((v) => (
          <Pressable key={v} onPress={() => setVoice(v)} style={[chip(theme), voice === v && chipActive(theme)]}>
            <AppText style={voice === v ? { color: theme.onAi, fontWeight: '600' } : { color: theme.text, textTransform: 'capitalize' }}>{t(`partner.voice_${v}`)}</AppText>
          </Pressable>
        ))}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
        <View style={{ flex: 1, paddingRight: 12 }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{t('partner.cameraSeePot')}</AppText>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('partner.cameraBody')}</AppText>
        </View>
        <Switch value={camera} onValueChange={setCamera} trackColor={{ true: theme.ai }} accessibilityLabel={t('partner.cameraToggle')} />
      </View>

      <Pressable onPress={() => void begin()} disabled={busy} style={{ marginTop: 12, padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary, opacity: busy ? 0.6 : 1 }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('partner.beginSession')}</AppText>}
      </Pressable>

      {/* FR-3.13: uncertainty + safety disclaimer at first session entry */}
      <AppText style={{ color: theme.textSecondary, ...typeScale.caption,textAlign: 'center', marginTop: 4 }}>
        {t('partner.aiMistakesDisclaimer')}
      </AppText>

      <PartnerModeSheet visible={modeSheetVisible} onChoose={chooseMode} />
    </ScrollView>
  );
}

const label = (theme: { text: string }) => ({ ...typeScale.titleS, color: theme.text } as const);
const chip = (theme: { border: string; surface: string }) => ({ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 12 } as const);
const chipActive = (theme: { ai: string }) => ({ backgroundColor: theme.ai, borderColor: theme.ai } as const);