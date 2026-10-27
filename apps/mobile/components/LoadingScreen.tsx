// LoadingScreen: full-screen, centered spinner with optional label. Use for
// top-level route loaders; pair with EmptyState/ErrorState for content state.
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

export interface LoadingScreenProps {
  label?: string;
  style?: StyleProp<ViewStyle>;
}

export default function LoadingScreen({ label, style }: LoadingScreenProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: theme.bg },
        style,
      ]}
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? t('common.loading')}
      accessibilityState={{ busy: true }}
    >
      <ActivityIndicator color={theme.primary} size="large" />
      {label ? (
        <AppText style={{ color: theme.textSecondary, ...typeScale.bodyStrong,}}>{label}</AppText>
      ) : null}
    </View>
  );
}
