// SubtitleOverlay (FR-3.2, docs/11): live captions rendered as white text on
// a 70% black scrim — for both AI speech and recognized user speech.
//
// C8 — uses design tokens via `useTheme()` instead of hardcoded hex literals.
// §9 — Reduce Transparency swaps the translucent scrim for an opaque one so the
// captions never sit over mixed video content.
import { View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useAccessibilityPrefs } from '@/lib/theme/useAccessibilityPrefs';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

const OPAQUE_SCRIM = 'rgba(0,0,0,0.95)';

interface Props {
  /** Current spoken line; null hides the overlay entirely. */
  text: string | null;
  /** Who is speaking — AI lines get a teal speaker chip. */
  fromUser?: boolean;
}

export default function SubtitleOverlay({ text, fromUser = false }: Props) {
  const theme = useTheme();
  const { reduceTransparency } = useAccessibilityPrefs();
  if (!text?.trim()) return null;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 12,
        right: 12,
        bottom: 84,
        backgroundColor: reduceTransparency ? OPAQUE_SCRIM : theme.scrim,
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
      accessibilityLiveRegion="polite"
      accessibilityLabel={text}
    >
      <AppText style={{ ...typeScale.liveSubtitle, color: theme.onScrim, textAlign: 'center' }}>
        {!fromUser ? <AppText style={{ color: theme.ai, fontWeight: '700' }}>Choply </AppText> : null}
        {text}
      </AppText>
    </View>
  );
}
