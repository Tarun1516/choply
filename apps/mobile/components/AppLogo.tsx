// AppLogo: the Uneats wordmark on its red plate (assets/logo-mark.png, cut from
// assets/logo/uneats.png). The image already spells the name, so nothing is set
// in type beside it.
import { Image, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppIcon } from '@/lib/illustrations';

export interface AppLogoProps {
  size?: 'sm' | 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}

/** Plate height; the width follows the artwork's ratio. */
const HEIGHT = { sm: 28, md: 40, lg: 64 } as const;
const RATIO = 3.2;

export default function AppLogo({ size = 'md', style }: AppLogoProps) {
  const height = HEIGHT[size];
  return (
    <View style={[{ flexDirection: 'row' }, style]} accessibilityRole="image" accessibilityLabel="Uneats">
      <Image source={AppIcon.logo} style={{ height, width: height * RATIO }} accessibilityIgnoresInvertColors />
    </View>
  );
}
