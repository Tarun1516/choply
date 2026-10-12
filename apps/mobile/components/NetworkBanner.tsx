// NetworkBanner: dismissable banner that appears at the top of the screen when
// the app detects the device is offline. Uses theme.warning for high-contrast
// visibility.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface NetworkBannerProps {
  visible: boolean;
  onDismiss?: () => void;
  message?: string;
}

export default function NetworkBanner({
  visible,
  onDismiss,
  message,
}: NetworkBannerProps) {
  const theme = useTheme();
  const resolvedMessage = message ?? t('errors.network');
  if (!visible) return null;
  return (
    <View
      style={{
        backgroundColor: theme.warning,
        paddingHorizontal: 14,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
      accessibilityRole="alert"
      accessibilityLabel={resolvedMessage}
    >
      <Text style={{ color: theme.onSecondary, fontSize: 13, fontWeight: '700', flex: 1 }}>
        {resolvedMessage}
      </Text>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <Text style={{ color: theme.onSecondary, fontSize: 13, fontWeight: '700' }}>{t('common.close')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
