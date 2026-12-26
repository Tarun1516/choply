// Notification center (the bell in the top bar).
//
// Two tabs side by side, Unread and Read. Each holds the same two lists:
//   Important  mentions, replies, requests and other events;
//   Messages   one row per conversation, with its newest message.
// Events come from both notification tables, merged by the API. Message text is
// end-to-end encrypted, so the preview is opened here on the device.
//
// Opening a row marks it read and moves it to the Read tab; "Mark all read"
// covers both lists; "Clear" removes read events, never a conversation.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, RefreshControl, Alert, Pressable } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import Card from '@/components/Card';
import ProfileAvatar from '@/components/ProfileAvatar';
import SegmentedControl from '@/components/SegmentedControl';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { fontFamily } from '@/lib/theme/type';
import {
  listFeedNotifications,
  markAllFeedNotificationsRead,
  markFeedNotificationRead,
  clearFeedNotifications,
  type FeedConversation,
  type FeedNotification,
} from '@/lib/endpoints';
import { api } from '@/lib/client';
import { openPreview } from '@/lib/messagePreview';
import { notifyBadgeChanged } from '@/lib/notificationBadge';

type Tab = 'unread' | 'read';

export default function NotificationsScreen() {
  const theme = useTheme();
  const [tab, setTab] = useState<Tab>('unread');
  const [rows, setRows] = useState<FeedNotification[]>([]);
  const [conversations, setConversations] = useState<FeedConversation[]>([]);
  /** Decrypted message text by post id; null when this device cannot read it. */
  const [previews, setPreviews] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listFeedNotifications();
      setRows(res.data);
      setConversations(res.messages ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setLoaded(true);
    }
  }, []);
  // On arrival and on every return: coming back from the conversation a row
  // opened must show it as read.
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  // Open the message previews one by one; the list never waits for them.
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const conversation of conversations) {
        const text = await openPreview(conversation);
        if (!alive) return;
        setPreviews((prev) => ({ ...prev, [conversation.last.postId]: text }));
      }
    })();
    return () => { alive = false; };
  }, [conversations]);

  const events = useMemo(() => ({
    unread: rows.filter((r) => !r.readAt),
    read: rows.filter((r) => r.readAt),
  }), [rows]);
  const messages = useMemo(() => ({
    unread: conversations.filter((c) => c.unread > 0),
    read: conversations.filter((c) => c.unread === 0),
  }), [conversations]);
  const unreadCount = events.unread.length + messages.unread.length;

  const open = useCallback((n: FeedNotification) => {
    haptics.selection();
    if (!n.readAt) {
      setRows((prev) => prev.map((r) => (r.id === n.id ? { ...r, readAt: new Date().toISOString() } : r)));
      // Announce only after the write settles: refreshing the bell while the
      // request is in flight reads the old count.
      void markFeedNotificationRead(n.id).catch(() => undefined).finally(notifyBadgeChanged);
    }
    if (n.kind === 'dm_request') {
      // A first DM waiting for consent: the decision lives on the requests
      // screen, not in the (still empty from their side) conversation.
      router.push('/community/requests');
    } else if (n.channelId) {
      router.push({ pathname: '/community/channels/[id]', params: { id: n.channelId } } as never);
    } else {
      router.push('/inbox');
    }
  }, []);

  const openConversation = useCallback((c: FeedConversation) => {
    haptics.selection();
    if (c.unread > 0) {
      setConversations((prev) => prev.map((x) => (x.channelId === c.channelId ? { ...x, unread: 0 } : x)));
      void api.post(`/channels/${c.channelId}/read`, {}).catch(() => undefined).finally(notifyBadgeChanged);
    }
    router.push({
      pathname: '/community/channels/[id]',
      params: {
        id: c.channelId,
        name: c.name,
        // A reply opens its thread, with the message highlighted.
        ...(c.last.parentId ? { thread: c.last.parentId, focus: c.last.postId } : {}),
      },
    } as never);
  }, []);

  const readAll = useCallback(() => {
    haptics.impact();
    const now = new Date().toISOString();
    setRows((prev) => prev.map((r) => ({ ...r, readAt: r.readAt ?? now })));
    setConversations((prev) => prev.map((c) => ({ ...c, unread: 0 })));
    void markAllFeedNotificationsRead().catch(() => undefined).finally(notifyBadgeChanged);
  }, []);

  const clearRead = useCallback(() => {
    Alert.alert(t('notifications.clearTitle'), t('notifications.clearBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => {
          setRows((prev) => prev.filter((r) => !r.readAt));
          void clearFeedNotifications('read').catch(() => undefined).finally(notifyBadgeChanged);
        },
      },
    ]);
  }, []);

  const shownEvents = events[tab];
  const shownMessages = messages[tab];

  return (
    <Screen
      topInset={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} tintColor={theme.primary} />}
    >
      <ChoplyTopBar />
      <AppText variant="display">{t('notifications.title')}</AppText>

      <SegmentedControl<Tab>
        accessibilityLabel={t('notifications.title')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'unread', label: unreadCount ? `${t('notifications.unreadSection')}, ${unreadCount}` : t('notifications.unreadSection') },
          { value: 'read', label: t('notifications.readSection') },
        ]}
      />

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!loaded ? <SkeletonList rows={3} /> : null}

      {loaded && !error && shownEvents.length === 0 && shownMessages.length === 0 ? (
        <View style={styles.empty}>
          <Icon name={tab === 'unread' ? 'check-circle' : 'bell'} size={32} color={theme.textSecondary} />
          <AppText variant="body" tone="secondary" style={styles.emptyText}>
            {tab === 'unread' ? t('notifications.noUnread') : t('notifications.noRead')}
          </AppText>
        </View>
      ) : null}

      {shownEvents.length > 0 ? (
        <View style={styles.group}>
          <GroupHead
            title={t('notifications.importantSection')}
            action={tab === 'read' ? t('notifications.clear') : t('notifications.markAllRead')}
            onAction={tab === 'read' ? clearRead : readAll}
          />
          <Card padded={false}>
            {shownEvents.map((item, i) => (
              <EventRow key={`${item.source}:${item.id}`} item={item} first={i === 0} onPress={() => open(item)} />
            ))}
          </Card>
        </View>
      ) : null}

      {shownMessages.length > 0 ? (
        <View style={styles.group}>
          <GroupHead
            title={t('notifications.messagesSection')}
            // One "mark all" is enough; it sits on the first list shown.
            action={tab === 'unread' && shownEvents.length === 0 ? t('notifications.markAllRead') : undefined}
            onAction={readAll}
          />
          <Card padded={false}>
            {shownMessages.map((c, i) => (
              <ConversationItem key={c.channelId} conversation={c} preview={previews[c.last.postId]} first={i === 0} onPress={() => openConversation(c)} />
            ))}
          </Card>
        </View>
      ) : null}
    </Screen>
  );
}

