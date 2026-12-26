// CommunitySidebar — the channel drawer's content, shaped like Discord's
// channel list on a phone.
//
// It reads the same data the community hub reads (the endpoints are shared),
// but it is a NAVIGATION surface, not a page: opening it never loads a screen
// behind it, it only lists where you can go.
//
// Structure, top to bottom:
//   1. the space header  — the community (or "Direct messages") you are in,
//      with a chevron that returns to the full hub
//   2. quick rows        — the hub, search, and DMs, the three places that are
//      not a channel
//   3. communities       — every community you can see, one row each
//   4. channels          — every channel you belong to, grouped by community,
//      so a new one appears here wherever the drawer is opened from
//   5. direct messages   — 1:1 conversations, then groups
//
// Rows are Discord's: a leading glyph, a name (bold when unread), a muted
// trailing count and an unread dot at the far edge. The current channel is
// tinted and its glyph is inked. Every section collapses from its header, the
// way the hub's sections already do, and the collapse state is remembered on
// this device only.
import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import ProfileAvatar from '@/components/ProfileAvatar';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useSession } from '@/lib/session';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import {
  dmRequestCount, joinChannel, listChannels, listCommunities,
  listDirectConversations, listUnreadCounts,
  type CommunityBrief, type SpaceChannelBrief,
} from '@/lib/endpoints';
import { loadMyChannels, type ChannelsByCommunity } from '@/lib/communityChannels';
import { t } from '@/lib/i18n';

export interface CommunitySidebarProps {
  onClose: () => void;
  /** The channel route the drawer is opened over, if any. */
  currentChannelId?: string;
  /** The community the current screen belongs to, if known. */
  communityId?: string;
}

type Section = 'communities' | 'channels' | 'dms' | 'groups';

/** Channel rows share this shape: which channel, what it is called and how it
 *  should read. `kind` decides the glyph, exactly as Discord's list does. */
interface ChannelRow {
  id: string;
  name: string;
  kind: 'channel' | 'group' | 'dm';
  isMember?: boolean;
  visibility?: string;
  memberCount?: number;
  communityId?: string | null;
}

