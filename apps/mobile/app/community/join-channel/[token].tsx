// Join a channel by its unique invite link: uneats://community/channel/<token>
//
// The token is the whole authority: the API resolves it (hashed) to the ONE
// channel it was minted for — it can never join a different channel or
// community (the invite row carries the channel id). The screen names the
// channel before joining so a link opened by accident never silently adds the
// cook somewhere.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { Meta, Screen } from '@/components/ui';
import { joinChannelByInvite, previewChannelInvite } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';

export default function JoinChannelScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const theme = useTheme();
  const [preview, setPreview] = useState<{ channelId: string; name: string; kind: string } | null>(null);
  const [state, setState] = useState<'loading' | 'idle' | 'joining' | 'done' | 'requested' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [channelId, setChannelId] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { setState('failed'); setError(t('community.channelInviteInvalid')); return; }
    let alive = true;
    void previewChannelInvite(token)
      .then((r) => { if (alive) { setPreview(r); setState('idle'); } })
      .catch((e) => { if (alive) { setError(errorMessage(e)); setState('failed'); } });
    return () => { alive = false; };
  }, [token]);

  const join = useCallback(async () => {
    if (!token) return;
    setState('joining');
    try {
      const res = await joinChannelByInvite(token);
      setChannelId(res.channelId);
      // Where the channel approves people, a member's link files a request.
      setState(res.status === 'pending' ? 'requested' : 'done');
    } catch (e) {
      setError(errorMessage(e));
      setState('failed');
    }
  }, [token]);

  useEffect(() => {
    if (state !== 'done' || !channelId) return;
    const timer = setTimeout(() => {
      router.replace({ pathname: '/community/channels/[id]', params: { id: channelId, name: preview?.name ?? '' } } as never);
    }, 700);
    return () => clearTimeout(timer);
  }, [channelId, preview?.name, state]);

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <View style={styles.card}>
        <View style={[styles.glyph, { backgroundColor: theme.surfaceMuted }]}>
          <Icon name={preview?.kind === 'group' ? 'users' : 'hash'} size={24} color={theme.text} />
        </View>
        <AppText variant="title">{t('community.channelInviteJoinTitle')}</AppText>
        <Meta>{preview ? `# ${preview.name}` : t('community.channelInviteJoinBody')}</Meta>

        {state === 'loading' || state === 'joining' ? <ActivityIndicator color={theme.primary} /> : null}
        {state === 'done' ? (
          <View style={styles.statusRow}>
            <Icon name="check-circle" size={18} color={theme.success} />
            <AppText style={{ color: theme.success }}>{t('community.channelInviteJoined')}</AppText>
          </View>
        ) : null}
        {state === 'requested' ? (
          <View style={styles.statusRow}>
            <Icon name="clock" size={18} color={theme.warningText} />
            <AppText style={{ color: theme.warningText, flex: 1 }}>{t('community.joinRequestSent')}</AppText>
          </View>
        ) : null}
        {state === 'failed' ? (
          <View style={styles.statusRow}>
            <Icon name="alert-triangle" size={18} color={theme.error} />
            <AppText style={{ color: theme.error, flex: 1 }}>{error ?? t('community.channelInviteInvalid')}</AppText>
          </View>
        ) : null}

        {state === 'idle' || state === 'failed' ? (
          <Button label={t('community.channelInviteJoinAction')} variant="action" onPress={() => void join()} />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3], alignItems: 'flex-start', marginTop: spacing[4] },
  glyph: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
