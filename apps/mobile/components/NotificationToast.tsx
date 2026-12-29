// NotificationToast: lightweight inline toast (vs. the system-level Toast that
// wraps a portal). Use for in-screen confirmations ("Saved", "Removed").
import { useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';
import { haptics } from '@/lib/haptics';

export type NotificationToastTone = 'info' | 'success' | 'warning' | 'error';

export interface NotificationToastProps {
  visible: boolean;
  message: string;
  tone?: NotificationToastTone;
  onHide?: () => void;
  /** Auto-hide after this many ms. Pass 0 to disable. */
  duration?: number;
}

export default function NotificationToast({
  visible,
  message,
  tone = 'info',
  onHide,
  duration = 2200,
}: NotificationToastProps) {
  const theme = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    if (tone === 'error') haptics.warning();
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }).start();
    if (duration > 0) {
      const t = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 180, useNativeDriver: true }).start(() => onHide?.());
      }, duration);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [visible, tone, duration, opacity, onHide]);

  if (!visible) return null;
  const bg =
    tone === 'success' ? theme.success
    : tone === 'warning' ? theme.warning
    : tone === 'error' ? theme.destructive
    : theme.ai;
  const fg = tone === 'error' ? theme.onDestructive : theme.onAi;
  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        bottom: 32,
        left: 16,
        right: 16,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 0,
        backgroundColor: bg,
        opacity,
      }}
      accessibilityRole="alert"
      accessibilityLabel={message}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon
          name={tone === 'success' ? 'check' : tone === 'error' ? 'x' : tone === 'warning' ? 'alert-triangle' : 'info'}
          size={20}
          color={fg}
        />
        <AppText style={{ color: fg, ...typeScale.body, flex: 1 }}>{message}</AppText>
      </View>
    </Animated.View>
  );
}
