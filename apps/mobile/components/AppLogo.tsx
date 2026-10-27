// AppLogo: the Choply brand lockup. Uses the real App_logo.png display icon
// (assets/logo/App_logo.png master, bundled as assets/icon.png) next to a
// typographic wordmark. Used in onboarding, login, and marketing surfaces.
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
  sm: { mark: 32, font: 18, gap: 8, radius: 9 },
  md: { mark: 48, font: 26, gap: 8, radius: 13 },
  lg: { mark: 88, font: 38, gap: 12, radius: 22 },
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
        style={{ width: s.mark, height: s.mark, borderRadius: s.radius, backgroundColor: theme.primarySoft }}
        accessibilityIgnoresInvertColors
      />
      {showWordmark ? (
        <AppText style={{ color: theme.text, fontSize: s.font, fontWeight: '800', letterSpacing: 0.5 }}>
          Choply
        </AppText>
      ) : null}
    </View>
  );
}
