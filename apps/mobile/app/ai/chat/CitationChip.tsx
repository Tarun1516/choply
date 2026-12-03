// CitationChip — compact tappable source citation for discovery chat.
// Sources previously rendered as plain text lines; this gives them a real
// chip affordance (site + title, opens the URL). Copy-free: labels come from
// the server payload, so no new i18n keys are needed.
//
// "Paper & Ink": a paper plate with a hairline and a `link` glyph. Nothing here
// is tinted — the glyph is what says "this leaves the app".
import { Pressable, Linking, StyleSheet } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface Citation {
  title: string;
  site: string;
  url: string;
}

export default function CitationChip({ citation }: { citation: Citation }) {
  const theme = useTheme();

  const open = () => {
    if (!/^https?:\/\//i.test(citation.url)) return;
    Linking.openURL(citation.url).catch(() => undefined);
  };

  return (
    <Pressable
      onPress={open}
      accessibilityRole="link"
      accessibilityLabel={`${citation.site} — ${citation.title}`}
      style={[styles.chip, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <Icon name="link" size={14} color={theme.textSecondary} />
      <AppText style={[typeScale.captionStrong, { color: theme.text }]} numberOfLines={1}>
        {citation.site}
      </AppText>
      <AppText style={[typeScale.caption, styles.title, { color: theme.textSecondary }]} numberOfLines={1} ellipsizeMode="tail">
        {citation.title}
      </AppText>
      <Icon name="arrow-up-right" size={14} color={theme.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    alignSelf: 'flex-start',
    maxWidth: '100%',
    marginTop: spacing[1],
    paddingHorizontal: spacing[3],
    minHeight: 44,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  title: { flexShrink: 1 },
});
