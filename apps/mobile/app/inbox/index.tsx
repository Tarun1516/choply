// Unified inbox (FR-7.3/7.4): invites, join requests, alerts. Accept/decline
// for invite + join-request kinds.
//
// Presentation: an inbox row has to say three things at a glance — what kind of
// thing this is, when it arrived, and whether it still wants an answer. The kind
// carries a glyph (invite, join request, pantry, cart, reminder, agent), unread
// rows sit on a lifted plate while read rows drop to the muted fill, and the two
// verbs are a strong secondary plus an outline so nothing competes with them.
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Alert } from 'react-native';
import { router } from 'expo-router';

import ChoplyTopBar from '@/components/ChoplyTopBar';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { listInbox, markInboxRead, respondDmRequest, respondWorkspaceInvite, respondJoinRequest, type InboxItem } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { inboxAction, isActionable, inboxLabelKey, actionTargetId } from '@/lib/inboxKinds';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon, { type IconName } from '@/components/Icon';
import { Meta } from '@/components/ui';

export default function InboxScreen() {
  const theme = useTheme();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await listInbox();
      setItems(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const respond = useCallback(async (item: InboxItem, action: 'accept' | 'decline') => {
    // Which endpoint to hit is derived from the canonical kind map, not from
    // an ad-hoc condition list — that list had drifted from what the API
    // actually emits (`ws_invite`), so invitees could never accept (P0-10).
    const kind = inboxAction(item.kind);
    if (!kind) {
      await markInboxRead(item.id);
      void load();
      return;
    }
    const targetId = actionTargetId(item.kind, item.payload, item.id);
    if (!targetId) {
      Alert.alert(t('inbox.couldNotRespond'), t('errors.unknown'));
      return;
    }
    try {
      if (kind === 'join_request') {
        await respondJoinRequest(targetId, action);
        // docs/12 "Workspace health" tile needs the join-request approve rate.
        track(ANALYTICS_EVENTS.wsJoinRequestResolved, { action, workspace_id: targetId });
      } else if (kind === 'dm_request') {
        // A first DM waiting for consent: Accept opens the conversation,
        // Decline closes it, and the block path lives on the requests screen.
        const res = await respondDmRequest(targetId, action);
        if (action === 'accept' && res?.channelId) {
          await markInboxRead(item.id);
          void load();
          router.push({ pathname: '/community/channels/[id]', params: { id: res.channelId } } as never);
          return;
        }
      } else {
        await respondWorkspaceInvite(targetId, action);
        // docs/12 "Workspace health" tile needs the invites-accepted rate.
        track(ANALYTICS_EVENTS.wsInviteResolved, { accept: action === 'accept' });
      }
      await markInboxRead(item.id);
      void load();
    } catch (e) {
      Alert.alert(t('inbox.couldNotRespond'), e instanceof Error ? e.message : t('library.unknownError'));
    }
  }, [load]);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={[styles.page, { paddingTop: spacing[4] }]}
      data={items}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={
        <View style={styles.header}>
      <ChoplyTopBar />
          <View style={styles.heading}>
            <AppText variant="display">{t('inbox.title')}</AppText>
            <Meta tabular>{items.length}</Meta>
          </View>
          {error ? (
            <View style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Icon name="triangle-alert" size={18} color={theme.error} />
              <Meta>{`${error} — ${t('library.tapToRetry')}`}</Meta>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        loading ? null : <EmptyState image={Illustrations.workspaces} title={t('inbox.allCaughtUp')} />
      }
      renderItem={({ item }) => {
        const unread = !item.readAt;
        return (
          <Card
            level={unread ? 1 : 0}
            padded={false}
            style={[styles.card, { backgroundColor: unread ? theme.surface : theme.surfaceMuted }]}
          >
            <View style={styles.row}>
              <View style={[styles.mark, { backgroundColor: unread ? theme.ink : theme.border }]}>
                <Icon name={kindIcon(item.kind)} size={18} color={unread ? theme.onInverseSurface : theme.text} />
              </View>
              <View style={styles.rowCopy}>
                <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>{kindLabel(item.kind)}</AppText>
                <Meta>{new Date(item.createdAt).toLocaleString()}</Meta>
              </View>
            </View>
            <View style={[styles.footer, { borderTopColor: theme.border }]}>
              {isActionable(item.kind) ? (
                <View style={styles.actions}>
                  <Button
                    label={t('inbox.accept')}
                    variant="support"
                    small
                    onPress={() => void respond(item, 'accept')}
                    style={styles.flex}
                  />
                  <Button
                    label={t('inbox.decline')}
                    variant="outline"
                    small
                    onPress={() => void respond(item, 'decline')}
                    style={styles.flex}
                  />
                </View>
              ) : (
                <Button
                  label={t('inbox.markRead')}
                  variant="quiet"
                  small
                  onPress={() => void markInboxRead(item.id)}
                />
              )}
            </View>
          </Card>
        );
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}

function kindLabel(kind: string): string {
  // One map, one source of truth (lib/inboxKinds.ts). Unknown kinds degrade to
  // a humanized string rather than rendering blank.
  const key = inboxLabelKey(kind);
  if (!key) return kind.replace(/_/g, ' ');
  try {
    return t(key as never);
  } catch {
    return kind.replace(/_/g, ' ');
  }
}

/** The glyph carries the kind, so the row never depends on a tint to read. */
function kindIcon(kind: string): IconName {
  switch (kind) {
    case 'ws_invite':
    case 'workspace_invite': return 'mail';
    case 'join_request': return 'users';
    case 'pantry_expiring': return 'refrigerator';
    case 'meal_reminder': return 'clock';
    case 'import_done': return 'download';
    case 'cart_ready': return 'shopping-cart';
    case 'agent_confirmation': return 'bot';
    default: return 'inbox';
  }
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing[4], paddingBottom: spacing[8], gap: spacing[3] },
  header: { gap: spacing[6] },
  heading: { gap: spacing[1] },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  card: { gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4] },
  mark: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1, gap: 2 },
  footer: { paddingHorizontal: spacing[4], paddingBottom: spacing[4], borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[3] },
  actions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
});
