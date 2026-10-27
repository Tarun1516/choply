// First-run language chooser — the app's entry point.
//
// Placed before authentication on purpose: the cook picks their language before
// we ask them to create an account, so the sign-up form, the OTP messages and
// the Cooking Partner's voice all arrive in a language they can read. It is
// shown once (tracked by the `choply.localeChosen` flag) and the choice is
// persisted, so returning launches go straight to auth (FR-1.5, FR-9.1/9.2).
//
// The list renders each language in its OWN script (nativeLabel) and nothing
// else (task C3): a cook who cannot read the current language cannot use a
// search-by-alphabet picker either — the labels are the only affordance on this
// screen, so an English gloss underneath only adds a second line to a tile that
// already has to fit two columns on a small handset.
import { useMemo, useState } from 'react';
import { View, Pressable, FlatList, StyleSheet, ActivityIndicator } from 'react-native';
import { typeScale } from '@choply/config';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SUPPORTED_LANGUAGES, getLanguage, setLanguage, useAppLanguage, t } from '@/lib/i18n';
import { useTheme, type Theme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

/**
 * Display order (task C4): Tamil first, because it is the shipped default
 * (DEFAULT_LOCALE) and must be the one-tap choice. English immediately after,
 * because it is the fallback locale every translation set falls back to. Every
 * other language follows, ordered by its native name so the list reads
 * alphabetically in the script the cook is actually reading — not by the
 * English label they may not be able to read.
 */
const PRIMARY_FIRST = ['ta', 'en'] as const;

const ORDERED = (() => {
  const rank = (code: string) => {
    const i = (PRIMARY_FIRST as readonly string[]).indexOf(code);
    return i === -1 ? PRIMARY_FIRST.length : i;
  };
  return [...SUPPORTED_LANGUAGES].sort(
    (a, b) => rank(a.code) - rank(b.code) || a.nativeLabel.localeCompare(b.nativeLabel),
  );
})();

export default function LanguageScreen() {
  const theme = useTheme();
  const s = useMemo(() => makeStyles(theme), [theme]);
  const insets = useSafeAreaInsets();
  const current = useAppLanguage();
  const [selected, setSelected] = useState(() => getLanguage());
  const [saving, setSaving] = useState(false);

  const heading = useMemo(() => t('onboarding.languageTitle'), [current]);

  const choose = async (code: string) => {
    setSelected(code as typeof current);
    setSaving(true);
    try {
      // Persist + apply RTL before navigating so the auth screen renders in the
      // chosen language on its first frame rather than flipping afterwards.
      await setLanguage(code as typeof current, { markChosen: true });
      router.replace('/(auth)/welcome');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={[s.root, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
      <View style={s.header}>
        <AppText style={s.title}>{heading}</AppText>
        <AppText style={s.subtitle}>{t('onboarding.languageSubtitle')}</AppText>
      </View>

      <FlatList
        data={ORDERED}
        keyExtractor={(l) => l.code}
        numColumns={2}
        columnWrapperStyle={s.row}
        contentContainerStyle={s.list}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const active = item.code === selected;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={item.nativeLabel}
              onPress={() => void choose(item.code)}
              style={({ pressed }) => [
                s.tile,
                active && s.tileActive,
                pressed && s.tilePressed,
                // RTL languages read right-to-left; keep the label aligned.
                item.rtl ? s.tileRtl : null,
              ]}
            >
              {/* C3: native script only — no English gloss. */}
              <AppText style={[s.native, active && s.nativeActive]} numberOfLines={1}>
                {item.nativeLabel}
              </AppText>
              {active ? (
                <View style={s.tick}>
                  <Icon name="check" size={14} color={theme.onWarning} />
                </View>
              ) : null}
            </Pressable>
          );
        }}
      />

      <Pressable
        accessibilityRole="button"
        disabled={saving}
        onPress={() => void choose(selected)}
        style={[s.cta, saving && s.ctaDisabled]}
      >
        {saving ? (
          <ActivityIndicator color={theme.onWarning} />
        ) : (
          <AppText style={s.ctaText}>{t('common.continue')}</AppText>
        )}
      </Pressable>
    </View>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.bg, paddingHorizontal: 16, gap: 12 },
  header: { alignItems: 'center', gap: 8 },
  title: { ...typeScale.titleL, color: theme.text, textAlign: 'center' },
  subtitle: { ...typeScale.body,color: theme.textSecondary, textAlign: 'center' },
  list: { paddingVertical: 12, paddingBottom: 16 },
  row: { gap: 12, marginBottom: 12 },
  tile: {
    flex: 1,
    minHeight: 72,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'center',
    gap: 4,
    shadowColor: theme.text,
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  tileActive: { borderColor: theme.warning, backgroundColor: theme.primarySoft, borderWidth: 2 },
  tilePressed: { opacity: 0.7 },
  tileRtl: { alignItems: 'flex-end' },
  native: { ...typeScale.liveSubtitle, color: theme.text },
  nativeActive: { color: theme.primaryText },
  tick: {
    position: 'absolute',
    top: 8,
    // Trailing edge, so the check mark mirrors with the layout direction.
    // I18nManager.forceRTL flips `end` but not a physical `right`.
    end: 8,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: theme.warning,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cta: { backgroundColor: theme.warning, borderRadius: 14, paddingVertical: 16, alignItems: 'center' },
  ctaDisabled: { opacity: 0.7 },
  ctaText: { color: theme.onWarning, ...typeScale.bodyStrong },
});