import React from 'react';
import { StyleSheet, type ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';
import { elevation, type ElevationLevel } from '@/lib/theme/surfaces';

interface CardProps extends ViewProps {
  /** Kept for call sites that predate the ramp; maps to level 2. */
  elevated?: boolean;
  padded?: boolean;
  /**
   * Where the card sits in the depth ramp: 0 flush (a ruled ledger row),
   * 1 the ordinary resting card, 2 a floating one.
   */
  level?: ElevationLevel;
}

/**
 * The surface plate.
 *
 * v2 gives it a real shadow ramp. Before this, a card and the page were the same
 * flat value separated by a hairline, which is why every screen read as a
 * wireframe. The hairline stays: it is what keeps the edge legible on the dark
 * stage, where shadows are nearly invisible.
 */
export default function Card({ style, elevated = false, padded = true, level, children, ...props }: CardProps) {
  const theme = useTheme();
  const resolved: ElevationLevel = level ?? (elevated ? 2 : 1);
  return (
    <Animated.View
      style={[
        styles.card,
        { backgroundColor: theme.surface, borderColor: theme.border },
        resolved > 0 ? elevation(resolved, theme, theme.mode) : null,
        padded && styles.padded,
        style,
      ]}
      {...props}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, borderWidth: 1 },
  padded: { padding: 16 },
});
