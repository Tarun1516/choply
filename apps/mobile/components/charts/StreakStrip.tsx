// StreakStrip — a year of cooking, one cell per day, like a contribution graph.
//
// The only chart that fits 365 data points on a phone, and the only one that
// makes a streak feel like an achievement rather than a number. Bklit's heatmap
// cell geometry: 1pt gap, 2.5pt corner radius, a five-step ramp.
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface StreakDay {
  /** ISO date, used for the accessibility label. */
  date: string;
  /** 0 = nothing cooked, 1+ = meals cooked that day. */
  count: number;
}

export interface StreakStripProps {
  days: StreakDay[];
  cell?: number;
  /** Days per row; 7 keeps weeks as rows and reads as a calendar month. */
  columns?: number;
  style?: StyleProp<ViewStyle>;
  /** Colour of the highest step. Defaults to the supporting accent. */
  color?: string;
}

export default function StreakStrip({ days, cell = 14, columns = 7, style, color }: StreakStripProps) {
  const theme = useTheme();
  const top = color ?? theme.secondary;
  // Five steps, the lowest being the empty cell — the ramp reads as intensity,
  // and an empty day is a visible cell, not a hole.
  const ramp = [
    theme.surfaceMuted,
    withAlpha(top, 0.22),
    withAlpha(top, 0.42),
    withAlpha(top, 0.66),
    withAlpha(top, 1),
  ];
  const peak = Math.max(1, ...days.map((d) => d.count));

  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, maxWidth: columns * (cell + 4) }, style]}>
      {days.map((day) => {
        const step = day.count === 0 ? 0 : Math.min(4, Math.ceil((day.count / peak) * 4));
        return (
          <View
            key={day.date}
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${day.date}: ${day.count === 0 ? 'nothing cooked' : `${day.count} cooked`}`}
            style={{ width: cell, height: cell, borderRadius: 3, backgroundColor: ramp[step] ?? theme.surfaceMuted }}
          />
        );
      })}
    </View>
  );
}

/** `#RRGGBB` or `rgba(...)` → an `rgba()` at the given alpha. */
function withAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (color.startsWith('rgba(')) {
    return color.replace(/,\s*[\d.]+\)$/, `, ${alpha})`);
  }
  if (color.startsWith('rgb(')) {
    return color.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
  }
  return color;
}
