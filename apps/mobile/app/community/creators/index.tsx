// Top creators directory (FR-12.5) — GET /channels/creators ranked by
// aggregate cooked-count. Follow/Following toggles are optimistic and revert
// on failure; a 402 ENTITLEMENT_LIMIT opens the PaywallSheet (the follow
// surface is plan-gated upstream even though the current route isn't — we
// handle both). Tap a card → the creator profile screen.
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router } from 'expo-router';
import PaywallSheet from '@/components/PaywallSheet';
import CreatorCard from '@/app/community/components/CreatorCard';
import { listCreators, followCreator, unfollowCreator, isEntitlementError, type CreatorSummary } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export default function CreatorsDirectoryScreen() {
  const theme = useTheme();
  const [creators, setCreators] = useState<CreatorSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listCreators();
      setCreators(res.data ?? []);
      setError(null);
    } catch (e) {
      if (isEntitlementError(e)) setPaywallVisible(true);
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleFollow = useCallback(
    async (creator: CreatorSummary) => {
      if (pendingId !== null) return;
      const wasFollowing = creator.isFollowing;
      // Optimistic: flip immediately, revert on error (brief: follow wiring).
      setPendingId(creator.id);
      setCreators((prev) => prev.map((c) => (c.id === creator.id ? { ...c, isFollowing: !wasFollowing } : c)));
      try {
        const res = wasFollowing ? await unfollowCreator(creator.id) : await followCreator(creator.id);
        setCreators((prev) => prev.map((c) => (c.id === creator.id ? { ...c, isFollowing: res.following } : c)));
      } catch (e) {
        setCreators((prev) => prev.map((c) => (c.id === creator.id ? { ...c, isFollowing: wasFollowing } : c)));
        if (isEntitlementError(e)) setPaywallVisible(true);
        else Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.unknown'));
      } finally {
        setPendingId(null);
      }
    },
    [pendingId],
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('common.back')} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="chevron-left" size={16} color={theme.ai} />
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.back')}</AppText>
        </Pressable>
        <AppText style={{ ...typeScale.title, color: theme.text, flex: 1 }}>{t('community.creatorsTitle')}</AppText>
      </View>

      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: 'center', gap: 8 }}>
          <ActivityIndicator color={theme.primary} />
          <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText>
        </View>
      ) : (
        <FlatList
          contentContainerStyle={{ padding: 16, paddingTop: 4, gap: 12 }}
          data={creators}
          keyExtractor={(c) => c.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load().finally(() => setRefreshing(false));
              }}
            />
          }
          ListHeaderComponent={
            error ? (
              <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
                <AppText style={{ color: theme.error, marginBottom: 4 }}>{error} — {t('common.tapToRetry')}</AppText>
              </Pressable>
            ) : null
          }
          ListEmptyComponent={<AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 40 }}>{t('community.noCreators')}</AppText>}
          renderItem={({ item }) => (
            <CreatorCard
              creator={item}
              followBusy={pendingId === item.id}
              onPress={() => router.push(`/community/creators/${item.id}`)}
              onToggleFollow={() => void toggleFollow(item)}
            />
          )}
        />
      )}

      <PaywallSheet visible={paywallVisible} trigger="community_creators" onClose={() => setPaywallVisible(false)} />
    </View>
  );
}
