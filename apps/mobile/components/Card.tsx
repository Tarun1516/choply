import React from 'react';
import { View, StyleSheet, type ViewProps } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';

interface CardProps extends ViewProps {
  elevated?: boolean;
  padded?: boolean;
}

/** Flat plate with a hairline rule — no stacked drop shadows. */
export default function Card({ style, elevated = false, padded = true, children, ...props }: CardProps) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
          // Elevated is a surface step, never a colored halo.
          ...(elevated ? { backgroundColor: theme.surfaceMuted } : {}),
        },
        padded && styles.padded,
        style,
      ]}
      {...props}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.card,
    borderWidth: 1,
  },
  padded: { padding: 16 },
});
