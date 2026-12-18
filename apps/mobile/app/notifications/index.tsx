// Notifications inbox (Phase 3).
//
// Rows are CONTENT-FREE by design: each one points at a message (channel +
// post), so the server never had to read it. The screen decrypts the message
// preview locally when it opens it; the row itself only says who did what.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { listNotifications, markAllNotificationsRead, markNotificationRead, type AppNotification } from '@/lib/endpoints';

export default function NotificationsScreen() {
  const theme = useTheme();
  const [rows, setRows] = useState<AppNotification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listNotifications();
      setRows(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const open = useCallback(async (n: AppNotification) => {
    haptics.selection();
    if (!n.readAt) {
      void markNotificationRead(n.id).catch(() => undefined);
      setRows((prev) => prev.map((r) => (r.id === n.id ? { ...r, readAt: new Date().toISOString() } : r)));
    }
    if (n.channelId) router.push({ pathname: '/community/channels/[id]', params: { id: n.channelId } } as never);
  }, []);

  const readAll = useCallback(async () => {
    await markAllNotificationsRead().catch(() => undefined);
    setRows((prev) => prev.map((r) => ({ ...r, readAt: r.readAt ?? new Date().toISOString() })));
  }, []);

  const describe = (n: AppNotification): string => {
    switch (n.kind) {
      case 'mention': return t('notifications.mentioned');
      case 'reply': return t('notifications.replied');
      case 'invite': return t('notifications.invited');
      default: return t('notifications.activity');
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.head}>
        <View style={{ flex: 1, gap: spacing[1] }}>
          <AppText variant="display">{t('notifications.title')}</AppText>
          <Meta>{rows.filter((r) => !r.readAt).length ? t('notifications.unreadCount', { count: rows.filter((r) => !r.readAt).length }) : t('notifications.allRead')}</Meta>
        </View>
        {rows.some((r) => !r.readAt) ? <Button label={t('notifications.markAllRead')} small inline onPress={() => void readAll()} /> : null}
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!loaded ? <SkeletonList rows={3} /> : null}
      {loaded && !error && rows.length === 0 ? <EmptyState icon="bell" title={t('notifications.emptyTitle')} body={t('notifications.emptyBody')} /> : null}

      <FlatList
        data={rows}
        keyExtractor={(n) => n.id}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={theme.primary} />}
        renderItem={({ item }) => (
          <MotionPressable
            onPress={() => void open(item)}
            accessibilityRole="button"
            accessibilityLabel={describe(item)}
            style={[styles.row, { borderBottomColor: theme.border }]}
          >
            <View style={[styles.dot, { backgroundColor: item.readAt ? 'transparent' : theme.primary }]} />
            <View style={[styles.glyph, { backgroundColor: theme.surfaceMuted }]}>
              <Icon name={item.kind === 'mention' ? 'message-circle' : item.kind === 'invite' ? 'users' : 'bell'} size={16} color={theme.text} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="titleMedium" numberOfLines={1}>{describe(item)}</AppText>
              <Meta tabular>{new Date(item.createdAt).toLocaleString()}</Meta>
            </View>
            <Icon name="chevron-right" size={16} color={theme.textSecondary} />
          </MotionPressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingBottom: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 56, paddingVertical: spacing[2], borderBottomWidth: 1 },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  glyph: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
