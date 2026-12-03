// AreaChart — the statistics chart: a smooth line over a gradient fill.
//
// Ported from Bklit UI's `area-chart` numbers, drawn with react-native-svg
// instead of d3 + motion:
//
//   gradient fill    series colour at 0.4 opacity → 0 at the baseline
//   line             2px, round joins, monotone cubic (never overshoots)
//   grid             1px dashed 4,4 at the theme's hairline
//   axis labels      12px, tabular figures, muted
//   reveal           1100ms clip wipe, cubic-bezier(0.85, 0, 0.15, 1)
//
// The reveal runs on the UI thread (an animated clip rect), so a scrub or a
// scroll never queues behind it. Reduce Motion skips straight to the end.
import React, { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { ClipPath, Defs, G, LinearGradient, Line, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import Animated, {
  Easing,
  useAnimatedProps,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { compactNumber, smoothAreaPath, smoothPath, type Point } from '@/lib/charts/geometry';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

export interface AreaChartPoint {
  /** Axis label, e.g. "Jan". */
  label: string;
  value: number;
}

export interface AreaChartProps {
  data: AreaChartPoint[];
  height?: number;
  /** Defaults to the theme's supporting accent (saffron) — money, streak, effort. */
  color?: string;
  /** Y-axis label formatter. Defaults to `1.5k`. */
  formatValue?: (value: number) => string;
  /** Show the dashed grid + y labels. Off for a dense sparkline look. */
  axes?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

const MARGIN = { top: 12, right: 8, bottom: 22, left: 36 };

export default function AreaChart({
  data,
  height = 168,
  color,
  formatValue = compactNumber,
  axes = true,
  style,
  accessibilityLabel,
}: AreaChartProps) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const series = color ?? theme.secondary;
  const [width, setWidth] = useState(0);
  // SVG gradient and clip ids are document-global: two charts on one screen
  // would otherwise both resolve to whichever rendered first. `useId` keeps them
  // unique per instance, and the colons are stripped because they are not legal
  // in a `url(#...)` reference.
  const uid = React.useId().replace(/[^a-zA-Z0-9]/g, '');
  const fillId = `area-fill-${uid}`;
  const clipId = `area-clip-${uid}`;
  const reveal = useSharedValue(reduceMotion ? 1 : 0);

  useEffect(() => {
    if (reduceMotion) {
      reveal.set(1);
      return;
    }
    reveal.set(withTiming(1, { duration: 1100, easing: Easing.bezier(0.85, 0, 0.15, 1) }));
  }, [reduceMotion, reveal]);

  const animatedProps = useAnimatedProps(() => ({ width: reveal.get() * width }));

  const plotW = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
  const values = data.map((d) => d.value);
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const tickCount = 4;

  const points: Point[] = data.map((d, i) => ({
    x: data.length > 1 ? (i / (data.length - 1)) * plotW : plotW / 2,
    y: plotH - ((d.value - min) / span) * plotH,
  }));

  const line = smoothPath(points);
  const area = smoothAreaPath(points, plotH);
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => min + (span / tickCount) * i);

  return (
    <View
      style={[{ height }, style]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="image"
      accessibilityLabel={
        accessibilityLabel ?? `Chart of ${data.length} points, from ${data[0]?.label ?? ''} to ${data[data.length - 1]?.label ?? ''}`
      }
    >
      {width > 0 ? (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={series} stopOpacity={0.4} />
              <Stop offset="1" stopColor={series} stopOpacity={0} />
            </LinearGradient>
            <ClipPath id={clipId}>
              <AnimatedRect x={MARGIN.left} y={0} width={plotW} height={height} animatedProps={animatedProps} />
            </ClipPath>
          </Defs>
          <G x={MARGIN.left} y={MARGIN.top}>
            {axes
              ? ticks.map((tick) => (
                  <G key={tick}>
                    <Line
                      x1={0}
                      x2={plotW}
                      y1={plotH - ((tick - min) / span) * plotH}
                      y2={plotH - ((tick - min) / span) * plotH}
                      stroke={theme.border}
                      strokeWidth={1}
                      strokeDasharray="4,4"
                    />
                    <SvgText
                      x={-8}
                      y={plotH - ((tick - min) / span) * plotH + 4}
                      fontSize={12}
                      fill={theme.textSecondary}
                      textAnchor="end"
                    >
                      {formatValue(tick)}
                    </SvgText>
                  </G>
                ))
              : null}
            <G clipPath={`url(#${clipId})`}>
              <Path d={area} fill={`url(#${fillId})`} />
              <Path d={line} stroke={series} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </G>
            {data.map((d, i) =>
              i % Math.ceil(data.length / 4) === 0 ? (
                <SvgText
                  key={`${d.label}-${i}`}
                  x={points[i]?.x ?? 0}
                  y={plotH + 16}
                  fontSize={12}
                  fill={theme.textSecondary}
                  textAnchor={i === 0 ? 'start' : i >= data.length - 1 ? 'end' : 'middle'}
                >
                  {d.label}
                </SvgText>
              ) : null,
            )}
          </G>
        </Svg>
      ) : null}
    </View>
  );
}
