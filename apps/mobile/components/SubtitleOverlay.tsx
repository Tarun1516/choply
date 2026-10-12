// SubtitleOverlay (FR-3.2, docs/11): live captions rendered as white text on
// a 70% black scrim — for both AI speech and recognized user speech.
//
// C8 — uses design tokens via `useTheme()` instead of hardcoded hex literals.
import { View, Text } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

interface Props {
  /** Current spoken line; null hides the overlay entirely. */
  text: string | null;
  /** Who is speaking — AI lines get a teal speaker chip. */
  fromUser?: boolean;
}

export default function SubtitleOverlay({ text, fromUser = false }: Props) {
  const theme = useTheme();
  if (!text?.trim()) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 84,
        backgroundColor: theme.scrim,
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
    >
      <Text style={{ color: theme.textInverse, fontSize: 16, lineHeight: 22, textAlign: 'center' }}>
        {!fromUser ? <Text style={{ color: theme.ai, fontWeight: '700' }}>Choply </Text> : null}
        {text}
      </Text>
    </View>
  );
}
