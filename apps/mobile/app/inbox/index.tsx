// Unified inbox (FR-7.3/7.4): invites, join requests, alerts. Accept/decline
// for invite + join-request kinds.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, Alert } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { listInbox, markInboxRead, respondWorkspaceInvite, respondJoinRequest, type InboxItem } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import EmptyState from '@/components/EmptyState';
import { inboxAction, isActionable, inboxLabelKey, actionTargetId } from '@/lib/inboxKinds';
import { Illustrations } from '@/lib/illustrations';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import AppText from '@/components/AppText';

export default function InboxScreen() {
  const theme = useTheme();
  const [items, setItems] = useState<InboxItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await listInbox();
      setItems(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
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
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={items}
      keyExtractor={(i) => i.id}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <AppText style={{ ...typeScale.titleL,}}>{t('inbox.title')}</AppText>
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
              <AppText style={{ color: theme.error }}>{`${error} — ${t('library.tapToRetry')}`}</AppText>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={<EmptyState image={Illustrations.celebration} title={t('inbox.allCaughtUp')} />}
      renderItem={({ item }) => (
        <View style={{ padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8, opacity: item.readAt ? 0.6 : 1 }}>
          <AppText style={{ fontWeight: '600' }}>{kindLabel(item.kind)}</AppText>
          <AppText style={{ color: theme.textSecondary }}>{new Date(item.createdAt).toLocaleString()}</AppText>
          {isActionable(item.kind) ? (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable
                onPress={() => void respond(item, 'accept')}
                accessibilityRole="button"
                accessibilityLabel={t('inbox.accept')}
                style={{ backgroundColor: theme.success, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 }}
              >
                <AppText style={{ color: theme.onSuccess, fontWeight: '700' }}>{t('inbox.accept')}</AppText>
              </Pressable>
              <Pressable
                onPress={() => void respond(item, 'decline')}
                accessibilityRole="button"
                accessibilityLabel={t('inbox.decline')}
                style={{ borderWidth: 1, borderColor: theme.error, borderRadius: 999, paddingHorizontal: 16, paddingVertical: 8 }}
              >
                <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('inbox.decline')}</AppText>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={() => void markInboxRead(item.id)}
              accessibilityRole="button"
              accessibilityLabel={t('inbox.markRead')}
            >
              <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('inbox.markRead')}</AppText>
            </Pressable>
          )}
        </View>
      )}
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
