// Appearance settings: theme (light / dark / system) only. Language & units
// live in settings/language.tsx, the single switcher. All controls are
// tokens-only via useTheme().
import { useCallback } from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

const THEME_OPTIONS: ThemePreference[] = ['light', 'dark', 'system'];

function themeLabel(opt: ThemePreference): string {
  switch (opt) {
    case 'light': return t('settings.light');
    case 'dark': return t('settings.dark');
    case 'system': return t('settings.system');
  }
}

export default function AppearanceScreen() {
  const theme = useTheme();
  // Read the live preference from the provider instead of keeping a local copy.
  // The local copy was initialised to 'system' and never re-synced, so the
  // segmented control showed "System" selected even after the user picked dark.
  const themeChoice = theme.preference;
  // C6: the theme is pinned to light until there is a session. Normally
  // unreachable (settings sit behind auth) but a deep link can land here
  // signed out, and a control that silently ignores taps reads as broken.
  const locked = theme.themeLocked;

  const pickTheme = useCallback(
    (choice: ThemePreference) => {
      if (theme.themeLocked) return;
      theme.setMode(choice);
    },
    [theme],
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('settings.appearance')}</AppText>

      <Section title={t('settings.appearance')}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {THEME_OPTIONS.map((opt) => (
            <Pressable
              key={opt}
              onPress={() => pickTheme(opt)}
              disabled={locked}
              accessibilityRole="button"
              accessibilityLabel={themeLabel(opt)}
              accessibilityState={{ selected: themeChoice === opt, disabled: locked }}
              style={{
                flex: 1,
                paddingVertical: 12,
                borderRadius: 12,
                alignItems: 'center',
                opacity: locked ? 0.5 : 1,
                backgroundColor: themeChoice === opt ? theme.ai : theme.surface,
                borderWidth: 1,
                borderColor: themeChoice === opt ? theme.ai : theme.border,
              }}
            >
              <AppText style={{ color: themeChoice === opt ? theme.onAi : theme.text, fontWeight: '600' }}>{themeLabel(opt)}</AppText>
            </Pressable>
          ))}
        </View>
        {locked ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
            {t('settings.themeLockedUntilSignIn')}
          </AppText>
        ) : null}
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <AppText style={{ fontWeight: '700', color: theme.text }}>{title}</AppText>
      {children}
    </View>
  );
}
