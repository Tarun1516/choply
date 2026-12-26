// A glyph for each cooking unit, so "1 l" reads as a bottle of something and
// "2 tbsp" as a big spoon before the letters are read.
//
// Paths on Lucide's 24px grid (ISC). scale, weight, droplet, milk, glass-water,
// egg, sprout, package and pizza are Lucide icons, fetched through 21st.dev; the
// spoons, pinch, can and pieces are drawn here in the same stroke.
import React from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { unitKind, type UnitKind } from '@/lib/unitKind';

const PATHS: Record<UnitKind, string> = {
  g: 'M12 3v18m7-13l3 8a5 5 0 0 1-6 0zV7M3 7h1a17 17 0 0 0 8-2a17 17 0 0 0 8 2h1M5 8l3 8a5 5 0 0 1-6 0zV7m2 14h10',
  kg: 'M12 8a3 3 0 1 0 0-6a3 3 0 0 0 0 6zM6.5 8a2 2 0 0 0-1.905 1.46L2.1 18.5A2 2 0 0 0 4 21h16a2 2 0 0 0 1.925-2.54L19.4 9.5A2 2 0 0 0 17.48 8Z',
  ml: 'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z',
  l: 'M8 2h8M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2M7 15a6.47 6.47 0 0 1 5 0a6.47 6.47 0 0 0 5 0',
  cup: 'M5.116 4.104A1 1 0 0 1 6.11 3h11.78a1 1 0 0 1 .994 1.105L17.19 20.21A2 2 0 0 1 15.2 22H8.8a2 2 0 0 1-2-1.79zM6 12a5 5 0 0 1 6 0a5 5 0 0 0 6 0',
  tsp: 'M12 11c1.7 0 3-1.8 3-4s-1.3-4-3-4s-3 1.8-3 4s1.3 4 3 4zM12 11v10',
  tbsp: 'M12 13c3 0 5-2.4 5-5.5S15 2 12 2S7 4.4 7 7.5S9 13 12 13zM12 13v9',
  pcs: 'M12 3l4 7H8zM3 14h7v7H3zM17.5 21a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7z',
  dozen: 'M12 2C8 2 4 8 4 14a8 8 0 0 0 16 0c0-6-4-12-8-12',
  pinch: 'M12 4v.01M9 9v.01M15 9v.01M6 14v.01M12 14v.01M18 14v.01M9 19v.01M15 19v.01',
  bunch: 'M14 9.536V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4a4 4 0 0 0-4 4c0 2 1 3 1 5a5 5 0 0 1-1 3M4 9a5 5 0 0 1 8 4a5 5 0 0 1-8-4m1 12h14',
  packet: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zm1 .27V12M3.29 7L12 12l8.71-5M7.5 4.27l9 5.15',
  can: 'M19 5c0 1.66-3.13 3-7 3S5 6.66 5 5s3.13-3 7-3s7 1.34 7 3zM5 5v14c0 1.66 3.13 3 7 3s7-1.34 7-3V5M5 10c0 1.66 3.13 3 7 3s7-1.34 7-3',
  slice: 'M12 14l-1 1m2.75 3.25l-1.25 1.42m5.275-14.016a15.68 15.68 0 0 0-12.121 12.12M18.8 9.3a1 1 0 0 0 2.1 7.7M21.964 20.732a1 1 0 0 1-1.232 1.232l-18-5a1 1 0 0 1-.695-1.232A19.68 19.68 0 0 1 15.732 2.037a1 1 0 0 1 1.232.695z',
};

/** Decorative: the unit's letters are always printed or announced beside it. */
export default function UnitIcon({ unit, size = 18, color }: { unit: string | null | undefined; size?: number; color?: string }) {
  const theme = useTheme();
  const kind = unitKind(unit);
  if (!kind) return null;
  return (
    <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path d={PATHS[kind]} fill="none" stroke={color ?? theme.textSecondary} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
