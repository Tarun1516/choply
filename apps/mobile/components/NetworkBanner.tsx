// NetworkBanner: dismissable banner that appears at the top of the screen when
// the app detects the device is offline. Uses theme.warning for high-contrast
// visibility.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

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
        backgroundColor: theme.warningSoft,
        borderBottomWidth: 1,
        borderColor: theme.border,
        paddingHorizontal: 16,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
      accessibilityRole="alert"
      accessibilityLabel={resolvedMessage}
    >
      <AppText style={{ color: theme.warningText, ...typeScale.body, flex: 1 }}>
        {resolvedMessage}
      </AppText>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <AppText style={{ color: theme.warningText, ...typeScale.body,}}>{t('common.close')}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
