// CitationChip — compact tappable source citation for discovery chat.
// Sources previously rendered as plain text lines; this gives them a real
// chip affordance (site + title, opens the URL). Copy-free: labels come from
// the server payload, so no new i18n keys are needed.
import { Pressable, Linking } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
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
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        alignSelf: 'flex-start',
        maxWidth: '100%',
        marginTop: 4,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 999,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.ai,
      }}
    >
      <AppText style={{ color: theme.ai, ...typeScale.captionStrong }} numberOfLines={1}>
        {citation.site}
      </AppText>
      <AppText style={{ color: theme.textSecondary, ...typeScale.caption,flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
        {citation.title}
      </AppText>
    </Pressable>
  );
}
