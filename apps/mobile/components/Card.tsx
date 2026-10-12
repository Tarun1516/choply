// Card: surface container with rounded corners and themed border. Used as
// the base surface for content blocks throughout the app (recipe cards,
// settings rows, dialog bodies).
import { type ReactNode } from 'react';
import { View, type ViewStyle, type StyleProp } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface CardProps {
  children: ReactNode;
  /** Visual elevation. 'flat' = no border, 'outlined' = 1px border, 'raised' = border + soft bg. */
  variant?: 'flat' | 'outlined' | 'raised';
  /** Override outer padding. Default 16. */
  padding?: number;
  style?: StyleProp<ViewStyle>;
  /** A11y: announces the card as a single unit. */
  accessibilityLabel?: string;
}

export default function Card({
  children,
  variant = 'outlined',
  padding = 16,
  style,
  accessibilityLabel,
}: CardProps) {
  const theme = useTheme();
  const styles = makeStyles(theme, variant, padding);
  return (
    <View
      style={[styles.card, style]}
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="summary"
    >
      {children}
    </View>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>, variant: CardProps['variant'], padding: number) {
  return {
    card: {
      backgroundColor: variant === 'flat' ? 'transparent' : theme.surface,
      borderRadius: 16,
      padding,
      borderWidth: variant === 'outlined' || variant === 'raised' ? 1 : 0,
      borderColor: theme.border,
    },
  };
}
