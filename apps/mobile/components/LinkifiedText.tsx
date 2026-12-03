// LinkifiedText: renders text with auto-detected URLs turned into tappable
// links. Stays in the React Native core (no link lib dep).
import { type StyleProp, type TextStyle } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

const URL_RE = /\bhttps?:\/\/[^\s<>"]+|www\.[^\s<>"]+/gi;

export interface LinkifiedTextProps {
  text: string;
  onLinkPress?: (url: string) => void;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}

export default function LinkifiedText({ text, onLinkPress, style, numberOfLines }: LinkifiedTextProps) {
  const theme = useTheme();
  const chunks: Array<{ value: string; isLink: boolean }> = [];
  let lastIndex = 0;
  for (const match of text.matchAll(URL_RE)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) chunks.push({ value: text.slice(lastIndex, idx), isLink: false });
    const url = match[0];
    chunks.push({ value: url, isLink: true });
    lastIndex = idx + url.length;
  }
  if (lastIndex < text.length) chunks.push({ value: text.slice(lastIndex), isLink: false });

  return (
    <AppText style={[{ color: theme.text, ...typeScale.body,lineHeight: 20 }, style]} numberOfLines={numberOfLines}>
      {chunks.map((c, i) =>
        c.isLink ? (
          <AppText
            key={i}
            style={{ color: theme.primaryText, textDecorationLine: 'underline' }}
            onPress={() => onLinkPress?.(c.value)}
            accessibilityRole="link"
          >
            {c.value}
          </AppText>
        ) : (
          <AppText key={i}>{c.value}</AppText>
        ),
      )}
    </AppText>
  );
}
