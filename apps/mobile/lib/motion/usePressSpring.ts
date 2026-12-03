// Press feedback for anything tappable.
//
// Feedback on press-in, commit on press-out: the scale starts the moment the
// finger lands, because that is the latency a person actually perceives. The
// release uses a spring so a fast tap still settles instead of snapping.
//
// Reduce Motion keeps the colour/opacity change (which explains the state) and
// drops the scale — fewer and gentler, not zero.
import { useCallback } from 'react';
import {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { EASE_OUT, PRESS_SCALE, duration, spring } from './tokens';

export interface PressSpring {
  /** Spread on the pressable: `style={[..., press.style]}`. */
  style: ReturnType<typeof useAnimatedStyle>;
  onPressIn: () => void;
  onPressOut: () => void;
  /** True while the finger is down — for callers that also fade something. */
  pressed: { get(): number; set(value: number): void };
}

/**
 * @param scale How far the element shrinks while held. Defaults to 0.97.
 * @param enabled Pass false for elements that are not pressable (or when the
 *                caller drives the value itself, e.g. a drag).
 */
export function usePressSpring(scale: number = PRESS_SCALE, enabled = true): PressSpring {
  const reduceMotion = useReducedMotion();
  const active = enabled && !reduceMotion;
  const held = useSharedValue(0);

  const style = useAnimatedStyle(() => {
    if (!active) return { transform: [{ scale: 1 }] };
    return { transform: [{ scale: 1 - held.get() * (1 - scale) }] };
  });

  const onPressIn = useCallback(() => {
    if (!active) return;
    held.set(withTiming(1, { duration: duration.press, easing: EASE_OUT }));
  }, [active, held]);

  const onPressOut = useCallback(() => {
    if (!active) return;
    held.set(withSpring(0, spring.snap));
  }, [active, held]);

  return { style, onPressIn, onPressOut, pressed: held };
}
