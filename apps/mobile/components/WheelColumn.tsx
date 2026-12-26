// One digit wheel, the alarm-clock kind: 0-9, the middle row is the value.
// Drag it, tap a digit, or step it with a screen reader.
import React, { useCallback, useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type ViewStyle } from 'react-native';
import AppText from '@/components/AppText';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';

export const WHEEL_ROW = 44;
const ROWS_SHOWN = 5;
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

// The browser has no snapToInterval; CSS scroll snapping does the same job.
const webSnap = (Platform.OS === 'web' ? { scrollSnapType: 'y mandatory' } : null) as ViewStyle | null;
const webSnapRow = (Platform.OS === 'web' ? { scrollSnapAlign: 'center' } : null) as ViewStyle | null;

export default function WheelColumn({ value, onChange, label }: {
  value: number; onChange: (digit: number) => void; label: string;
}) {
  const theme = useTheme();
  const scroller = useRef<ScrollView>(null);
  // The digit the wheel is resting on. A change that came from the wheel must
  // not scroll it again under the finger.
  const shown = useRef(value);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollTo = useCallback((digit: number, animated: boolean) => {
    shown.current = digit;
    scroller.current?.scrollTo({ y: digit * WHEEL_ROW, animated });
  }, []);

  useEffect(() => {
    if (value !== shown.current) scrollTo(value, true);
  }, [scrollTo, value]);

  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); }, []);

  // Read the row once the wheel stops: the web never reports a momentum end,
  // and reading mid-flight would report every digit passed on the way.
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = e.nativeEvent.contentOffset.y;
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      const digit = Math.max(0, Math.min(9, Math.round(y / WHEEL_ROW)));
      if (digit === shown.current) return;
      shown.current = digit;
      haptics.selection();
      onChange(digit);
    }, 120);
  };

  const step = (to: number) => {
    const digit = (to + 10) % 10;
    haptics.selection();
    scrollTo(digit, true);
    onChange(digit);
  };

  return (
    <View style={styles.column}>
      <View
        style={styles.window}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: String(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(value + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
      >
        <View pointerEvents="none" style={[styles.band, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]} />
        <ScrollView
          ref={scroller}
          style={webSnap}
          contentContainerStyle={styles.rows}
          showsVerticalScrollIndicator={false}
          snapToInterval={WHEEL_ROW}
          decelerationRate="fast"
          nestedScrollEnabled
          scrollEventThrottle={16}
          onScroll={onScroll}
          // The first position is set once the rows exist.
          onLayout={() => scrollTo(value, false)}
        >
          {DIGITS.map((d) => (
            <Pressable key={d} onPress={() => step(d)} style={[styles.row, webSnapRow]} accessibilityLabel={`${label} ${d}`}>
              <AppText
                tabular
                style={[
                  d === value ? typeScale.title : typeScale.titleMedium,
                  { color: d === value ? theme.text : theme.textSecondary, opacity: d === value ? 1 : 0.6 },
                ]}
              >
                {d}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1, alignItems: 'center' },
  window: { height: WHEEL_ROW * ROWS_SHOWN, alignSelf: 'stretch' },
  band: {
    position: 'absolute', left: 0, right: 0, top: WHEEL_ROW * 2, height: WHEEL_ROW,
    borderRadius: radius.control, borderWidth: 1,
  },
  rows: { paddingVertical: WHEEL_ROW * 2 },
  row: { height: WHEEL_ROW, alignItems: 'center', justifyContent: 'center' },
});
