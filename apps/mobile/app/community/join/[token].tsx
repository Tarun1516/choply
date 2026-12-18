// Join a community by invite link: choply://community/join/<token>
//
// The token is the whole authority; the API checks that it is unexpired, not
// revoked and under its use cap, and returns the community to open. This
// screen is the landing for a shared link, so it explains itself before
// doing anything, then confirms before joining (a link opened by accident
// should not silently add you to a community).
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { Meta, Screen } from '@/components/ui';
import { joinCommunityByInvite } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';

import { t } from '@/lib/i18n';

export default function JoinCommunityScreen() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const theme = useTheme();
  const [state, setState] = useState<'idle' | 'joining' | 'done' | 'failed'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [communityId, setCommunityId] = useState<string | null>(null);

  const join = useCallback(async () => {
    if (!token) return;
    setState('joining');
    try {
      const res = await joinCommunityByInvite(token);
      setCommunityId(res.communityId);
      setState('done');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
      setState('failed');
    }
  }, [token]);

  useEffect(() => {
    if (state === 'done' && communityId) {
      // Land back in the hub, where the new community appears in the rail.
      const timer = setTimeout(() => router.replace('/community' as never), 900);
      return () => clearTimeout(timer);
    }
  }, [communityId, state]);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.card}>
        <View style={[styles.glyph, { backgroundColor: theme.surfaceMuted }]}>
          <Icon name="users" size={24} color={theme.text} />
        </View>
        <AppText variant="title">{t('community.inviteJoinTitle')}</AppText>
        <Meta>{t('community.inviteJoinBody')}</Meta>

        {state === 'joining' ? <ActivityIndicator color={theme.primary} /> : null}
        {state === 'done' ? (
          <View style={styles.statusRow}>
            <Icon name="check-circle" size={18} color={theme.success} />
            <AppText style={{ color: theme.success }}>{t('community.inviteJoined')}</AppText>
          </View>
        ) : null}
        {state === 'failed' ? (
          <View style={styles.statusRow}>
            <Icon name="alert-triangle" size={18} color={theme.error} />
            <AppText style={{ color: theme.error, flex: 1 }}>{error}</AppText>
          </View>
        ) : null}

        {state === 'idle' || state === 'failed' ? (
          <Button label={t('community.inviteJoinAction')} variant="action" onPress={() => void join()} />
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // No plate: an invite is a short statement, and a bordered card around four
  // lines is the lazy container. The glyph tile and the action carry it.
  card: { gap: spacing[3], alignItems: 'flex-start', marginTop: spacing[4] },
  glyph: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
});
