// ErrorState: shown when a load fails. Mirrors EmptyState but uses theme.error
// and a retry CTA. Distinct from ErrorBoundary (which catches render errors).
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Button from './Button';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  style?: StyleProp<ViewStyle>;
}

export default function ErrorState({
  message,
  onRetry,
  retryLabel,
  style,
}: ErrorStateProps) {
  const theme = useTheme();
  const resolvedMessage = message ?? t('common.error');
  const resolvedRetryLabel = retryLabel ?? t('common.retry');
  return (
    <View
      style={[
        { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 },
        style,
      ]}
      accessibilityRole="alert"
      accessibilityLabel={resolvedMessage}
    >
      <Icon name="alert-triangle" size={40} color={theme.error} />
      <AppText style={{ color: theme.error, ...typeScale.titleMedium, textAlign: 'center' }}>
        {resolvedMessage}
      </AppText>
      {onRetry ? (
        <Button label={resolvedRetryLabel} onPress={onRetry} variant="action" style={{ marginTop: 8 }} />
      ) : null}
    </View>
  );
}
