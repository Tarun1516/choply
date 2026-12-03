// First-run language chooser — the app's entry point.
//
// Placed before authentication on purpose: the cook picks their language before
// we ask them to create an account, so the sign-up form, the OTP messages and
// the Cooking Partner's voice all arrive in a language they can read. Shown
// once (tracked by the `choply.localeChosen` flag) and the choice is persisted.
// Each language renders in its OWN script (nativeLabel) — a cook who cannot
// read the current language cannot use a search-by-alphabet picker either.
//
// Presentation: this is the first screen anyone sees, so it gets the display
// voice and one column of tall rows. Tapping a row commits immediately — the
// tick is confirmation, not a selection to be saved later — so there is no
// button competing with the list.
import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { SUPPORTED_LANGUAGES, getLanguage, setLanguage, type LanguageCode } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { getStartupDestination } from '@/lib/startupNavigation';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';
import { Screen } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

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
  const { user } = useSession();
  const [selected, setSelected] = useState<LanguageCode>(() => getLanguage());
  const [saving, setSaving] = useState(false);

  const choose = async (code: string) => {
    setSelected(code as LanguageCode);
    setSaving(true);
    try {
      // Persist + apply RTL before navigating so the next screen renders in the
      // chosen language on its first frame rather than flipping afterwards.
      await setLanguage(code as LanguageCode, { markChosen: true });
      router.replace(getStartupDestination({ isSignedIn: Boolean(user), hasChosenLanguage: true }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen>
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">Choose your language</AppText>
          <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
            The whole app — recipes, pantry, AI chat and the cooking partner's voice — follows this choice.
          </AppText>
        </View>
      </Reveal>

      <View style={styles.list}>
        {ORDERED.map((l, i) => {
          const active = selected === l.code;
          return (
            <Reveal key={l.code} index={i} distance={8}>
              <MotionPressable
                onPress={() => { if (!saving) void choose(l.code); }}
                accessibilityRole="button"
                accessibilityLabel={l.nativeLabel}
                accessibilityState={{ selected: active, busy: saving }}
                style={[
                  styles.row,
                  {
                    backgroundColor: active ? theme.surfaceMuted : theme.surface,
                    borderColor: active ? theme.ink : theme.border,
                    borderWidth: active ? 1.5 : 1,
                  },
                  elevation(active ? 2 : 1, theme, theme.mode),
                ]}
              >
                <AppText style={[typeScale.bodyLarge, { color: theme.text, flex: 1 }]}>{l.nativeLabel}</AppText>
                {active ? <Icon name="check" size={20} color={theme.ink} /> : <Icon name="chevron-right" size={18} color={theme.border} />}
              </MotionPressable>
            </Reveal>
          );
        })}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[2], marginBottom: spacing[2] },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[3], minHeight: 56, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
    borderRadius: radius.card,
  },
});
