// Community tab (F12): my channels + discover; opens channel feeds.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, FlatList, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { listChannels, type ChannelBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';

export default function CommunityTabScreen() {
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
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={channels}
      keyExtractor={(c) => c.id}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 22, fontWeight: '700' }}>{t('community.title')}</Text>
            <Pressable
              onPress={() => router.push('/community/channels/create')}
              accessibilityRole="button"
              accessibilityLabel={t('community.createChannel')}
              style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 }}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('community.newChannel')}</Text>
            </Pressable>
          </View>
          {/* FR-12.5 — top creators directory entry. */}
          <Pressable
            onPress={() => router.push('/community/creators')}
            accessibilityRole="button"
            accessibilityLabel={t('community.creatorsTitle')}
            style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 16 }}>👨‍🍳</Text>
              <Text style={{ fontWeight: '700', color: theme.text }}>{t('community.creatorsTitle')}</Text>
            </View>
            <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('community.open')} ›</Text>
          </Pressable>
        </View>
      }
      ListEmptyComponent={
        <EmptyState image={Illustrations.communityEmpty} title={error ?? t('community.noChannels')} />
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={async () => {
            // FR-12.2 — non-members must join before viewing private channels.
            if (!item.isMember) {
              try {
                const { joinChannel } = await import('@/lib/endpoints');
                await joinChannel(item.id);
                await load();
              } catch {
                // fall through; the channel screen surfaces join requests.
              }
            }
            router.push(`/community/channels/${item.id}`);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${item.name} — ${t('community.members', { count: item.memberCount })}`}
          style={{ padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '600' }}>{item.name}</Text>
            <Text style={{ color: theme.textSecondary }}>{t('community.members', { count: item.memberCount })}</Text>
          </View>
          {item.description ? <Text style={{ color: theme.textSecondary }} numberOfLines={1}>{item.description}</Text> : null}
          <Text style={{ color: theme.ai, fontWeight: '600', marginTop: 6 }}>{item.isMember ? t('community.open') : t('community.join')}</Text>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}
