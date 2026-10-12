// CitationChip — compact tappable source citation for discovery chat.
// Sources previously rendered as plain text lines; this gives them a real
// chip affordance (site + title, opens the URL). Copy-free: labels come from
// the server payload, so no new i18n keys are needed.
import { Pressable, Text, Linking } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
        gap: 6,
        alignSelf: 'flex-start',
        maxWidth: '100%',
        marginTop: 4,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 999,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.ai,
      }}
    >
      <Text style={{ color: theme.ai, fontWeight: '700', fontSize: 12 }} numberOfLines={1}>
        {citation.site}
      </Text>
      <Text style={{ color: theme.textSecondary, fontSize: 12, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="tail">
        {citation.title}
      </Text>
    </Pressable>
  );
}
