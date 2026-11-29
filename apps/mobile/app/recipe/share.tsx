// Share-link manager + cook-together start (F6). Lists existing grants,
// creates new ones, revokes with one tap. Public viewers hit /v1/public/r/:token;
// the raw token is only ever shown once at creation (server stores hashes).
import { useCallback, useEffect, useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator, ScrollView, Share } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/client';
import { joinCookTogether } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface ShareLinkRow {
  id: string;
  permission: string;
  state: string;
  expiresAt: string | null;
  revokedAt: string | null;
  viewCount: number;
  createdAt: string;
  url: string | null;
}

export default function ShareScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [links, setLinks] = useState<ShareLinkRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // FR-6.2 join-via-link: recipients paste the session id + join code the
  // host shares (deep-link auto-join is the planned upgrade).
  const [joinId, setJoinId] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);

  const join = useCallback(async () => {
    if (!joinId.trim() || !joinCode.trim()) return;
    setJoining(true);
    try {
      await joinCookTogether(joinId.trim(), joinCode.trim());
      router.push(`/cook-together/${joinId.trim()}`);
    } catch (e) {
      Alert.alert(t('sharing.joinFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setJoining(false);
    }
  }, [joinId, joinCode]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<{ data: ShareLinkRow[] }>(`/recipes/${id}/share-links`);
      setLinks(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const createLink = useCallback(async () => {
    if (!id) return;
    setBusy(true);
    try {
      const res = await api.post<{ token: string; url: string; permission: string; expiresAt: string | null }>(
        `/recipes/${id}/share-links`,
        { permission: 'view' },
        `sl-${id}-${Date.now()}`,
      );
      track(ANALYTICS_EVENTS.shareLinkCreated, { permission: res.permission });
      // Optimistically show the fresh link (raw URL exists only now).
      setLinks((prev) => [
        { id: `new-${res.token}`, permission: res.permission, state: 'active', expiresAt: res.expiresAt, revokedAt: null, viewCount: 0, createdAt: new Date().toISOString(), url: res.url },
        ...prev.filter((l) => l.url !== null),
      ]);
      await Share.share({ message: t('recipe.shareMessage', { url: res.url }) });
      void load();
    } catch (e) {
      Alert.alert(t('recipe.couldNotCreateShareLink'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [id, load]);

  const revoke = useCallback(
    async (linkId: string) => {
      Alert.alert(t('recipe.revokeLinkTitle'), t('recipe.revokeLinkBody'), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('sharing.revoke'),
          style: 'destructive',
          onPress: async () => {
            try {
              await api.del(`/recipes/${id}/share-links/${linkId}`);
              void load();
            } catch (e) {
              Alert.alert(t('recipe.revokeFailed'), e instanceof Error ? e.message : t('errors.unknown'));
            }
          },
        },
      ]);
    },
    [id, load],
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <AppText style={{ ...typeScale.title,}}>{t('recipe.shareThisRecipe')}</AppText>
      <AppText style={{ color: theme.textSecondary }}>{t('recipe.shareBody')}</AppText>
      <Pressable onPress={createLink} disabled={busy} style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('sharing.createLink')}</AppText>}
      </Pressable>
      {error ? <AppText style={{ color: theme.error }}>{error}</AppText> : null}
      {loading ? <ActivityIndicator /> : null}
      {!loading && links.length === 0 && !error ? <AppText style={{ color: theme.textSecondary }}>{t('recipe.noLinksYet')}</AppText> : null}
      {links.map((l) => (
        <View key={l.id} style={{ padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          {l.url ? (
            <Pressable onPress={() => void Share.share({ message: l.url! })}>
              <AppText numberOfLines={2} style={{ color: theme.ai }}>{l.url} — {t('recipe.tapToSend')}</AppText>
            </Pressable>
          ) : (
            <AppText numberOfLines={1} style={{ color: theme.textSecondary }}>
              {t('recipe.linkCreated', { date: new Date(l.createdAt).toLocaleDateString(), views: l.viewCount })}
            </AppText>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppText style={{ color: l.state === 'active' ? theme.success : l.state === 'expired' ? theme.warningText : theme.error, fontWeight: '600', textTransform: 'capitalize' }}>
              {l.state}
            </AppText>
            <AppText style={{ color: theme.textSecondary }}>{l.permission.replace('_', ' ')}</AppText>
            {l.state === 'active' && !l.url ? (
              <Pressable onPress={() => void revoke(l.id)}>
                <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('sharing.revoke')}</AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      ))}
      <Pressable onPress={() => router.back()}>
        <AppText style={{ textAlign: 'center', color: theme.textSecondary, paddingVertical: 8 }}>{t('common.done')}</AppText>
      </Pressable>

      {/* FR-6.2 join a shared cook-together session with id + code */}
      <View style={{ padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
        <AppText style={{ fontWeight: '700', color: theme.text }}>{t('sharing.joinTitle')}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('sharing.joinBody')}</AppText>
        <TextInput
          value={joinId}
          onChangeText={setJoinId}
          placeholder={t('sharing.joinSessionPlaceholder')}
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, color: theme.text, backgroundColor: theme.bg }}
        />
        <TextInput
          value={joinCode}
          onChangeText={setJoinCode}
          placeholder={t('sharing.joinCodePlaceholder')}
          placeholderTextColor={theme.textSecondary}
          autoCapitalize="none"
          style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, color: theme.text, backgroundColor: theme.bg }}
        />
        <Pressable onPress={() => void join()} disabled={joining || !joinId.trim() || !joinCode.trim()} style={{ padding: 12, borderRadius: 10, alignItems: 'center', backgroundColor: theme.ai, opacity: joining || !joinId.trim() || !joinCode.trim() ? 0.5 : 1 }}>
          {joining ? <ActivityIndicator color={theme.onAi} /> : <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{t('sharing.joinAction')}</AppText>}
        </Pressable>
      </View>
    </ScrollView>
  );
}
