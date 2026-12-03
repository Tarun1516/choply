// Top creators directory (FR-12.5) — GET /channels/creators ranked by
// aggregate cooked-count. Follow/Following toggles are optimistic and revert
// on failure; a 402 ENTITLEMENT_LIMIT opens the PaywallSheet (the follow
// surface is plan-gated upstream even though the current route isn't — we
// handle both). Tap a card → the creator profile screen.
//
// Presentation — "Paper & Ink". A directory: a quiet back row, a display
// heading with the roster size under it, then one plate per creator. No filled
// plates here on purpose — a row of Follow buttons must not outrank the names.
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, RefreshControl, View, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';

import ChoplyTopBar from '@/components/ChoplyTopBar';
import PaywallSheet from '@/components/PaywallSheet';
import CreatorCard from '@/app/community/components/CreatorCard';
import { listCreators, followCreator, unfollowCreator, isEntitlementError, type CreatorSummary } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';

import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta } from '@/components/ui';
import Reveal from '@/lib/motion/Reveal';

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
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <FlatList
        contentContainerStyle={styles.content}
        data={creators}
        keyExtractor={(c) => c.id}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
            tintColor={theme.primary}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <Reveal>
              <View style={styles.titleCopy}>
                <AppText variant="display">{t('community.creatorsTitle')}</AppText>
                {creators.length > 0 ? (
                  <Meta tabular>{`${creators.length} ${creators.length === 1 ? 'creator' : 'creators'}`}</Meta>
                ) : null}
              </View>
            </Reveal>
            {loading ? <SkeletonList rows={5} /> : null}
            {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
          </View>
        }
        ListEmptyComponent={
          loading || error ? null : <EmptyState icon="users" title={t('community.noCreators')} />
        }
        renderItem={({ item, index }) => (
          <Reveal index={index} distance={8}>
            <CreatorCard
              creator={item}
              followBusy={pendingId === item.id}
              onPress={() => router.push(`/community/creators/${item.id}`)}
              onToggleFollow={() => void toggleFollow(item)}
            />
          </Reveal>
        )}
      />

      <PaywallSheet visible={paywallVisible} trigger="community_creators" onClose={() => setPaywallVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topRow: { paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
  back: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    alignSelf: 'flex-start', minHeight: 44,
  },
  content: { paddingHorizontal: spacing[4], paddingBottom: spacing[16], gap: spacing[3] },
  header: { gap: spacing[4], paddingBottom: spacing[2] },
  titleCopy: { gap: spacing[1] },
});
