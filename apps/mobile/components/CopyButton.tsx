// CopyButton — puts a link on the clipboard and says so on the button itself.
//
// The icon swaps to a check that draws itself, the label changes to "Copied to
// clipboard" and the plate turns to the confirmation tint, then it all settles
// back. Pattern after 21st.dev "Motion Copy Button" (motiondotdev), rebuilt on
// Reanimated and the app's own tokens. With Reduce Motion on, only the words,
// glyph and tint change.
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Animated, { FadeInDown, useAnimatedProps, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { duration, EASE_OUT } from '@/lib/motion/tokens';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';
import { t, translateLiteral } from '@/lib/i18n';

const RESET_AFTER_MS = 2200;
const CHECK_LENGTH = 24;
const AnimatedPath = Animated.createAnimatedComponent(Path);

function DrawnCheck({ color, animate }: { color: string; animate: boolean }) {
  const offset = useSharedValue(animate ? CHECK_LENGTH : 0);
  useEffect(() => {
    offset.value = animate ? withDelay(80, withTiming(0, { duration: duration.enter, easing: EASE_OUT })) : 0;
  }, [animate, offset]);
  const props = useAnimatedProps(() => ({ strokeDashoffset: offset.value }));
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <AnimatedPath
        d="M4 12l5 5L20 6"
        stroke={color}
        strokeWidth={2.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={CHECK_LENGTH}
        animatedProps={props}
      />
    </Svg>
  );
}

export interface CopyButtonProps {
  value: string;
  /** Label before copying. */
  label?: string;
  copiedLabel?: string;
  /** `filled` is for the one lead action on a screen. */
  variant?: 'filled' | 'outline';
  /** Hug the label instead of filling the column. */
  inline?: boolean;
  style?: StyleProp<ViewStyle>;
}

export default function CopyButton({ value, label, copiedLabel, variant = 'outline', inline, style }: CopyButtonProps) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  // A different link is a different thing to copy.
  useEffect(() => { setState('idle'); }, [value]);

  const copy = useCallback(async () => {
    let ok = false;
    try {
      ok = await Clipboard.setStringAsync(value);
    } catch {
      ok = false;
    }
    if (ok) haptics.success(); else haptics.warning();
    setState(ok ? 'copied' : 'failed');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), RESET_AFTER_MS);
  }, [value]);

  const filled = variant === 'filled' && state === 'idle';
  const fg = state === 'copied' ? theme.successText : state === 'failed' ? theme.error : filled ? theme.onFilled : theme.text;
  const bg = state === 'copied' ? theme.successSoft : filled ? theme.primary : theme.surface;
  const rule = state === 'copied' ? theme.success : state === 'failed' ? theme.error : filled ? theme.primary : theme.border;
  const text = state === 'copied'
    ? copiedLabel ?? t('common.copiedToClipboard')
    : state === 'failed'
      ? t('common.copyFailed')
      : translateLiteral(label ?? t('common.copyLink'));

  return (
    <MotionPressable
      onPress={() => void copy()}
      accessibilityRole="button"
      accessibilityLabel={text}
      style={[styles.plate, inline && styles.inline, { backgroundColor: bg, borderColor: rule }, style]}
    >
      <Animated.View
        key={state}
        entering={reduced || state === 'idle' ? undefined : FadeInDown.duration(duration.state).easing(EASE_OUT)}
        style={styles.content}
        accessibilityLiveRegion="polite"
      >
        <View style={styles.glyph}>
          {state === 'copied'
            ? <DrawnCheck color={fg} animate={!reduced} />
            : <Icon name={state === 'failed' ? 'alert-triangle' : 'copy'} size={18} color={fg} />}
        </View>
        <AppText style={[typeScale.titleMedium, styles.label, { color: fg }]}>{text}</AppText>
      </Animated.View>
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  plate: {
    minHeight: 48,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2],
    borderRadius: radius.control,
    borderWidth: 1,
  },
  inline: { alignSelf: 'flex-start', minHeight: 44 },
  content: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  glyph: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'center' },
});
