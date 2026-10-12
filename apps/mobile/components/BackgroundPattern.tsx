// BackgroundPattern: a subtle decorative background using stacked translucent
// views (avoids SVG/image dependencies). Tones come from theme tokens.
import { View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface BackgroundPatternProps {
  variant?: 'dots' | 'wave' | 'mesh';
  opacity?: number;
}

export default function BackgroundPattern({ variant = 'dots', opacity = 0.18 }: BackgroundPatternProps) {
  const theme = useTheme();
  if (variant === 'dots') {
    return (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          flexDirection: 'row',
          flexWrap: 'wrap',
          padding: 8,
        }}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {Array.from({ length: 60 }).map((_, i) => (
          <View
            key={i}
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              margin: 12,
              backgroundColor: theme.primary,
              opacity,
            }}
          />
        ))}
      </View>
    );
  }
  if (variant === 'wave') {
    return (
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          opacity,
        }}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {Array.from({ length: 6 }).map((_, i) => (
          <View
            key={i}
            style={{
              position: 'absolute',
              top: 40 + i * 80,
              left: -40,
              right: -40,
              height: 60,
              borderRadius: 30,
              backgroundColor: theme.ai,
              opacity: 0.3,
            }}
          />
        ))}
      </View>
    );
  }
  // mesh: two large blobs
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <View
        style={{
          position: 'absolute',
          top: -60,
          right: -60,
          width: 220,
          height: 220,
          borderRadius: 110,
          backgroundColor: theme.primary,
          opacity,
        }}
      />
      <View
        style={{
          position: 'absolute',
          bottom: -80,
          left: -60,
          width: 260,
          height: 260,
          borderRadius: 130,
          backgroundColor: theme.ai,
          opacity,
        }}
      />
    </View>
  );
}
