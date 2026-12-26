// Toggle: the app's switch, drawn from the palette.
//
// This replaces React Native's `Switch`. `Switch` renders the platform control,
// and on web that is a native input whose accent colour comes from the browser
// (blue) rather than from `trackColor` — which is how an "Enable" switch could
// appear in a colour that exists nowhere in the design system, next to a button
// that did not match it. Owning the pixels removes both the OS/browser accent
// and the mismatch: there is exactly one on-colour, and it is the secondary.
//
// Geometry is a capsule by construction (the track's radius is half its own
// height), so it keeps its shape whatever the radius tokens become.
import { useCallback, useEffect } from 'react';
import { Pressable, View, StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { haptics } from '@/lib/haptics';
import AppText from '@/components/AppText';

const TRACK_W = 52;
const TRACK_H = 32;
const THUMB = 24;
const PAD = (TRACK_H - THUMB) / 2;
const TRAVEL = TRACK_W - THUMB - PAD * 2;

export interface ToggleProps {
  value: boolean;
  onValueChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  /** A11y label override. */
  accessibilityLabel?: string;
  testID?: string;
}

export default function Toggle({
  value,
  onValueChange,
  label,
  disabled = false,
  accessibilityLabel,
  testID,
}: ToggleProps) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    progress.set(withTiming(value ? 1 : 0, { duration: reduced ? 0 : 180 }));
  }, [progress, reduced, value]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: PAD + progress.get() * TRAVEL }],
  }));

  const onPress = useCallback(() => {
    if (disabled) return;
    haptics.selection();
    onValueChange(!value);
  }, [disabled, onValueChange, value]);

  return (
    <View style={styles.row}>
      {label ? (
        <AppText
          style={[
            typeScale.bodyLarge,
            { color: disabled ? theme.textSecondary : theme.text, flex: 1, marginRight: spacing[3] },
          ]}
        >
          {label}
        </AppText>
      ) : null}
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ checked: value, disabled }}
        testID={testID}
        hitSlop={8}
        style={styles.press}
      >
        <View
          style={[
            styles.track,
            {
              // Off is structure — the same hairline as every card border. On is
              // the primary action colour, the same one the filled button beside
              // it uses, so the switch can never read as a foreign blue control.
              backgroundColor: value ? theme.primary : theme.border,
              opacity: disabled ? 0.45 : 1,
            },
          ]}
        >
          <Animated.View style={[styles.thumb, { backgroundColor: theme.surface }, thumbStyle]} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  // The 52x32 control is the target, grown by hitSlop to a comfortable area.
  press: { width: TRACK_W, height: TRACK_H, justifyContent: 'center' },
  track: { width: TRACK_W, height: TRACK_H, borderRadius: radius.pill, justifyContent: 'center' },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    // A hairline keeps the thumb visible at the off position, where a pure white
    // thumb on a pale track would otherwise disappear.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(20,10,8,0.10)',
  },
});
