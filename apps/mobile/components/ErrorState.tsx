// ErrorState: shown when a load fails. Mirrors EmptyState but uses theme.error
// and a retry CTA. Distinct from ErrorBoundary (which catches render errors).
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Button from './Button';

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
        { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
        style,
      ]}
      accessibilityRole="alert"
      accessibilityLabel={resolvedMessage}
    >
      <Text style={{ fontSize: 40 }}>⚠️</Text>
      <Text style={{ color: theme.error, fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
        {resolvedMessage}
      </Text>
      {onRetry ? (
        <Button label={resolvedRetryLabel} onPress={onRetry} variant="primary" style={{ marginTop: 8 }} />
      ) : null}
    </View>
  );
}