export default function CommunitySidebar({ onClose, currentChannelId, communityId }: CommunitySidebarProps) {
  const theme = useTheme();
  const { user } = useSession();
  const [communities, setCommunities] = useState<CommunityBrief[]>([]);
  const [channels, setChannels] = useState<ChannelsByCommunity>({});
  // My channels that belong to no community.
  const [standalone, setStandalone] = useState<ChannelRow[]>([]);
  const [direct, setDirect] = useState<SpaceChannelBrief[]>([]);
  const [unreadByChannel, setUnreadByChannel] = useState<Record<string, number>>({});
  // DM requests waiting for me: shown beside the Requests row so the drawer
  // and the hub's corner agree.
  const [pendingRequests, setPendingRequests] = useState(0);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // The drawer is mounted each time it opens, so this is always current: a
  // channel created a moment ago is in the list.
  const load = useCallback(async () => {
    const [hubs, dms, mine] = await Promise.all([
      listCommunities().catch(() => ({ data: [] as CommunityBrief[] })),
      listDirectConversations().catch(() => ({ data: [] as SpaceChannelBrief[] })),
      // Only channels I belong to; never the public directory.
      listChannels(undefined, true).then((r) => r.data).catch(() => []),
    ]);
    setCommunities(hubs.data);
    setDirect(dms.data);
    setStandalone(mine
      .filter((ch) => !ch.communityId && (ch.kind ?? 'channel') === 'channel')
      .map((ch): ChannelRow => ({ id: ch.id, name: ch.name, kind: 'channel', isMember: true, visibility: ch.visibility, memberCount: ch.memberCount })));
    setChannels(await loadMyChannels(hubs.data));
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    void listUnreadCounts()
      .then((r) => setUnreadByChannel(Object.fromEntries(r.data.map((row) => [row.channel_id, row.unread]))))
      .catch(() => undefined);
    void dmRequestCount()
      .then((r) => setPendingRequests(r.pending))
      .catch(() => setPendingRequests(0));
  }, []);

  const toggle = useCallback((section: Section) => {
    haptics.selection();
    setCollapsed((prev) => ({ ...prev, [section]: !prev[section] }));
  }, []);

  // Join first, then hand off to the channel screen. A failure still navigates:
  // the channel screen owns the join state and surfaces it there (a paywall, a
  // private notice), which is better than a drawer that silently does nothing.
  const openChannel = useCallback(async (row: ChannelRow) => {
    haptics.selection();
    if (!row.isMember && row.visibility !== 'private' && row.kind === 'channel') {
      await joinChannel(row.id).catch(() => undefined);
    }
    onClose();
    router.push({ pathname: '/community/channels/[id]', params: { id: row.id, name: row.name } } as never);
  }, [onClose]);

  const goHub = useCallback(() => { onClose(); router.push('/(tabs)/community' as never); }, [onClose]);
  const goSearch = useCallback(() => { onClose(); router.push('/community/search' as never); }, [onClose]);
  /** Creation opens the hub's composer: it owns the sheets and the API calls,
   *  so the drawer hands off with a param instead of duplicating them. A
   *  channel travels with the community it goes into, and `created` makes a
   *  second creation from the same place a new navigation. */
  const create = useCallback((kind: 'community' | 'channel' | 'group' | 'dm', intoCommunity?: string) => {
    haptics.selection();
    onClose();
    const into = intoCommunity ?? communityId ?? communities.find((c) => c.isMember)?.id;
    router.push({
      pathname: '/(tabs)/community',
      params: { sheet: kind, ...(into ? { communityId: into } : {}), created: String(Date.now()) },
    } as never);
  }, [onClose, communityId, communities]);

  /** A community opens on its own page. */
  const chooseCommunity = useCallback((c: CommunityBrief) => {
    haptics.selection();
    onClose();
    router.push({ pathname: '/community/space/[id]', params: { id: c.id } } as never);
  }, [onClose]);

  const openCommunityBrief = communities.find((c) => c.id === communityId) ?? null;
  const myCommunities = communities.filter((c) => c.isMember);
  const channelCount = standalone.length + myCommunities.reduce((n, c) => n + (channels[c.id]?.length ?? 0), 0);
  const dms = direct.filter((d) => d.kind === 'dm');
  const groups = direct.filter((d) => d.kind === 'group');

  const renderChannel = (row: ChannelRow, glyph: IconName, caption?: string) => {
    const selected = row.id === currentChannelId;
    const unread = unreadByChannel[row.id] ?? 0;
    const strong = unread > 0 || selected;
    return (
      <MotionPressable
        key={row.id}
        onPress={() => void openChannel(row)}
        accessibilityRole="button"
        accessibilityLabel={[row.name, caption].filter(Boolean).join(' — ')}
        accessibilityState={{ selected }}
        style={[styles.row, selected ? { backgroundColor: theme.surfaceMuted } : null]}
      >
        <Icon name={glyph} size={18} color={strong ? theme.text : theme.textSecondary} />
        <AppText
          numberOfLines={1}
          style={[
            typeScale.body,
            { color: strong ? theme.text : theme.textSecondary, flex: 1 },
            unread > 0 ? { fontFamily: fontFamily.strong } : null,
          ]}
        >
          {row.name}
        </AppText>
        {unread > 0 ? (
          <>
            <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>{unread > 99 ? '99+' : unread}</AppText>
            <View style={[styles.dot, { backgroundColor: theme.primary }]} />
          </>
        ) : null}
      </MotionPressable>
    );
  };

  return (
    <View style={styles.root} accessibilityLabel={t('community.sidebar')}>
      {/* Space head: the community you are in, chevron down to go back to the
          whole hub. Discord puts the server name here with its menu beside it. */}
      <View style={[styles.head, { borderBottomColor: theme.border }]}>
        <Pressable
          onPress={goHub}
          accessibilityRole="button"
          accessibilityLabel={t('community.hub')}
          style={styles.headMain}
        >
          <View style={[styles.headTile, { backgroundColor: theme.ink }]}>
            <AppText style={[typeScale.captionStrong, { color: theme.onInverseSurface }]}>
              {(openCommunityBrief?.name ?? t('community.directMessages')).slice(0, 1).toUpperCase()}
            </AppText>
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="titleMedium" numberOfLines={1}>
              {openCommunityBrief ? openCommunityBrief.name : t('community.directMessages')}
            </AppText>
            <Meta numberOfLines={1}>
              {openCommunityBrief
                ? (openCommunityBrief.visibility === 'private' ? t('community.private') : t('community.public'))
                : user?.displayName ?? ''}
            </Meta>
          </View>
          <Icon name="chevron-down" size={18} color={theme.textSecondary} />
        </Pressable>
        <Pressable
          onPress={() => { haptics.selection(); onClose(); router.push('/settings' as never); }}
          accessibilityRole="button"
          accessibilityLabel={t('settings.title')}
          hitSlop={8}
          style={styles.headAction}
        >
          <Icon name="gear" size={20} color={theme.text} />
        </Pressable>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        {/* Quick destinations: the hub itself, search, and a new DM. These are
            not channels, so they sit above the sections rather than in them. */}
        <View style={styles.quick}>
          <QuickRow icon="house" label={t('community.hub')} onPress={goHub} />
          <QuickRow icon="search" label={t('common.search')} onPress={goSearch} />
          <QuickRow
            icon="inbox"
            label={pendingRequests ? `${t('community.requestsTitle')}, ${pendingRequests}` : t('community.requestsTitle')}
            onPress={() => { onClose(); router.push('/community/requests' as never); }}
          />
          <Pressable
            onPress={() => create('dm')}
            accessibilityRole="button"
            accessibilityLabel={t('community.newDirectMessage')}
            style={({ pressed }) => [styles.quickRow, pressed && { opacity: 0.6 }]}
          >
            <Icon name="plus" size={18} color={theme.textSecondary} />
            <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{t('community.newDirectMessage')}</AppText>
          </Pressable>
        </View>

        {/* Communities */}
        <Section
          title={t('community.communities')}
          count={communities.length}
          open={!collapsed.communities}
          onToggle={() => toggle('communities')}
          onAdd={() => create('community')}
          addLabel={t('community.createCommunity')}
          theme={theme}
        >
          {communities.length ? communities.map((c) => {
            const selected = c.id === communityId;
            return (
              <MotionPressable
                key={c.id}
                onPress={() => chooseCommunity(c)}
                accessibilityRole="button"
                accessibilityLabel={c.name}
                accessibilityState={{ selected }}
                style={[styles.row, selected ? { backgroundColor: theme.surfaceMuted } : null]}
              >
                <View style={[styles.communityTile, { backgroundColor: selected ? theme.ink : theme.surfaceMuted }]}>
                  <AppText style={[typeScale.captionStrong, { color: selected ? theme.onInverseSurface : theme.text }]}>
                    {c.name.slice(0, 1).toUpperCase()}
                  </AppText>
                </View>
                <AppText
                  numberOfLines={1}
                  style={[typeScale.body, { flex: 1, color: selected ? theme.text : theme.textSecondary }, selected ? { fontFamily: fontFamily.strong } : null]}
                >
                  {c.name}
                </AppText>
                {!c.isMember ? (
                  <View style={[styles.joinPill, { borderColor: theme.border }]}>
                    <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>{t('community.join')}</AppText>
                  </View>
                ) : (
                  <Icon name={c.visibility === 'private' ? 'lock' : 'users'} size={14} color={theme.textSecondary} />
                )}
              </MotionPressable>
            );
          }) : <Hint>{t('community.noCommunitiesYet')}</Hint>}
        </Section>

        {/* Channels: everything I belong to, under the community it lives in. */}
        <Section
          title={t('community.channels')}
          count={channelCount}
          open={!collapsed.channels}
          onToggle={() => toggle('channels')}
          onAdd={myCommunities.length ? () => create('channel') : undefined}
          addLabel={t('community.createChannel')}
          theme={theme}
        >
          {myCommunities.map((c) => (
            <View key={c.id}>
              <View style={styles.groupHead}>
                <AppText numberOfLines={1} style={[typeScale.captionStrong, { color: theme.textSecondary, flex: 1 }]}>{c.name}</AppText>
                <Pressable
                  onPress={() => create('channel', c.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('community.createChannel')} — ${c.name}`}
                  hitSlop={8}
                  style={styles.sectionAdd}
                >
                  <Icon name="plus" size={14} color={theme.textSecondary} />
                </Pressable>
              </View>
              {channels[c.id]?.length
                ? channels[c.id]!.map((ch) => renderChannel(
                  ch,
                  ch.visibility === 'private' ? 'lock' : 'hash',
                  t(ch.memberCount === 1 ? 'community.memberOne' : 'community.members', { count: ch.memberCount }),
                ))
                : <Hint>{t('community.noChannels')}</Hint>}
            </View>
          ))}
          {standalone.map((ch) => renderChannel(ch, ch.visibility === 'private' ? 'lock' : 'hash'))}
          {!myCommunities.length && !standalone.length ? <Hint>{t('community.noChannels')}</Hint> : null}
        </Section>

        <Section
          title={t('community.directMessages')}
          count={dms.length}
          open={!collapsed.dms}
          onToggle={() => toggle('dms')}
          onAdd={() => create('dm')}
          addLabel={t('community.newDirectMessage')}
          theme={theme}
        >
          {dms.length ? dms.map((dm) => renderChannel(
            { id: dm.id, name: dm.name, kind: 'dm' }, 'message-circle', t('community.directMessage'),
          )) : <Hint>{t('community.noDmsYet')}</Hint>}
        </Section>
        <Section
          title={t('community.groups')}
          count={groups.length}
          open={!collapsed.groups}
          onToggle={() => toggle('groups')}
          onAdd={() => create('group')}
          addLabel={t('community.newGroup')}
          theme={theme}
        >
          {groups.length ? groups.map((g) => renderChannel(
            { id: g.id, name: g.name, kind: 'group' }, 'users',
            t(g.memberCount === 1 ? 'community.memberOne' : 'community.members', { count: g.memberCount }),
          )) : <Hint>{t('community.noGroupsYet')}</Hint>}
        </Section>
      </ScrollView>

      {/* You, at the foot of the list: Discord's user panel. It is the only
          place in the drawer that is about the account rather than the space. */}
      <Pressable
        onPress={() => { haptics.selection(); onClose(); router.push('/settings' as never); }}
        accessibilityRole="button"
        accessibilityLabel={t('settings.title')}
        style={[styles.account, { borderTopColor: theme.border }]}
      >
        <ProfileAvatar uri={user?.avatarUrl} name={user?.displayName} size={32} />
        <View style={{ flex: 1 }}>
          <AppText variant="captionStrong" numberOfLines={1}>{user?.displayName ?? ''}</AppText>
          <Meta numberOfLines={1}>{t('settings.title')}</Meta>
        </View>
        <Icon name="chevron-right" size={14} color={theme.textSecondary} />
      </Pressable>
    </View>
  );
}

function QuickRow({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.quickRow, pressed && { opacity: 0.6 }]}
    >
      <Icon name={icon} size={18} color={theme.textSecondary} />
      <AppText style={[typeScale.body, { color: theme.textSecondary }]}>{label}</AppText>
    </Pressable>
  );
}

function Section({ title, count, open, onToggle, onAdd, addLabel, theme, children }: {
  title: string; count?: number; open: boolean; onToggle: () => void;
  /** The section's "+": creation lives beside the list it creates into. */
  onAdd?: () => void; addLabel?: string;
  theme: ReturnType<typeof useTheme>; children: React.ReactNode;
}) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={4}
          style={styles.sectionToggle}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={theme.textSecondary} />
          <AppText
            numberOfLines={1}
            style={[typeScale.overline, { color: theme.textSecondary, flex: 1 }]}
          >
            {title}
          </AppText>
          {typeof count === 'number' ? (
            <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>{count}</AppText>
          ) : null}
        </Pressable>
        {onAdd ? (
          <Pressable
            onPress={onAdd}
            accessibilityRole="button"
            accessibilityLabel={addLabel ?? title}
            hitSlop={8}
            style={styles.sectionAdd}
          >
            <Icon name="plus" size={16} color={theme.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      {open ? <View>{children}</View> : null}
    </View>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <AppText style={[typeScale.caption, { color: theme.textSecondary, paddingVertical: spacing[2], paddingLeft: spacing[6] }]}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  head: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], paddingBottom: spacing[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44 },
  headTile: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  headAction: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  scroll: { paddingHorizontal: spacing[2], paddingBottom: spacing[6], gap: spacing[2] },
  quick: { paddingTop: spacing[2] },
  quickRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 40, paddingHorizontal: spacing[2], borderRadius: radius.control,
  },
  section: { paddingTop: spacing[1] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', minHeight: 32, paddingHorizontal: spacing[2] },
  sectionToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 32 },
  sectionAdd: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 44, paddingVertical: spacing[1], paddingHorizontal: spacing[2],
    borderRadius: radius.control,
  },
  communityTile: { width: 28, height: 28, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  groupHead: { flexDirection: 'row', alignItems: 'center', minHeight: 32, paddingLeft: spacing[2], paddingRight: spacing[2] },
  joinPill: { paddingHorizontal: spacing[2], minHeight: 24, borderRadius: radius.control, borderWidth: 1, justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
  account: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3], paddingTop: spacing[2], minHeight: 56,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
