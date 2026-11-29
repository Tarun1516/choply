// First-run language chooser — the app's entry point.
//
// Placed before authentication on purpose: the cook picks their language before
// we ask them to create an account, so the sign-up form, the OTP messages and
// the Cooking Partner's voice all arrive in a language they can read. Shown
// once (tracked by the `choply.localeChosen` flag) and the choice is persisted.
// Each language renders in its OWN script (nativeLabel) — a cook who cannot
// read the current language cannot use a search-by-alphabet picker either.
import { useMemo, useState } from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SUPPORTED_LANGUAGES, getLanguage, setLanguage, useAppLanguage } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

/** Tamil first (shipped default), English second (fallback), then the rest. */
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
  const insets = useSafeAreaInsets();
  const current = useAppLanguage();
  const [selected, setSelected] = useState(() => getLanguage());
  const [saving, setSaving] = useState(false);

  const choose = async (code: string) => {
    setSelected(code as typeof current);
    setSaving(true);
    try {
      // Persist + apply RTL before navigating so the next screen renders in the
      // chosen language on its first frame rather than flipping afterwards.
      await setLanguage(code as typeof current, { markChosen: true });
      router.replace('/(auth)/welcome');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: spacing[4],
        paddingTop: Math.max(insets.top, 12) + spacing[6],
        paddingBottom: insets.bottom + spacing[6],
        gap: spacing[4],
      }}
    >
      <AppText style={[typeScale.title, { color: theme.text }]}>Choose your language</AppText>
      <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
        The whole app — recipes, pantry, AI chat and the cooking partner's voice — follows this choice.
      </AppText>
      <View style={{ gap: 10, marginTop: spacing[2] }}>
        {ORDERED.map((l) => {
          const active = selected === l.code;
          return (
            <Pressable
              key={l.code}
              onPress={() => { if (!saving) void choose(l.code); }}
              accessibilityRole="button"
              accessibilityLabel={l.nativeLabel}
              style={({ pressed }) => [
                {
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  minHeight: 52,
                  paddingHorizontal: spacing[4],
                  borderRadius: radius.card,
                  borderWidth: 1,
                  borderColor: active ? theme.primary : theme.border,
                  backgroundColor: active ? theme.primarySoft : pressed ? theme.surfaceMuted : theme.surface,
                },
              ]}
            >
              <AppText style={[typeScale.bodyLarge, { color: theme.text }]}>{l.nativeLabel}</AppText>
              {active ? <Icon name="check" size={18} color={theme.primary} /> : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
