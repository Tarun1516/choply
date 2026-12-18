// Creator profile (FR-12.5) — GET /channels/creators/:id. Header with avatar
// (image or initials fallback), display name, bio, localized badge chips,
// cooked-times line and follower count; the channels this creator owns (tap →
// channel feed); and the follow/unfollow button (hidden for yourself, with a
// community.you chip). Follow toggles optimistically and revert on error.
//
// Presentation: Slack's profile view. A glyph-tiled header, then the portrait
// or initials disc beside the name and its counts, badges and bio as plain
// text, then the channels they own as # rows. Follow is the screen's single
// filled plate; once you follow it becomes a rule, so the state change is
// visible in the control's weight rather than in a colour.
import { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, Image, StyleSheet, Alert } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import PaywallSheet from '@/components/PaywallSheet';
import { CreatorBadges } from '@/app/community/components/CreatorCard';
import { fetchCreator, followCreator, unfollowCreator, isEntitlementError, type CreatorProfile } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Skeleton, { SkeletonList } from '@/components/Skeleton';
import { LoadError } from '@/components/LoadError';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

export default function CreatorProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<CreatorProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paywallVisible, setPaywallVisible] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetchCreator(id);
      setProfile(res);
      setError(null);
    } catch (e) {
      if (isEntitlementError(e)) setPaywallVisible(true);
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleFollow = useCallback(async () => {
    if (!profile || busy) return;
    const creatorId = profile.id;
    const wasFollowing = profile.isFollowing;
    // Optimistic flip; the server echoes the authoritative state + count.
    setBusy(true);
    setProfile((p) => (p ? { ...p, isFollowing: !wasFollowing } : p));
    try {
      const res = wasFollowing ? await unfollowCreator(creatorId) : await followCreator(creatorId);
      setProfile((p) => (p && p.id === creatorId ? { ...p, isFollowing: res.following, followers: res.followers } : p));
    } catch (e) {
      setProfile((p) => (p && p.id === creatorId ? { ...p, isFollowing: wasFollowing } : p));
      if (isEntitlementError(e)) setPaywallVisible(true);
      else Alert.alert(t('common.error'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setBusy(false);
    }
  }, [profile, busy]);

  return (
    <View style={[styles.root, { backgroundColor: theme.bg }]}>
      <ChoplyTopBar />
      <LinearGradient
        colors={gradients(theme, theme.mode).page}
        {...gradientDirections.toBottom}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />

      <View style={[styles.topRow, { paddingTop: Math.max(insets.top, 12) + spacing[2] }]}>
        <MotionPressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          style={styles.back}
        >
          <Icon name="chevron-left" size={18} color={theme.text} />
          <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t('common.back')}</AppText>
        </MotionPressable>
        <AppText variant="titleMedium" numberOfLines={1} style={styles.topTitle}>
          {profile?.displayName ?? t('community.creatorProfile')}
        </AppText>
      </View>

      {loading ? (
        <View style={styles.loadingPad}>
          <SkeletonList rows={1} />
          <Skeleton height={120} radius={radius.card} />
          <Skeleton height={64} radius={radius.card} />
        </View>
      ) : !profile ? (
        <View style={styles.loadingPad}>
          <LoadError
            message={error ?? t('common.empty')}
            onRetry={() => { setLoading(true); void load(); }}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          {error ? <LoadError message={error} onRetry={() => void load()} /> : null}

          {/* Header: portrait beside the name, counts, badges and bio as plain
              text on the page (no plate) — Slack's profile pane. */}
          <Reveal>
            <View style={styles.profileBlock}>
              <View style={styles.identity}>
                {profile.avatarUrl ? (
                  <Image
                    source={{ uri: profile.avatarUrl }}
                    accessibilityLabel={profile.displayName}
                    style={styles.avatar}
                  />
                ) : (
                  <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: theme.primarySoft }]}>
                    <AppText style={[typeScale.title, { color: theme.primaryText }]}>
                      {profile.displayName.slice(0, 1).toUpperCase() || '?'}
                    </AppText>
                  </View>
                )}
                <View style={styles.identityCopy}>
                  <AppText variant="title" numberOfLines={2}>{profile.displayName}</AppText>
                  <Meta tabular>
                    {t('community.cookedTimes', { count: profile.cookedCountBadge })}  ·  {t('community.members', { count: profile.followers })}
                  </Meta>
                </View>
              </View>

              <CreatorBadges badges={profile.badges} />

              {profile.bio ? <AppText variant="body" style={{ color: theme.text }}>{profile.bio}</AppText> : null}

              {profile.isSelf ? (
                <View style={[styles.youChip, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
                  <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('community.you')}</AppText>
                </View>
              ) : (
                <Button
                  label={profile.isFollowing ? t('community.unfollow') : t('community.follow')}
                  variant={profile.isFollowing ? 'support' : 'action'}
                  loading={busy}
                  disabled={busy}
                  onPress={() => void toggleFollow()}
                  style={styles.stretch}
                />
              )}
            </View>
          </Reveal>

          {/* Channels this creator owns → channel feed */}
          {profile.channelsOwned.length > 0 ? (
            <Reveal index={1}>
              <View style={styles.ownedBlock}>
                <View style={styles.ownedHead}>
                  <AppText variant="titleMedium">{t('community.channelsOwned', { count: profile.channelsOwned.length })}</AppText>
                </View>
                {profile.channelsOwned.map((ch, i) => (
                  <MotionPressable
                    key={ch.id}
                    onPress={() => { haptics.selection(); router.push(`/community/channels/${ch.id}`); }}
                    accessibilityRole="button"
                    accessibilityLabel={`${ch.name} — ${t('community.open')}`}
                    style={[
                      styles.channelRow,
                      i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    <Icon name="hash" size={18} color={theme.textSecondary} />
                    <AppText style={[typeScale.body, styles.flex, { color: theme.text }]} numberOfLines={1}>{ch.name}</AppText>
                    <View style={styles.openAffordance}>
                      <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('community.open')}</AppText>
                      <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                    </View>
                  </MotionPressable>
                ))}
              </View>
            </Reveal>
          ) : null}
        </ScrollView>
      )}

      <PaywallSheet visible={paywallVisible} trigger="creator_profile" onClose={() => setPaywallVisible(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingBottom: spacing[2],
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
  topTitle: { flex: 1 },
  loadingPad: { padding: spacing[4], gap: spacing[3] },
  content: { paddingHorizontal: spacing[4], paddingBottom: spacing[16], gap: spacing[6] },
  profileBlock: { gap: spacing[3] },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  avatar: { width: 64, height: 64, borderRadius: radius.pill },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  identityCopy: { flex: 1, gap: spacing[1] },
  youChip: {
    alignSelf: 'flex-start', paddingHorizontal: spacing[3], minHeight: 44,
    borderRadius: radius.control, borderWidth: 1, justifyContent: 'center',
  },
  ownedBlock: { gap: spacing[3] },
  ownedHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 },
  channelRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[2], minHeight: 44,
  },
  openAffordance: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  flex: { flex: 1 },
  stretch: { alignSelf: 'stretch' },
});
