import React from 'react';
import { Text as RNText, StyleSheet, type TextProps } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';

type Tone = 'primary' | 'secondary' | 'ink' | 'action' | 'ai' | 'inverse' | 'onPhoto';

interface Props extends TextProps {
  tone?: Tone;
  variant?: keyof typeof typeScale;
  tabular?: boolean;
}

/** Single text primitive — system face, semantic tone, one type scale. */
export default function AppText({ style, tone = 'primary', variant, tabular, children, ...props }: Props) {
  const theme = useTheme();
  const colors: Record<Tone, string> = {
    primary: theme.text,
    secondary: theme.textSecondary,
    ink: theme.ink,
    action: theme.primaryText,
    ai: theme.ai,
    inverse: theme.onInverseSurface,
    onPhoto: theme.onPhoto,
  };
  return (
    <RNText
      style={[
        styles.base,
        { color: colors[tone] },
        variant ? typeScale[variant] : null,
        tabular && { fontVariant: ['tabular-nums'] },
        style,
      ]}
      {...props}
    >
      {children}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: { fontSize: 16, lineHeight: 24 },
});
