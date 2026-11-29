// Creator profile (FR-12.5) — GET /channels/creators/:id. Header with avatar
// (image or initials fallback), display name, bio, localized badge chips,
// cooked-times line and follower count; the channels this creator owns (tap →
// channel feed); and the follow/unfollow button (hidden for yourself, with a
// community.you chip). Follow toggles optimistically and revert on error.
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, View, Image } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
import PaywallSheet from '@/components/PaywallSheet';
import { CreatorBadges } from '@/app/community/components/CreatorCard';
import { fetchCreator, followCreator, unfollowCreator, isEntitlementError, type CreatorProfile } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export default function CreatorProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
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
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('common.back')} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Icon name="chevron-left" size={16} color={theme.ai} />
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.back')}</AppText>
        </Pressable>
        <AppText style={{ ...typeScale.titleMedium, color: theme.text, flex: 1 }} numberOfLines={1}>
          {profile?.displayName ?? t('community.creatorProfile')}
        </AppText>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <ActivityIndicator color={theme.primary} />
          <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText>
        </View>
      ) : !profile ? (
        <View style={{ padding: 16, alignItems: 'center', gap: 12 }}>
          <AppText style={{ color: theme.error, textAlign: 'center' }}>{error ?? t('common.empty')}</AppText>
          <Pressable
            onPress={() => { setLoading(true); void load(); }}
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
            style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: theme.primary }}
          >
            <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.retry')}</AppText>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
              <AppText style={{ color: theme.error }}>{error} — {t('common.tapToRetry')}</AppText>
            </Pressable>
          ) : null}

          {/* Header: avatar + name + badges + counts */}
          <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              {profile.avatarUrl ? (
                <Image
                  source={{ uri: profile.avatarUrl }}
                  accessibilityLabel={profile.displayName}
                  style={{ width: 64, height: 64, borderRadius: 32 }}
                />
              ) : (
                <View
                  style={{ width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primarySoft }}
                >
                  <AppText style={{ color: theme.primaryText, ...typeScale.display,}}>
                    {profile.displayName.slice(0, 1).toUpperCase() || '?'}
                  </AppText>
                </View>
              )}
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ color: theme.text, ...typeScale.title,}}>{profile.displayName}</AppText>
                <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
                  {t('community.cookedTimes', { count: profile.cookedCountBadge })} · {t('community.members', { count: profile.followers })}
                </AppText>
              </View>
            </View>

            <CreatorBadges badges={profile.badges} />

            {profile.bio ? <AppText style={{ color: theme.text, ...typeScale.body,lineHeight: 20 }}>{profile.bio}</AppText> : null}

            {profile.isSelf ? (
              <View style={{ alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.surfaceMuted, borderWidth: 1, borderColor: theme.border }}>
                <AppText style={{ color: theme.textSecondary, fontWeight: '700' }}>{t('community.you')}</AppText>
              </View>
            ) : (
              <Pressable
                onPress={() => void toggleFollow()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={profile.isFollowing ? t('community.unfollow') : t('community.follow')}
                style={{
                  marginTop: 4,
                  paddingVertical: 12,
                  borderRadius: 12,
                  alignItems: 'center',
                  backgroundColor: profile.isFollowing ? theme.surfaceMuted : theme.primary,
                  borderWidth: 1,
                  borderColor: profile.isFollowing ? theme.border : theme.primary,
                  opacity: busy ? 0.6 : 1,
                }}
              >
                {busy ? (
                  <ActivityIndicator color={profile.isFollowing ? theme.textSecondary : theme.onPrimary} />
                ) : (
                  <AppText style={{ color: profile.isFollowing ? theme.textSecondary : theme.onPrimary, ...typeScale.titleMedium }}>
                    {profile.isFollowing ? t('community.unfollow') : t('community.follow')}
                  </AppText>
                )}
              </Pressable>
            )}
          </View>

          {/* Channels this creator owns → channel feed */}
          {profile.channelsOwned.length > 0 ? (
            <View style={{ gap: 8 }}>
              <AppText style={{ color: theme.textSecondary, ...typeScale.body }}>
                {t('community.channelsOwned', { count: profile.channelsOwned.length })}
              </AppText>
              {profile.channelsOwned.map((ch) => (
                <Pressable
                  key={ch.id}
                  onPress={() => router.push(`/community/channels/${ch.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${ch.name} — ${t('community.open')}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: 16,
                    borderRadius: 12,
                    backgroundColor: theme.surface,
                    borderWidth: 1,
                    borderColor: theme.border,
                  }}
                >
                  <AppText style={{ color: theme.text, fontWeight: '600', flex: 1 }} numberOfLines={1}>#{ch.name}</AppText>
                  <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('community.open')}</AppText>
                </Pressable>
              ))}
            </View>
          ) : null}
        </ScrollView>
      )}

      <PaywallSheet visible={paywallVisible} trigger="creator_profile" onClose={() => setPaywallVisible(false)} />
    </View>
  );
}
