// Appearance settings: light, dark or follow the system. Language & units live in
// settings/language.tsx, the single switcher. All controls are tokens-only
// via useTheme().
//
import { View, StyleSheet } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale } from '@/lib/theme/type';
import { useTheme, type ThemePreference } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon, { type IconName } from '@/components/Icon';
import { Meta, Screen } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

const THEME_OPTIONS: ThemePreference[] = ['system', 'light', 'dark'];

const THEME_ICONS: Record<ThemePreference, IconName> = {
  light: 'sun',
  dark: 'moon',
  system: 'settings',
};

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
  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <View style={styles.header}>
          <AppText variant="display">{t('settings.appearance')}</AppText>
        </View>
      </Reveal>

      <Reveal index={1}>
        <Card padded={false}>
          {THEME_OPTIONS.map((opt, i) => {
            const selected = themeChoice === opt;
            return (
              <MotionPressable
                key={opt}
                onPress={() => theme.setMode(opt)}
                accessibilityRole="radio"
                accessibilityLabel={themeLabel(opt)}
                accessibilityState={{ checked: selected }}
                style={[
                  styles.row,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  selected && { backgroundColor: theme.surfaceMuted },
                ]}
              >
                <Icon name={THEME_ICONS[opt]} size={20} color={selected ? theme.ink : theme.textSecondary} />
                <AppText style={[typeScale.bodyLarge, { flex: 1, color: theme.text }]}>{themeLabel(opt)}</AppText>
                {selected ? <Icon name="check" size={18} color={theme.ink} /> : null}
              </MotionPressable>
            );
          })}
        </Card>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[1] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 60, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
});
