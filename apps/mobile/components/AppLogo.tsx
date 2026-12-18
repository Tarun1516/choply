// AppLogo: the Choply brand lockup. The mark is the stamped-disc icon
// (assets/logo/Choply_logo.png master, bundled as assets/icon.png): a red tile
// carrying the cream Choply wordmark. Next to it, a typographic wordmark.
//
// Type follows DESIGN.md: the scale caps at weight 600 and there are no
// tracked display wordmarks, so the lockup is 600 with normal tracking. The
// old 800-weight wordmark was the one documented anti-goal violation.
import { Image, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { AppIcon } from '@/lib/illustrations';
import AppText from '@/components/AppText';

export interface AppLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  style?: StyleProp<ViewStyle>;
}

const SIZE_MAP = {
  // The mark already carries its own ink tile, so no background is painted
  // behind it (the old theme.primarySoft square showed as a corner halo).
  sm: { mark: 32, font: 18, gap: 8 },
  md: { mark: 48, font: 26, gap: 8 },
  lg: { mark: 88, font: 38, gap: 12 },
} as const;

export default function AppLogo({ size = 'md', showWordmark = true, style }: AppLogoProps) {
  const theme = useTheme();
  const s = SIZE_MAP[size];
  return (
    <View
      style={[{ flexDirection: 'row', alignItems: 'center', gap: s.gap }, style]}
      accessibilityRole="image"
      accessibilityLabel="Choply"
    >
      <Image
        source={AppIcon.logo}
        style={{ width: s.mark, height: s.mark }}
        accessibilityIgnoresInvertColors
      />
      {showWordmark ? (
        <AppText style={{ color: theme.text, fontSize: s.font, fontWeight: '600' }}>
          Choply
        </AppText>
      ) : null}
    </View>
  );
}
