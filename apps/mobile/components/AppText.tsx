// AppText: the single Text wrapper for the app. It keeps React Native's
// Dynamic Type scaling on (never sets allowFontScaling=false) and clamps it per
// docs/11 §10.3 — display/title sizes stop at 130%, body copy at 160% — so the
// largest accessibility sizes enlarge text without breaking layouts.
import { StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';
import { SYSTEM_FONT } from '@/lib/theme/fonts';

const DISPLAY_THRESHOLD = 20;

export default function AppText({ style, maxFontSizeMultiplier, ...rest }: TextProps) {
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const size = typeof flat?.fontSize === 'number' ? flat.fontSize : 14;
  const multiplier = maxFontSizeMultiplier ?? (size >= DISPLAY_THRESHOLD ? 1.3 : 1.6);
  // System face first (San Francisco on iOS, sans-serif on Android); a caller
  // style that sets fontFamily overrides it because it comes later.
  return <Text {...rest} maxFontSizeMultiplier={multiplier} style={[{ fontFamily: SYSTEM_FONT }, style]} />;
}