function GroupHead({ title, action, onAction }: { title: string; action?: string; onAction: () => void }) {
  const theme = useTheme();
  return (
    <View style={styles.groupHead}>
      <View accessibilityRole="header" style={{ flex: 1 }}>
        <AppText variant="titleMedium">{title}</AppText>
      </View>
      {action ? (
        <Pressable onPress={onAction} accessibilityRole="button" accessibilityLabel={action} hitSlop={8} style={styles.groupAction}>
          <AppText variant="captionStrong" style={{ color: theme.primaryText }}>{action}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A conversation: who, the newest line, when, and how many are waiting. */
function ConversationItem({ conversation, preview, first, onPress }: {
  conversation: FeedConversation;
  /** undefined while it is being opened, null when it cannot be. */
  preview: string | null | undefined;
  first: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const { kind, name, unread, last, lastAt } = conversation;
  const text = preview === undefined
    ? ''
    : preview || (last.hasAttachments ? t('notifications.sentAttachment') : t('notifications.encryptedMessage'));
  const line = kind === 'dm' ? text : `${last.senderName}: ${text}`;
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={unread ? `${name}, ${t('notifications.unreadCount', { count: unread })}` : name}
      accessibilityHint={line}
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
    >
      {kind === 'dm' ? (
        <ProfileAvatar size={40} name={name} />
      ) : (
        <View style={[styles.glyph, { backgroundColor: theme.surfaceMuted }]}>
          <Icon name={kind === 'group' ? 'users' : 'hash'} size={20} color={theme.text} />
        </View>
      )}
      <View style={styles.rowCopy}>
        <View style={styles.rowTop}>
          <AppText variant="body" numberOfLines={1} style={[styles.rowTitle, unread > 0 && styles.strong]}>{name}</AppText>
          <Meta tabular>{relativeTime(lastAt)}</Meta>
        </View>
        <View style={styles.rowTop}>
          <AppText variant="caption" numberOfLines={1} style={[styles.rowTitle, { color: unread ? theme.text : theme.textSecondary }]}>{line}</AppText>
          {unread > 0 ? (
            <View style={[styles.badge, { backgroundColor: theme.primary }]}>
              <AppText variant="captionStrong" style={{ color: theme.onPrimary }}>{unread > 99 ? '99+' : unread}</AppText>
            </View>
          ) : null}
        </View>
      </View>
    </MotionPressable>
  );
}

/** A mention, reply, request or other event. */
function EventRow({ item, first, onPress }: { item: FeedNotification; first: boolean; onPress: () => void }) {
  const theme = useTheme();
  const unread = !item.readAt;
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={item.title}
      accessibilityHint={item.body}
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
    >
      <View style={[styles.glyph, { backgroundColor: unread ? theme.primarySoft : theme.surfaceMuted }]}>
        <Icon name={iconFor(item)} size={20} color={unread ? theme.primary : theme.textSecondary} />
      </View>
      <View style={styles.rowCopy}>
        <View style={styles.rowTop}>
          <AppText variant="body" numberOfLines={2} style={[styles.rowTitle, unread && styles.strong]}>{item.title}</AppText>
          <Meta tabular>{relativeTime(item.createdAt)}</Meta>
        </View>
        <Meta numberOfLines={2}>{item.body}</Meta>
      </View>
    </MotionPressable>
  );
}

/** The glyph names the event's domain, so a row is identifiable before it is
 *  read: conversation, workspace, pantry, calendar, import, money, agent. */
function iconFor(n: FeedNotification): IconName {
  const kind = n.kind;
  // DM requests: a person reaching out, not a conversation glyph.
  if (kind === 'dm_request') return 'users';
  if (kind === 'dm_accepted') return 'check-circle';
  if (kind === 'dm_declined') return 'circle-minus';
  // Two-level member removal: an approval waiting on someone.
  if (kind.startsWith('channel_removal')) return 'shield-check';
  if (n.source === 'community' || kind.startsWith('community_') || kind === 'mention' || kind === 'reply' || kind === 'invite') {
    return kind === 'mention' ? 'message-circle' : kind === 'invite' ? 'users' : 'message-circle';
  }
  if (kind.startsWith('ws_') || kind.startsWith('workspace_') || kind === 'channel_join_request' || kind === 'channel_join_resolved') return 'users';
  if (kind.startsWith('pantry_')) return 'refrigerator';
  if (kind.startsWith('meal_') || kind.startsWith('calendar_')) return 'calendar-days';
  if (kind.startsWith('import_')) return 'download';
  if (kind.startsWith('payment') || kind.startsWith('subscription') || kind.startsWith('refund')) return 'credit-card';
  if (kind.startsWith('agent_')) return 'bot';
  if (kind.startsWith('price_') || kind === 'cart_ready') return 'shopping-cart';
  return 'bell';
}

/** "Just now / 5 min / 2 h / Yesterday / 3 days / a date" — a notification's
 *  age is the useful fact, its timestamp is not. */
function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return '';
  const diff = Date.now() - then;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return t('notifications.justNow');
  if (min < 60) return `${min} min`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs} h`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return t('notifications.yesterday');
  if (days < 7) return `${days} d`;
  return new Date(iso).toLocaleDateString();
}

const styles = StyleSheet.create({
  group: { gap: spacing[2] },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 32 },
  groupAction: { minHeight: 32, justifyContent: 'center' },
  empty: { alignItems: 'center', gap: spacing[3], paddingVertical: spacing[8], paddingHorizontal: spacing[5] },
  emptyText: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 68, paddingHorizontal: spacing[3], paddingVertical: spacing[3] },
  glyph: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  rowTitle: { flex: 1 },
  strong: { fontFamily: fontFamily.strong },
  badge: { minWidth: 22, height: 22, borderRadius: radius.pill, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
});
