// Skeleton: pulsing placeholder blocks shown while content loads — the list
// never renders blank (docs/11 §6 loading-state rule). Purely presentational;
// screens pair SkeletonList with their fetch state. Uses RN Animated (no
// reanimated dependency) and theme.border as the block colour so it works in
// both light and dark mode.
import { useEffect, useRef } from 'react';
import { Animated, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface SkeletonProps {
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

export default function Skeleton({ width = '100%', height = 14, radius = 8, style }: SkeletonProps) {
  const theme = useTheme();
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.9, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: radius, backgroundColor: theme.border, opacity: pulse }, style]}
    />
  );
}

/**
 * SkeletonList: rows echoing the app's list-card silhouette (thumbnail block +
 * two text lines). Announced as one "loading content" progressbar so screen
 * readers get a single status, not N silent blocks.
 */
export function SkeletonList({ rows = 6, style }: { rows?: number; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      style={[{ gap: 16 }, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={t('common.loadingContent')}
      accessibilityState={{ busy: true }}
    >
      {Array.from({ length: rows }, (_v, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Skeleton width={56} height={56} radius={14} />
          <View style={{ flex: 1, gap: 8 }}>
            <Skeleton width="70%" height={14} />
            <Skeleton width="45%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}
