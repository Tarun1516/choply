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

/** Single text primitive — system face, semantic tone, one type scale.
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
  return (
    <RNText
      selectable={selectable}
      style={[
        styles.base,
        { color: colors[tone] },
        variant ? typeScale[variant] : null,
        tabular && { fontVariant: ['tabular-nums'] },
        style,
        // Tamizh is a complete script, not a decorative accent. Use the
        // bundled Tamil face for every AppText instance while that locale is
        // active so headings, labels and body copy all render in the same
        // family.
        //
        // This must come AFTER `style`: screens routinely pass
        // `typeScale.body`, and that object carries fontFamily "Inter". If the
        // locale override ran first, the screen's own style would put Inter
        // back on top and the Tamil face would never reach the glyphs.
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
