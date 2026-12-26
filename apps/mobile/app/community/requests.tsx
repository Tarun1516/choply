// DM requests — the hub's Request corner.
//
// When a cook whose DM policy is "Accept on message" receives a first message,
// it lands here instead of in their conversation list: who is asking, when,
// and three explicit choices — Accept (opens the conversation), Decline (the
// sender is told the request was declined and cannot re-ask until the
// setting changes), Block (also adds the sender to user_blocks, so they can
// never message again). Every request also appears in the notification center
// and the inbox feed; this screen is the fast path the hub's corner opens.
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import ProfileAvatar from '@/components/ProfileAvatar';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { listDmRequests, respondDmRequest, type DmRequest } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';
import { notifyBadgeChanged } from '@/lib/notificationBadge';
import { t } from '@/lib/i18n';

export default function DmRequestsScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<DmRequest[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listDmRequests();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const respond = useCallback(async (req: DmRequest, action: 'accept' | 'decline' | 'block') => {
    if (busyId) return;
    haptics.selection();
    setBusyId(req.id);
    try {
      await respondDmRequest(req.id, action);
      setRows((prev) => prev.filter((r) => r.id !== req.id));
      notifyBadgeChanged();
      if (action === 'accept') {
        router.push({ pathname: '/community/channels/[id]', params: { id: req.channelId, name: req.displayName } } as never);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  }, [busyId]);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.head}>
        <AppText variant="display">{t('community.requestsTitle')}</AppText>
        <Meta>{rows.length ? `${rows.length}` : t('community.requestsEmpty')}</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!loaded ? <SkeletonList rows={3} /> : null}

      {loaded && rows.length === 0 && !error ? (
        <EmptyState icon="inbox" title={t('community.requestsEmpty')} />
      ) : (
        <ScrollView
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={theme.primary} />}
          showsVerticalScrollIndicator={false}
        >
          {rows.map((req) => (
            <View key={req.id} style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={styles.who}>
                <ProfileAvatar uri={req.avatarUrl} name={req.displayName} size={40} />
                <View style={{ flex: 1, gap: 1 }}>
                  <AppText variant="titleMedium" numberOfLines={1}>{req.displayName}</AppText>
                  <Meta numberOfLines={1}>
                    {[req.username ? `@${req.username}` : null, new Date(req.createdAt).toLocaleString()].filter(Boolean).join(', ')}
                  </Meta>
                </View>
              </View>
              <View style={styles.actions}>
                <Button
                  label={t('community.requestAccept')}
                  variant="support"
                  small
                  loading={busyId === req.id}
                  disabled={Boolean(busyId)}
                  onPress={() => void respond(req, 'accept')}
                  style={styles.flex}
                />
                <Button
                  label={t('community.requestDecline')}
                  variant="outline"
                  small
                  disabled={Boolean(busyId)}
                  onPress={() => void respond(req, 'decline')}
                  style={styles.flex}
                />
                <Button
                  label={t('community.requestBlock')}
                  variant="quiet"
                  small
                  disabled={Boolean(busyId)}
                  onPress={() => void respond(req, 'block')}
                />
              </View>
            </View>
          ))}
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing[1], paddingBottom: spacing[3] },
  list: { gap: spacing[2], paddingBottom: spacing[10] },
  card: { gap: spacing[3], padding: spacing[4], borderRadius: radius.card, borderWidth: 1 },
  who: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  flex: { flex: 1 },
});
