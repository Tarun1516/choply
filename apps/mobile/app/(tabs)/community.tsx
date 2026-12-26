// Community tab — the chat home: everything the cook belongs to, one row each.
//
//   1. the head       — the section's name and "+"
//   2. quick actions  — Search · Requests · Direct messages · Media
//   3. the lists      — communities, their channels, DMs and groups
//
// A community opens on its own full page (app/community/space/[id]); this
// page never swaps its content for one community's. Notifications and the
// profile live in the top bar above, so they are not repeated here.
//
// Creation happens IN this page (bottom sheet), never on a separate route.
import React, { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import ComposerSheet, { type SheetKind } from '@/components/community/ComposerSheet';
import {
  dmRequestCount,
  joinChannel,
  listCommunities,
  listDirectConversations,
  type CommunityBrief,
  type SpaceChannelBrief,
} from '@/lib/endpoints';
import { loadMyChannels, type ChannelsByCommunity } from '@/lib/communityChannels';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { Illustrations } from '@/lib/illustrations';
import { typeScale } from '@/lib/theme/type';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

export default function CommunityScreen() {
  const theme = useTheme();
  const [communities, setCommunities] = useState<CommunityBrief[]>([]);
  const [channels, setChannels] = useState<ChannelsByCommunity>({});
  const [direct, setDirect] = useState<SpaceChannelBrief[]>([]);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<SheetKind>(null);
  // The community a new channel goes into.
  const [composerCommunity, setComposerCommunity] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Collapsed state for every section header (the dropdown arrow).
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const toggleSection = useCallback((key: string) => {
    haptics.selection();
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const load = useCallback(async () => {
    const [dms, reqs] = await Promise.all([
      listDirectConversations().catch(() => ({ data: [] as SpaceChannelBrief[] })),
      dmRequestCount().catch(() => ({ pending: 0 })),
    ]);
    setDirect(dms.data);
    setPendingRequests(reqs.pending);
    try {
      const res = await listCommunities();
      setCommunities(res.data);
      setChannels(await loadMyChannels(res.data));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  // The drawer's section "+" navigates here with `sheet=<kind>`, `communityId`
  // (so a channel lands where the cook expected) and `created` (a fresh stamp,
  // so a second creation from the same place is still a new navigation). The
  // params are consumed once so returning to the tab does not reopen a sheet.
  const { sheet: sheetParam, communityId: communityParam, created: createdParam } =
    useLocalSearchParams<{ sheet?: string; communityId?: string; created?: string }>();
  useFocusEffect(
    useCallback(() => {
      if (sheetParam === 'community') setSheet('community');
      if (sheetParam === 'channel' && communityParam) {
        setComposerCommunity(communityParam);
        setSheet('channel');
      }
      if (sheetParam === 'group') setSheet('group');
      if (sheetParam === 'dm') setSheet('dm');
      if (sheetParam || communityParam) {
        router.setParams({ sheet: undefined, communityId: undefined } as never);
      }
      // Always refetch on focus: other surfaces change what this page lists.
      void load();
    }, [sheetParam, communityParam, createdParam, load]),
  );

  const onCreated = useCallback(async (kind: 'community' | 'channel' | 'group' | 'dm', created?: { id: string; name: string }) => {
    setSheet(null);
    await load();
    if (created) router.push({ pathname: '/community/channels/[id]', params: { id: created.id, name: created.name } } as never);
  }, [load]);

  const openChannel = async (ch: SpaceChannelBrief) => {
    haptics.selection();
    if (!ch.isMember && ch.visibility !== 'private' && ch.kind === 'channel') {
      await joinChannel(ch.id).catch(() => undefined);
    }
    router.push({ pathname: '/community/channels/[id]', params: { id: ch.id, name: ch.name } } as never);
  };

  const dms = direct.filter((d) => d.kind === 'dm');
  const groups = direct.filter((d) => d.kind === 'group');
  const myCommunities = communities.filter((c) => c.isMember);
  const channelCount = myCommunities.reduce((n, c) => n + (channels[c.id]?.length ?? 0), 0);
  const composerName = communities.find((c) => c.id === composerCommunity)?.name;

  return (
    <Screen topInset={false}>
      {/* The back plate stays on the hub too: it is the one screen that can be
          reached from anywhere (a notification, a deep link). */}
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.head}>
          <View style={styles.headCopy}>
            <AppText variant="title" numberOfLines={1}>{t('community.title')}</AppText>
            <Meta numberOfLines={1}>{t('community.hubSubtitle')}</Meta>
          </View>
          <Pressable
            onPress={() => { haptics.selection(); setSheet('community'); }}
            accessibilityRole="button"
            accessibilityLabel={t('community.createCommunity')}
            hitSlop={8}
            style={[styles.barIcon, { backgroundColor: theme.primary, borderColor: theme.primary }]}
          >
            <Icon name="plus" size={18} color={theme.onFilled} />
          </Pressable>
        </View>
      </Reveal>

      <View style={[styles.toolbar, { borderColor: theme.border }]}>
        <ToolbarItem icon="search" label={t('common.search')} onPress={() => router.push('/community/search' as never)} />
        <ToolbarItem
          icon="inbox"
          label={t('community.requestsTitle')}
          badge={pendingRequests}
          onPress={() => router.push('/community/requests' as never)}
        />
        <ToolbarItem icon="message-circle" label={t('community.directMessages')} onPress={() => setSheet('dm')} />
        <ToolbarItem icon="image" label={t('community.mediaTitle')} onPress={() => router.push('/community/media' as never)} />
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {notice ? (
        <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
          <Icon name="check-circle" size={16} color={theme.secondaryText} />
          <AppText selectable style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
        </View>
      ) : null}

      {loading ? <SkeletonList rows={4} /> : null}

      {!loading ? (
        <>
          {communities.length === 0 ? (
            <EmptyState
              image={Illustrations.community}
              title={t('community.emptyHubTitle')}
              body={t('community.emptyHubBody')}
              actionLabel={t('community.createCommunity')}
              onAction={() => setSheet('community')}
            />
          ) : (
            <SidebarSection
              title={t('community.communities')}
              count={communities.length}
              open={!collapsed.communities}
              onToggle={() => toggleSection('communities')}
              onAdd={() => setSheet('community')}
              addLabel={t('community.createCommunity')}
              variant="server"
            >
              {communities.map((cm) => (
                <MotionPressable
                  key={cm.id}
                  onPress={() => {
                    haptics.selection();
                    router.push({ pathname: '/community/space/[id]', params: { id: cm.id } } as never);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={cm.name}
                  style={styles.homeRow}
                >
                  <View style={[styles.communityTile, { backgroundColor: theme.surfaceMuted }]}>
                    <AppText style={[typeScale.captionStrong, { color: theme.text }]}>
                      {cm.name.slice(0, 1).toUpperCase()}
                    </AppText>
                  </View>
                  <View style={{ flex: 1, gap: 1 }}>
                    <AppText variant="captionStrong" numberOfLines={1}>{cm.name}</AppText>
                    <Meta numberOfLines={1}>
                      {cm.isMember
                        ? [
                          t((cm.memberCount ?? 0) === 1 ? 'community.memberOne' : 'community.members', { count: cm.memberCount ?? 0 }),
                          t('community.channelCount', { count: cm.channels }),
                        ].join(', ')
                        : t('community.join')}
                    </Meta>
                  </View>
                  <Icon name="chevron-right" size={16} color={theme.textSecondary} />
                </MotionPressable>
              ))}
            </SidebarSection>
          )}

          {/* Channels of the communities you belong to, one block each. */}
          {myCommunities.length > 0 ? (
            <>
              {myCommunities.map((cm) => (
                <SidebarSection
                  key={cm.id}
                  title={cm.name}
                  count={channels[cm.id]?.length ?? 0}
                  open={!collapsed[`c:${cm.id}`]}
                  onToggle={() => toggleSection(`c:${cm.id}`)}
                  onAdd={() => { setComposerCommunity(cm.id); setSheet('channel'); }}
                  addLabel={t('community.createChannel')}
                >
                  {(channels[cm.id] ?? []).map((ch) => (
                    <MotionPressable
                      key={ch.id}
                      onPress={() => void openChannel(ch)}
                      accessibilityRole="button"
                      accessibilityLabel={ch.name}
                      style={styles.homeRow}
                    >
                      <Icon name={ch.visibility === 'private' ? 'lock' : 'hash'} size={16} color={theme.textSecondary} />
                      <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{ch.name}</AppText>
                      <Meta>{ch.memberCount}</Meta>
                    </MotionPressable>
                  ))}
                  {(channels[cm.id]?.length ?? 0) === 0 ? <SidebarHint>{t('community.noChannels')}</SidebarHint> : null}
                </SidebarSection>
              ))}
              {channelCount === 0 ? <SidebarHint>{t('community.noChannels')}</SidebarHint> : null}
            </>
          ) : null}

          {/* Direct messages and groups: your conversations, one row each. */}
          <SidebarSection
            title={t('community.directMessages')}
            count={dms.length}
            open={!collapsed.dms}
            onToggle={() => toggleSection('dms')}
            onAdd={() => setSheet('dm')}
            addLabel={t('community.newDirectMessage')}
          >
            {dms.map((dm) => (
              <MotionPressable
                key={dm.id}
                onPress={() => router.push({ pathname: '/community/channels/[id]', params: { id: dm.id, name: dm.name } } as never)}
                accessibilityRole="button"
                accessibilityLabel={dm.name}
                style={styles.homeRow}
              >
                <Icon name="message-circle" size={16} color={theme.textSecondary} />
                <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{dm.name}</AppText>
              </MotionPressable>
            ))}
            {dms.length === 0 ? <SidebarHint>{t('community.noDmsYet')}</SidebarHint> : null}
          </SidebarSection>

          <SidebarSection
            title={t('community.groups')}
            count={groups.length}
            open={!collapsed.groups}
            onToggle={() => toggleSection('groups')}
            onAdd={() => setSheet('group')}
            addLabel={t('community.createGroup')}
          >
            <Button
              label={t('community.createGroup')}
              variant="outline"
              small
              inline
              onPress={() => setSheet('group')}
            />
            {groups.map((g) => (
              <MotionPressable
                key={g.id}
                onPress={() => router.push({ pathname: '/community/channels/[id]', params: { id: g.id, name: g.name } } as never)}
                accessibilityRole="button"
                accessibilityLabel={g.name}
                style={styles.homeRow}
              >
                <Icon name="users" size={16} color={theme.textSecondary} />
                <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{g.name}</AppText>
                <Meta>{g.memberCount}</Meta>
              </MotionPressable>
            ))}
            {groups.length === 0 ? <SidebarHint>{t('community.noGroupsYet')}</SidebarHint> : null}
          </SidebarSection>
        </>
      ) : null}

      <ComposerSheet
        kind={sheet}
        spaceLabel={composerName ?? t('community.home')}
        communityId={composerCommunity}
        dmContacts={dms}
        busy={busy}
        setBusy={setBusy}
        onClose={() => setSheet(null)}
        onNotice={setNotice}
        onCreated={onCreated}
      />
    </Screen>
  );
}

/** One destination in the horizontal toolbar: glyph over a word, both muted
 *  until pressed. A count on the corner (DM requests) turns the glyph into an
 *  attention marker without adding a second notification system. */
function ToolbarItem({ icon, label, badge, onPress }: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  badge?: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      style={styles.toolItem}
    >
      <View>
        <Icon name={icon} size={18} color={theme.textSecondary} />
        {badge ? (
          <View style={[styles.toolBadge, { backgroundColor: theme.primary, borderColor: theme.surface }]}>
            <AppText style={[styles.toolBadgeText, { color: theme.onPrimary }]}>{badge > 9 ? '9+' : String(badge)}</AppText>
          </View>
        ) : null}
      </View>
      <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={1}>{label}</AppText>
    </MotionPressable>
  );
}

/** A chat-list section, Discord's way: a small tracked header you can tap to
 *  collapse (the chevron turns), with the section's "+" and optional search on
 *  the right, and the rows below when open. `server` sections title the
 *  community list, so they carry a slightly stronger header. */
function SidebarSection({ title, count, open, onToggle, onAdd, addLabel, onSearch, searchLabel, variant, children }: {
  title: string;
  count?: number;
  open: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addLabel?: string;
  /** Optional search entry, drawn beside the "+". */
  onSearch?: () => void;
  searchLabel?: string;
  variant?: 'plain' | 'server';
  children: React.ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Pressable
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          hitSlop={6}
          style={styles.sectionToggle}
        >
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} color={theme.textSecondary} />
          <AppText
            style={[
              typeScale.overline,
              { color: theme.textSecondary },
              variant === 'server' ? { color: theme.text } : null,
            ]}
            numberOfLines={1}
          >
            {title}
          </AppText>
          {typeof count === 'number' ? (
            <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>{count}</AppText>
          ) : null}
        </Pressable>
        {onSearch ? (
          <Pressable
            onPress={() => { haptics.selection(); onSearch(); }}
            accessibilityRole="button"
            accessibilityLabel={searchLabel ?? title}
            hitSlop={8}
            style={styles.sectionAdd}
          >
            <Icon name="search" size={16} color={theme.textSecondary} />
          </Pressable>
        ) : null}
        {onAdd ? (
          <Pressable
            onPress={() => { haptics.selection(); onAdd(); }}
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

/** Quiet explanatory line inside a section list ("No groups yet"). */
function SidebarHint({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <AppText style={[typeScale.caption, { color: theme.textSecondary, paddingVertical: spacing[2], paddingLeft: spacing[6] }]}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  // Home list rows: one line each, the way a chat list reads.
  homeRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 48, paddingVertical: spacing[1], paddingHorizontal: spacing[1],
    borderRadius: radius.control,
  },
  communityTile: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  toolBadge: {
    position: 'absolute', top: -5, right: -9, minWidth: 15, height: 15, borderRadius: 8,
    borderWidth: 1.5, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center',
  },
  toolBadgeText: { fontSize: 8, lineHeight: 10, fontVariant: ['tabular-nums'] },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2], paddingTop: spacing[2] },
  headCopy: { flex: 1, gap: 2 },
  barIcon: {
    width: 40, height: 40, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  toolbar: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[1],
    paddingVertical: spacing[1], borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[3],
  },
  toolItem: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 40, paddingHorizontal: spacing[2], borderRadius: radius.control,
  },
  section: { gap: 0, paddingTop: spacing[3] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  sectionToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 32 },
  sectionAdd: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, marginTop: spacing[2],
  },
});
