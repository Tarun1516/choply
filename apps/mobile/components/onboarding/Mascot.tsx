// Pip, Uneats's mascot: a small cooking pot. Original artwork drawn here, so it
// takes the theme's colours and can react to what the cook is doing.
//
// The mood is the only input. A change of mood hops the lid once; at rest the
// pot bobs and blinks. With reduced motion it holds still and only the face
// changes.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue,
  withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';
import { useTheme } from '@/lib/theme/ThemeProvider';

export type PipMood = 'hello' | 'think' | 'cheer';

const EASE = Easing.out(Easing.cubic);

export default function Mascot({ mood = 'hello', size = 120, label }: { mood?: PipMood; size?: number; label: string }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const bob = useSharedValue(0);
  const hop = useSharedValue(0);
  const [blink, setBlink] = useState(false);

  useEffect(() => {
    if (reduced) return;
    bob.set(withRepeat(withSequence(
      withTiming(-4, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
      withTiming(0, { duration: 1100, easing: Easing.inOut(Easing.sin) }),
    ), -1));
  }, [bob, reduced]);

  useEffect(() => {
    if (reduced) return;
    hop.set(withSequence(withTiming(1, { duration: 180, easing: EASE }), withTiming(0, { duration: 320, easing: EASE })));
  }, [mood, hop, reduced]);

  useEffect(() => {
    if (reduced) return;
    let open: ReturnType<typeof setTimeout> | undefined;
    const every = setInterval(() => {
      setBlink(true);
      open = setTimeout(() => setBlink(false), 140);
    }, 3400);
    return () => { clearInterval(every); if (open) clearTimeout(open); };
  }, [reduced]);

  const body = useAnimatedStyle(() => ({ transform: [{ translateY: bob.get() }] }));
  const lid = useAnimatedStyle(() => ({
    transform: [{ translateY: -hop.get() * size * 0.12 }, { rotate: `${hop.get() * -9}deg` }],
  }));

  const ink = '#2B2524';
  const height = size;
  const box = { position: 'absolute' as const, left: 0, top: 0 };

  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ width: size, height }}>
      <Animated.View style={[{ width: size, height }, body]}>
        <Svg width={size} height={height} viewBox="0 0 120 120" style={box}>
          {/* handles, then the pot */}
          <Path d="M22 62 H12 a8 8 0 0 0 0 16 H22" fill="none" stroke={theme.text} strokeWidth={5} strokeLinecap="round" />
          <Path d="M98 62 h10 a8 8 0 0 1 0 16 H98" fill="none" stroke={theme.text} strokeWidth={5} strokeLinecap="round" />
          <Path d="M20 52 H100 V86 a22 22 0 0 1 -22 22 H42 a22 22 0 0 1 -22 -22 Z" fill={theme.primary} />
          {mood === 'cheer' || blink ? (
            <>
              <Path d="M39 72 q7 -8 14 0" fill="none" stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round" />
              <Path d="M67 72 q7 -8 14 0" fill="none" stroke="#FFFFFF" strokeWidth={4} strokeLinecap="round" />
            </>
          ) : (
            <>
              <Circle cx={46} cy={71} r={8} fill="#FFFFFF" />
              <Circle cx={74} cy={71} r={8} fill="#FFFFFF" />
              <Circle cx={mood === 'think' ? 49 : 47} cy={mood === 'think' ? 68 : 72} r={4} fill={ink} />
              <Circle cx={mood === 'think' ? 77 : 73} cy={mood === 'think' ? 68 : 72} r={4} fill={ink} />
            </>
          )}
          <Ellipse cx={34} cy={84} rx={6} ry={4} fill="#FFFFFF" opacity={0.3} />
          <Ellipse cx={86} cy={84} rx={6} ry={4} fill="#FFFFFF" opacity={0.3} />
          {mood === 'cheer' ? (
            <Path d="M50 83 q10 16 20 0 Z" fill={ink} />
          ) : mood === 'think' ? (
            <Path d="M54 89 h12" stroke={ink} strokeWidth={4} strokeLinecap="round" />
          ) : (
            <Path d="M50 85 q10 10 20 0" fill="none" stroke={ink} strokeWidth={4} strokeLinecap="round" />
          )}
        </Svg>
        <Animated.View style={[box, lid]}>
          <Svg width={size} height={height} viewBox="0 0 120 120">
            <Path d="M22 52 C28 34 92 34 98 52 Z" fill={theme.text} />
            <Rect x={15} y={48} width={90} height={8} rx={4} fill={theme.text} />
            <Circle cx={60} cy={32} r={7} fill={theme.missing} />
          </Svg>
        </Animated.View>
      </Animated.View>
    </View>
  );
}
