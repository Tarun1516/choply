// AnimatedNumber — a figure that counts to its value.
//
// Used for the money saved, the cooking streak and the Cooking IQ score: the
// one place in a data screen where motion is worth its cost, because the
// movement is the explanation (this number was different a second ago).
//
// Implementation note: RN text has no animatable prop, so the worklet ticks a
// shared value and pushes *rounded* integers back to React only when the
// integer actually changes. That is at most a few dozen renders across the
// animation instead of one per frame, and none at all when Reduce Motion is on.
import React, { useEffect, useState } from 'react';
import { Text, type TextProps } from 'react-native';
import {
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { EASE_OUT, duration as durationTokens } from './tokens';

export interface AnimatedNumberProps extends TextProps {
  value: number;
  /** Called with the integer currently on screen. Defaults to locale grouping. */
  format?: (value: number) => string;
  /** Override the tick duration in ms. */
  duration?: number;
  /** Delay before the count starts, in ms — stagger several figures. */
  delay?: number;
}

export default function AnimatedNumber({
  value,
  format = (v) => v.toLocaleString(),
  duration = durationTokens.count,
  delay = 0,
  style,
  ...props
}: AnimatedNumberProps) {
  const reduceMotion = useReducedMotion();
  const [shown, setShown] = useState(reduceMotion ? Math.round(value) : 0);
  const progress = useSharedValue(reduceMotion ? Math.round(value) : 0);

  useEffect(() => {
    if (reduceMotion) {
      setShown(Math.round(value));
      progress.set(Math.round(value));
      return;
    }
    const timer = setTimeout(() => {
      progress.set(withTiming(Math.round(value), { duration, easing: EASE_OUT }));
    }, delay);
    return () => clearTimeout(timer);
  }, [delay, duration, progress, reduceMotion, value]);

  useAnimatedReaction(
    () => Math.round(progress.get()),
    (current, previous) => {
      if (current !== previous) scheduleOnRN(setShown, current);
    },
    [progress],
  );

  return (
    <Text {...props} style={style} accessibilityLabel={format(Math.round(value))}>
      {format(shown)}
    </Text>
  );
}
