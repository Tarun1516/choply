// AnimatedPressable — every tappable surface in the app goes through this.
//
// Reanimated can drive a `Pressable`'s style only through a createAnimated
// Component wrapper, and wrapping it in one place is what keeps press feedback
// identical on every screen: the scale starts on press-in (the latency a person
// perceives) and settles on a spring when the finger lifts.
import React, { useCallback } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { usePressSpring } from './usePressSpring';

export const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface MotionPressableProps extends Omit<PressableProps, 'style'> {
  style?: StyleProp<ViewStyle>;
  /** How far it shrinks while held. */
  scale?: number;
  /** Pass false for a non-interactive surface that still needs the touch handlers. */
  feedback?: boolean;
}

export default function MotionPressable({
  style,
  scale,
  feedback = true,
  onPressIn,
  onPressOut,
  children,
  ...props
}: MotionPressableProps) {
  const press = usePressSpring(scale, feedback);

  const handleIn = useCallback<NonNullable<PressableProps['onPressIn']>>(
    (event) => {
      press.onPressIn();
      onPressIn?.(event);
    },
    [onPressIn, press],
  );

  const handleOut = useCallback<NonNullable<PressableProps['onPressOut']>>(
    (event) => {
      press.onPressOut();
      onPressOut?.(event);
    },
    [onPressOut, press],
  );

  return (
    <AnimatedPressable {...props} onPressIn={handleIn} onPressOut={handleOut} style={[style, press.style]}>
      {children}
    </AnimatedPressable>
  );
}
