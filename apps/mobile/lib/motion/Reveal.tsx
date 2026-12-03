// Reveal — the one entrance animation in the app.
//
// A section or list row fades and rises 12pt as it mounts, with a small delay
// per index so a screen assembles instead of appearing. Past STAGGER_MAX rows
// the delay is capped: a staggered list that keeps the user waiting is worse
// than none.
//
// Reduce Motion drops the movement and keeps a plain fade, which still
// explains that the content was not there a moment ago.
import React, { useEffect } from 'react';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { EASE_OUT, STAGGER, STAGGER_MAX, duration } from './tokens';

export interface RevealProps {
  children: React.ReactNode;
  /** Position in a list — drives the stagger delay. */
  index?: number;
  /** Extra delay in ms, added to `index * STAGGER`. */
  delay?: number;
  /** How far the content rises, in pt. 0 keeps it a pure fade. */
  distance?: number;
  style?: React.ComponentProps<typeof Animated.View>['style'];
}

export default function Reveal({ children, index = 0, delay = 0, distance = 12, style }: RevealProps) {
  const reduceMotion = useReducedMotion();
  const rise = reduceMotion ? 0 : distance;
  const progress = useSharedValue(0);

  useEffect(() => {
    const wait = delay + Math.min(index, STAGGER_MAX) * STAGGER;
    // Start on the next frame so a fresh mount never paints at opacity 1
    // before dropping back to 0 (the "flashed then animated" look).
    const timer = setTimeout(() => {
      progress.set(withTiming(1, { duration: duration.enter, easing: EASE_OUT }));
    }, wait);
    return () => clearTimeout(timer);
  }, [delay, index, progress]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.get();
    return { opacity: p, transform: [{ translateY: (1 - p) * rise }] };
  });

  return <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>;
}
