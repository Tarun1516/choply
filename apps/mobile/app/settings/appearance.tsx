// Appearance settings: theme (light / dark / system) only. Language & units
// live in settings/language.tsx, the single switcher. All controls are
// tokens-only via useTheme().
import { useCallback } from 'react';
import { View, Text, Pressable, ScrollView } from 'react-native';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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

  const pickTheme = useCallback(
    (choice: ThemePreference) => {
      theme.setMode(choice);
    },
    [theme],
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 18 }}>
      <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('settings.appearance')}</Text>

      <Section title={t('settings.appearance')}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {THEME_OPTIONS.map((opt) => (
            <Pressable
              key={opt}
              onPress={() => pickTheme(opt)}
              accessibilityRole="button"
              accessibilityLabel={themeLabel(opt)}
              accessibilityState={{ selected: themeChoice === opt }}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: 12,
                alignItems: 'center',
                backgroundColor: themeChoice === opt ? theme.ai : theme.surface,
                borderWidth: 1,
                borderColor: themeChoice === opt ? theme.ai : theme.border,
              }}
            >
              <Text style={{ color: themeChoice === opt ? theme.onAi : theme.text, fontWeight: '600' }}>{themeLabel(opt)}</Text>
            </Pressable>
          ))}
        </View>
      </Section>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontWeight: '700', color: theme.text }}>{title}</Text>
      {children}
    </View>
  );
}
