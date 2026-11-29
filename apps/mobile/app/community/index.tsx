// Community home — list of channels with member counts, last activity, and
// "+ Channel" CTA. Reachable from the (tabs)/community screen and via deep
// links.
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import { listChannels, joinChannel, type ChannelBrief } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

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
      contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <AppText style={{ ...typeScale.title, color: theme.text }}>{t('community.title')}</AppText>
        <Pressable
          onPress={() => router.push('/community/channels/create')}
          accessibilityRole="button"
          accessibilityLabel={t('community.createChannel')}
          style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: theme.primary }}
        >
          <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('community.newChannel')}</AppText>
        </Pressable>
      </View>

      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}

      {channels.length === 0 ? (
        <AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 32 }}>{t('community.noChannels')}</AppText>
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
          style={{ padding: 16, borderRadius: 12, gap: 4, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText style={{ color: theme.text, fontWeight: '700' }}>{c.name}</AppText>
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('community.members', { count: c.memberCount })}</AppText>
          </View>
          {c.description ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }} numberOfLines={1}>{c.description}</AppText> : null}
          <AppText style={{ color: theme.ai, fontWeight: '600', marginTop: 4 }}>{c.isMember ? t('community.open') : t('community.join')}</AppText>
        </Pressable>
      ))}
    </ScrollView>
  );
}
