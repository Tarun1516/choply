// Creator profile (FR-12.5) — GET /channels/creators/:id. Header with avatar
// (image or initials fallback), display name, bio, localized badge chips,
// cooked-times line and follower count; the channels this creator owns (tap →
// channel feed); and the follow/unfollow button (hidden for yourself, with a
// community.you chip). Follow toggles optimistically and revert on error.
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import PaywallSheet from '@/components/PaywallSheet';
import { CreatorBadges } from '@/app/community/components/CreatorCard';
import { fetchCreator, followCreator, unfollowCreator, isEntitlementError, type CreatorProfile } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel={t('common.back')}>
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{'‹ '}{t('common.back')}</Text>
        </Pressable>
        <Text style={{ fontSize: 17, fontWeight: '700', color: theme.text, flex: 1 }} numberOfLines={1}>
          {profile?.displayName ?? t('community.creatorProfile')}
        </Text>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <ActivityIndicator color={theme.primary} />
          <Text style={{ color: theme.textSecondary }}>{t('common.loading')}</Text>
        </View>
      ) : !profile ? (
        <View style={{ padding: 20, alignItems: 'center', gap: 10 }}>
          <Text style={{ color: theme.error, textAlign: 'center' }}>{error ?? t('common.empty')}</Text>
          <Pressable
            onPress={() => { setLoading(true); void load(); }}
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
            style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 12, backgroundColor: theme.primary }}
          >
            <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.retry')}</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
              <Text style={{ color: theme.error }}>{error} — {t('common.tapToRetry')}</Text>
            </Pressable>
          ) : null}

          {/* Header: avatar + name + badges + counts */}
          <View style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 10 }}>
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
                  <Text style={{ color: theme.primaryText, fontSize: 26, fontWeight: '700' }}>
                    {profile.displayName.slice(0, 1).toUpperCase() || '?'}
                  </Text>
                </View>
              )}
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.text, fontSize: 19, fontWeight: '700' }}>{profile.displayName}</Text>
                <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                  {t('community.cookedTimes', { count: profile.cookedCountBadge })} · {t('community.members', { count: profile.followers })}
                </Text>
              </View>
            </View>

            <CreatorBadges badges={profile.badges} />

            {profile.bio ? <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{profile.bio}</Text> : null}

            {profile.isSelf ? (
              <View style={{ alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.surfaceMuted, borderWidth: 1, borderColor: theme.border }}>
                <Text style={{ color: theme.textSecondary, fontWeight: '700' }}>{t('community.you')}</Text>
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
                  <Text style={{ color: profile.isFollowing ? theme.textSecondary : theme.onPrimary, fontWeight: '700', fontSize: 15 }}>
                    {profile.isFollowing ? t('community.unfollow') : t('community.follow')}
                  </Text>
                )}
              </Pressable>
            )}
          </View>

          {/* Channels this creator owns → channel feed */}
          {profile.channelsOwned.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text style={{ color: theme.textSecondary, fontWeight: '700', fontSize: 13 }}>
                {t('community.channelsOwned', { count: profile.channelsOwned.length })}
              </Text>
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
                    padding: 14,
                    borderRadius: 12,
                    backgroundColor: theme.surface,
                    borderWidth: 1,
                    borderColor: theme.border,
                  }}
                >
                  <Text style={{ color: theme.text, fontWeight: '600', flex: 1 }} numberOfLines={1}>#{ch.name}</Text>
                  <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('community.open')}</Text>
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
