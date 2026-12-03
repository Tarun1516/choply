// RingGauge — one number, drawn as a ring. The Cooking IQ score and any
// "how much of the goal" figure use this.
//
// Bklit's `ring-chart` numbers: 12pt stroke, a 6pt gap to the inner radius, and
// a 1100ms sweep. Drawn here as a single dash-offset on one `Circle`, which is
// the cheapest possible way to animate a ring — no arc paths, no layout.
import React, { useEffect } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, G } from 'react-native-svg';
import Animated, { Easing, useAnimatedProps, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { circleLength } from '@/lib/charts/geometry';
import AppText from '@/components/AppText';
import { typeScale } from '@/lib/theme/type';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface RingGaugeProps {
  /** 0..1. Values outside are clamped. */
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  /** Contents of the ring: usually the score and its caption. */
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export default function RingGauge({
  value,
  size = 148,
  stroke = 12,
  color,
  children,
  style,
  accessibilityLabel,
}: RingGaugeProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const radius = (size - stroke) / 2;
  const circumference = circleLength(radius);
  const sweep = useSharedValue(reduceMotion ? clamped : 0);

  useEffect(() => {
    if (reduceMotion) {
      sweep.set(clamped);
      return;
    }
    sweep.set(withTiming(clamped, { duration: 1100, easing: Easing.bezier(0.85, 0, 0.15, 1) }));
  }, [clamped, reduceMotion, sweep]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - sweep.get()),
  }));

  return (
    <View
      style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, style]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel ?? `${Math.round(clamped * 100)} percent`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
    >
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        {/* The track is the hairline; the value is the series colour. */}
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={radius} stroke={theme.border} strokeWidth={stroke} fill="none" />
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={color ?? theme.ai}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
            strokeDasharray={`${circumference}, ${circumference}`}
            animatedProps={animatedProps}
          />
        </G>
      </Svg>
      <View style={{ alignItems: 'center', gap: 2 }}>{children ?? <AppText style={typeScale.title}>{Math.round(clamped * 100)}</AppText>}</View>
    </View>
  );
}
