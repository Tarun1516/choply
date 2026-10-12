// Community home — list of channels with member counts, last activity, and
// "+ Channel" CTA. Reachable from the (tabs)/community screen and via deep
// links.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { listChannels, joinChannel, type ChannelBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function CommunityHomeScreen() {
  const theme = useTheme();
  const [channels, setChannels] = useState<ChannelBrief[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listChannels();
      setChannels(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('community.title')}</Text>
        <Pressable
          onPress={() => router.push('/community/channels/create')}
          accessibilityRole="button"
          accessibilityLabel={t('community.createChannel')}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: theme.primary }}
        >
          <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('community.newChannel')}</Text>
        </Pressable>
      </View>

      {error ? <Text style={{ color: theme.error }}>{error}</Text> : null}

      {channels.length === 0 ? (
        <Text style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 30 }}>{t('community.noChannels')}</Text>
      ) : null}

      {channels.map((c) => (
        <Pressable
          key={c.id}
          onPress={async () => {
            if (!c.isMember) {
              try {
                await joinChannel(c.id);
                await load();
              } catch {
                /* join will surface from the channel screen */
              }
            }
            router.push(`/community/channels/${c.id}`);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${c.name} — ${c.memberCount} members`}
          style={{ padding: 14, borderRadius: 12, gap: 4, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ color: theme.text, fontWeight: '700' }}>{c.name}</Text>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('community.members', { count: c.memberCount })}</Text>
          </View>
          {c.description ? <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>{c.description}</Text> : null}
          <Text style={{ color: theme.ai, fontWeight: '600', marginTop: 4 }}>{c.isMember ? t('community.open') : t('community.join')}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
