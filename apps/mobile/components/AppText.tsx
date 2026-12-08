import React from 'react';
import { Text as RNText, StyleSheet, type TextProps } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { translateLiteral, useAppLanguage } from '@/lib/i18n';


type Tone = 'primary' | 'secondary' | 'ink' | 'action' | 'ai' | 'inverse' | 'onPhoto';

interface Props extends TextProps {
  tone?: Tone;
  variant?: keyof typeof typeScale;
  tabular?: boolean;
}

/** Single text primitive — system face, semantic tone, one type scale. */
export default function AppText({ style, tone = 'primary', variant, tabular, children, ...props }: Props) {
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
  return (
    <RNText
      style={[
        styles.base,
        { color: colors[tone] },
        variant ? typeScale[variant] : null,
        tabular && { fontVariant: ['tabular-nums'] },
        style,
        // Tamizh is a complete script, not a decorative accent. Use ELCOT
        // Vellore for every AppText instance while that locale is active so
        // headings, labels and body copy all render in the same family.
        //
        // This must come AFTER `style`: screens routinely pass
        // `typeScale.body`, and that object carries fontFamily "Inter". If the
        // locale override ran first, the screen's own style would put Inter
        // back on top and ELCOT would never actually reach the glyphs.
        locale === 'ta' ? { fontFamily: fontFamily.tamil } : null,
      ]}
      {...props}
    >
      {typeof children === 'string' ? translateLiteral(children) : children}
    </RNText>
  );
}

const styles = StyleSheet.create({
  base: { fontSize: 16, lineHeight: 24 },
});
