// Moderation queue (Phase 4).
//
// A channel or community moderator triages reports: dismiss, remove the
// content, optionally sanction the author, or reinstate on appeal. Every
// action is re-authorized by the API; this screen only shows what the server
// already decided the caller may see.
//
// The queue is content-free by nature: the reported message is E2E-encrypted,
// so a moderator sees WHO was reported, WHY (the reporter's reason), and HOW
// MANY distinct reporters, but not the message text. Removing content is a
// takedown decision made on that evidence plus their own knowledge of the
// channel.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { actOnReport, moderationQueue, triageReport, type ModerationReport } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

type SanctionKind = 'warn' | 'silence' | 'suspend' | 'ban';

export default function ModerationQueueScreen() {
  const { channelId, communityId } = useLocalSearchParams<{ channelId?: string; communityId?: string }>();
  const theme = useTheme();
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  // The sanction chosen before removing content, per report.
  const [sanction, setSanction] = useState<Record<string, SanctionKind | undefined>>({});

  const load = useCallback(async () => {
    try {
      const res = await moderationQueue({ channelId, communityId, state: 'open' });
      setReports(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setLoaded(true);
    }
  }, [channelId, communityId]);
  useEffect(() => { void load(); }, [load]);

  const triage = useCallback(async (report: ModerationReport) => {
    if (report.triagedBy) return;
    haptics.selection();
    try {
      await triageReport(report.id);
      setReports((prev) => prev.map((r) => (r.id === report.id ? { ...r, triagedBy: 'me', triagedAt: new Date().toISOString() } : r)));
    } catch (e) {
      Alert.alert(t('moderation.triageFailed'), e instanceof Error ? e.message : t('common.unknown'));
    }
  }, []);

  const act = useCallback(async (report: ModerationReport, action: 'dismiss' | 'remove_content' | 'reinstate') => {
    if (busy) return;
    setBusy(report.id);
    try {
      const kind = sanction[report.id];
      const res = await actOnReport(report.id, {
        action,
        ...(action === 'remove_content' && kind ? { sanction: { kind } } : {}),
      });
      setReports((prev) => prev.filter((r) => r.id !== report.id));
      if (res.sanctionId) Alert.alert(t('moderation.actionedWithSanction'), t('moderation.sanctionApplied'));
    } catch (e) {
      Alert.alert(t('moderation.actionFailed'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setBusy(null);
    }
  }, [busy, sanction]);

  const reasonLabel = (reason: string): string => {
    switch (reason) {
      case 'spam': return t('community.reasonSpam');
      case 'nsfw': return t('community.reasonNsfw');
      case 'harassment': return t('community.reasonHarassment');
      case 'ip': return t('community.reasonIp');
      default: return t('community.reasonOther');
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.head}>
        <AppText variant="display">{t('moderation.queueTitle')}</AppText>
        <Meta>{t('moderation.queueSubtitle')}</Meta>
      </View>
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!loaded ? <SkeletonList rows={3} /> : null}
      {loaded && !error && reports.length === 0 ? (
        <EmptyState icon="shield-check" title={t('moderation.emptyTitle')} body={t('moderation.emptyBody')} />
      ) : null}
      <FlatList
        data={reports}
        keyExtractor={(r) => r.id}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={theme.primary} />}
        renderItem={({ item }) => {
          const taken = Boolean(item.triagedBy);
          return (
            <View style={[styles.report, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <View style={styles.reportHead}>
                <View style={[styles.glyph, { backgroundColor: theme.surfaceMuted }]}>
                  <Icon name="alert-triangle" size={16} color={theme.warning} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="titleMedium">{reasonLabel(item.reason)}</AppText>
                  <Meta tabular>
                    {t('moderation.reporters', { count: item.reporters })}
                    {item.post.hiddenByFlags ? ` · ${t('moderation.autoHidden')}` : ''}
                    {taken ? ` · ${t('moderation.triaged')}` : ''}
                  </Meta>
                </View>
                {!taken ? (
                  <Button label={t('moderation.take')} small inline variant="quiet" onPress={() => void triage(item)} />
                ) : null}
              </View>

              {item.details ? <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{item.details}</AppText> : null}

              {/* Sanction choice applies only when removing content. */}
              <View style={styles.sanctionRow}>
                {(['warn', 'silence', 'suspend', 'ban'] as const).map((kind) => {
                  const on = sanction[item.id] === kind;
                  return (
                    <Button
                      key={kind}
                      label={t(`moderation.kind_${kind}`)}
                      small
                      inline
                      variant={on ? 'action' : 'outline'}
                      onPress={() => setSanction((prev) => ({ ...prev, [item.id]: on ? undefined : kind }))}
                    />
                  );
                })}
              </View>

              <View style={styles.actions}>
                <Button label={t('moderation.dismiss')} small inline variant="quiet" loading={busy === item.id} onPress={() => void act(item, 'dismiss')} />
                <Button label={t('moderation.remove')} small inline variant="support" loading={busy === item.id} onPress={() => void act(item, 'remove_content')} />
              </View>
            </View>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing[1], paddingBottom: spacing[3] },
  report: { gap: spacing[3], padding: spacing[3], borderWidth: 1, borderRadius: radius.card, marginBottom: spacing[3] },
  reportHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  glyph: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  sanctionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing[2] },
});
