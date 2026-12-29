import React from 'react';
import { Text as RNText, StyleSheet, type TextProps, type TextStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { familyForWeight, fontFamily, typeScale } from '@/lib/theme/type';
import { translateLiteral, useAppLanguage } from '@/lib/i18n';


type Tone = 'primary' | 'secondary' | 'ink' | 'action' | 'ai' | 'inverse' | 'onPhoto';

interface Props extends TextProps {
  tone?: Tone;
  variant?: keyof typeof typeScale;
  tabular?: boolean;
}

/** Single text primitive — JetBrains Mono, semantic tone, one type scale.
 *
 *  Text is not selectable by default. On web every text node is selectable
 *  unless it says otherwise, so pressing a label to open a row dragged a
 *  selection across the whole card and left a highlighted square behind.
 *  Read-only values that are meant to be copied pass `selectable`. */
export default function AppText({ style, tone = 'primary', variant, tabular, selectable = false, children, ...props }: Props) {
  const theme = useTheme();
  const locale = useAppLanguage();
  const colors: Record<Tone, string> = {
    primary: theme.text,
    secondary: theme.textSecondary,
    ink: theme.ink,
    action: theme.primaryText,
    ai: theme.ai,
    inverse: theme.onInverseSurface,
    onPhoto: theme.onPhoto,
  };
  const flat = StyleSheet.flatten<TextStyle>([styles.base, { color: colors[tone] }, variant ? typeScale[variant] : null,
    tabular && { fontVariant: ['tabular-nums' as const] }, style]);
  // Tamil has its own face; otherwise an explicit weight selects the matching
  // JetBrains Mono file, because custom fonts do not synthesise weights.
  const family = locale === 'ta'
    ? fontFamily.tamil
    : familyForWeight(flat.fontWeight === '400' ? undefined : flat.fontWeight) ?? flat.fontFamily ?? fontFamily.system;
  return (
    <RNText
      selectable={selectable}
      style={[flat, { fontFamily: family, fontWeight: '400' }]}
      {...props}
    >
      {typeof children === 'string' ? translateLiteral(children) : children}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: { fontSize: 16, lineHeight: 24 },
});
