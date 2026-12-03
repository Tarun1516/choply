// SegmentedControl — a pill that slides between options.
//
// KokonutUI's `smooth-tab` numbers: a pill track (radius = full, 4pt padding)
// with a spring-driven indicator at stiffness 420 / damping 38. Two details
// make it read as one object rather than two:
//
//   * the indicator travels on a spring, and
//   * each label's colour interpolates on that same progress, so the text
//     darkens into white exactly as the pill slides under it.
//
// The label used to be TWO stacked copies of the same text — a resting tint and
// an inverted tint fading in over it. During the transition the white copy sat
// over the light track at partial opacity, which measured 1.24:1, and any frame
// where the pill had not yet arrived left the selected label white-on-paper.
// One label with an animated colour cannot fall out of step with the pill.
//
// Options are equal-width, so the indicator's geometry is pure arithmetic —
// no per-item measurement, and no reflow when a label is long.
import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

const AnimatedText = Animated.createAnimatedComponent(AppText);
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedControlOption<T>[];
  value: T;
  onChange: (next: T) => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const PADDING = 2;
const HEIGHT = 48;
// KokonutUI's `smooth-tab` spring, stiffness/damping form. Reanimated 4 defaults
// a spring's mass to 4, so pin it to 1 or this reads as molasses.
const PILL_SPRING = { stiffness: 420, damping: 38, mass: 1 };

export default function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  style,
  accessibilityLabel,
}: SegmentedControlProps<T>) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const progress = useSharedValue(index);

  React.useEffect(() => {
    if (reduceMotion) {
      progress.set(index);
      return;
    }
    progress.set(withSpring(index, PILL_SPRING));
  }, [index, progress, reduceMotion]);

  return (
    <View
      style={[
        styles.track,
        { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
        style,
      ]}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
    >
      {options.map((opt, i) => {
        const selected = opt.value === value;
        return (
          <MotionPressable
            key={opt.value}
            onPress={() => { if (!selected) { haptics.selection(); onChange(opt.value); } }}
            style={styles.item}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={opt.label}
            hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
          >
            <SegmentFill
              progress={progress}
              index={i}
              selected={selected}
              ink={theme.ink}
              label={opt.label}
              restColor={theme.textSecondary}
              activeColor={theme.onInverseSurface}
              animate={!reduceMotion}
            />
          </MotionPressable>
        );
      })}
    </View>
  );
}

/** One segment: its own fill and its own label, on one shared progress value.
 *
 *  The controller used to draw a single absolute pill and slide it under the
 *  labels. That is prettier, but it makes the label's legibility depend on
 *  another view's geometry: if the indicator is missing, mis-measured or
 *  mid-flight, a white label sits on the pale track (1.24:1). Here the fill and
 *  the text are the same element, so whatever the animation does, the contrast
 *  between them is fixed by construction.
 */
function SegmentFill({
  progress,
  index,
  selected,
  ink,
  label,
  restColor,
  activeColor,
  animate,
}: {
  progress: SharedValue<number>;
  index: number;
  selected: boolean;
  ink: string;
  label: string;
  restColor: string;
  activeColor: string;
  animate: boolean;
}) {
  const fill = useAnimatedStyle(() => ({
    backgroundColor: animate
      ? interpolateColor(progress.get(), [index - 0.7, index, index + 0.7], ['rgba(0,0,0,0)', ink, 'rgba(0,0,0,0)'])
      : selected
        ? ink
        : 'rgba(0,0,0,0)',
  }));
  const text = useAnimatedStyle(() => ({
    color: animate
      ? interpolateColor(progress.get(), [index - 0.7, index, index + 0.7], [restColor, activeColor, restColor])
      : selected
        ? activeColor
        : restColor,
  }));

  return (
    <Animated.View style={[styles.fill, fill]}>
      <AnimatedText style={[typeScale.body, styles.label, text]} numberOfLines={1}>
        {label}
      </AnimatedText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: PADDING,
    overflow: 'hidden',
  },
  item: { flex: 1, height: HEIGHT - PADDING * 2 },
  fill: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 999 },
  label: { fontWeight: '600' },
});
