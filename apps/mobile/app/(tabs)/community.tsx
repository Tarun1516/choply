// Community tab — the chat home, laid out on Discord's mobile model.
//
// The conversation list itself lives in the sidebar drawer (the control under
// the back button, components/CommunitySidebar.tsx), so this page is a summary
// of where you are, not a second copy of the list:
//
//   1. the head       — the account, then the app's own name and one line of
//      state; bell and "+" on the right
//   2. quick actions  — Search · Saved · Direct messages, one row, glyph + word
//   3. the open space — join state or the members block with its management
//      entry points (rules, moderation queue, invite links)
//
// Creation happens IN this page (bottom sheet), never on a separate route.
// The sheet is shared by channel/community/group; a DM starts from a cook
// search. It is keyboard-safe (the Create button stays reachable when the
// soft keyboard is up) and every sheet has a visible close affordance.
import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View,
} from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import ProfileAvatar from '@/components/ProfileAvatar';
import SheetClose from '@/components/SheetClose';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import {
  addCommunityMember,
  createChannel,
  createCommunity,
  createCommunityChannel,
  createCommunityInvite,
  createGroup,
  getCommunityRules,
  joinChannel,
  joinCommunity,
  listCommunities,
  listCommunityChannels,
  listCommunityInvites,
  listCommunityMembers,
  listNotifications,
  listUnreadCounts,
  openDirectMessage,
  revokeCommunityInvite,
  searchCooks,
  type CommunityBrief,
  type CommunityInvite,
  type CommunityMember,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { Illustrations } from '@/lib/illustrations';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { storageGet, storageSet } from '@/lib/storage';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';

type RailSelection = { kind: 'home' } | { kind: 'community'; id: string };
type SheetKind = null | 'community' | 'channel' | 'group' | 'dm';

export default function CommunityScreen() {
  const theme = useTheme();
  const { user } = useSession();
  const viewerId = user?.id ?? '';
  const [communities, setCommunities] = useState<CommunityBrief[]>([]);
  const [selection, setSelection] = useState<RailSelection>({ kind: 'home' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<SheetKind>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [roster, setRoster] = useState<{ data: CommunityMember[]; canManage: boolean } | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invitesOpen, setInvitesOpen] = useState(false);
  // Unread notifications: shown as a dot on the bell, refreshed with the hub.
  const [unread, setUnread] = useState(0);

  const loadCommunities = useCallback(async () => {
    try {
      const res = await listCommunities();
      setCommunities(res.data);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  // The hub is a summary page now: the channel, community and DM lists live
  // in the sidebar drawer, so this only needs the data the page itself shows
  // (members, welcome, join state). The community channel fetch stays as the
  // reachability probe the loading and error states hang off.
  const loadSpace = useCallback(async (sel: RailSelection) => {
    setLoading(true);
    try {
      if (sel.kind === 'community') await listCommunityChannels(sel.id);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadCommunities(); }, [loadCommunities]);
  useEffect(() => { void loadSpace(selection); }, [selection, loadSpace]);
  useEffect(() => {
    void listNotifications().then((r) => setUnread(r.unread)).catch(() => setUnread(0));
  }, [selection]);

  // Creation lives beside the lists, and the lists are in the drawer now: its
  // section "+" navigates here with `sheet=<kind>`, `communityId` (the space it
  // was browsing, so a channel lands where the cook expected) and `created`
  // (a fresh stamp on every hand-off, so a second creation from the same space
  // is still a new navigation). The params are consumed once per focus so
  // returning to the tab later does not reopen a sheet.
  const { sheet: sheetParam, communityId: communityParam, created: createdParam } =
    useLocalSearchParams<{ sheet?: string; communityId?: string; created?: string }>();
  useFocusEffect(
    useCallback(() => {
      if (sheetParam === 'community' || sheetParam === 'channel' || sheetParam === 'group' || sheetParam === 'dm') {
        // Adopt the drawer's space first: creating a channel while the hub is
        // on "home" used to make it a top-level channel, not a community one.
        if (communityParam) {
          setSelection((prev) => (
            prev.kind === 'community' && prev.id === communityParam ? prev : { kind: 'community', id: communityParam }
          ));
        }
        setSheet(sheetParam);
        router.setParams({ sheet: undefined, communityId: undefined } as never);
      }
      // Always refetch on focus: the hub is a summary of data other surfaces
      // (the drawer, channel screens, sheets) change, and showing the copy
      // from before the last creation is exactly the "it is not reflecting"
      // bug. Both lists are cheap and the page is visible while this runs.
      void loadCommunities();
      // `selection` is read but not a dependency on purpose: adopting a space
      // above sets it, and the load for that space runs when the tab refocuses.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sheetParam, communityParam, createdParam, loadCommunities]),
  );

  /** The roster of the open community (also tells the UI if we may invite). */
  const loadRoster = useCallback(async (communityId: string) => {
    try {
      setRoster(await listCommunityMembers(communityId));
    } catch {
      setRoster(null); // a roster is support, not the screen
    }
  }, []);
  useEffect(() => {
    if (selection.kind !== 'community') { setRoster(null); return; }
    void loadRoster(selection.id);
  }, [selection, loadRoster]);

  const selectedCommunity = selection.kind === 'community'
    ? communities.find((c) => c.id === selection.id) ?? null
    : null;

  // Welcome card: once per community, shown to a member who has not seen it.
  // Local (per device) rather than a server flag: a welcome is a courtesy,
  // and storing "seen" server-side would leak nothing useful.
  const [welcome, setWelcome] = useState<{ id: string; rules: string[] } | null>(null);
  useEffect(() => {
    if (selection.kind !== 'community' || !selectedCommunity?.isMember || !viewerId) { setWelcome(null); return; }
    const communityId = selection.id;
    let alive = true;
    void (async () => {
      const seen = await storageGet(`choply.welcome.${viewerId}.${communityId}`);
      if (seen || !alive) return;
      const rules = await getCommunityRules(communityId).then((r) => r.data).catch(() => [] as string[]);
      if (alive) setWelcome({ id: communityId, rules });
    })();
    return () => { alive = false; };
  }, [selection, selectedCommunity?.isMember, viewerId]);
  const dismissWelcome = useCallback(async () => {
    if (welcome) await storageSet(`choply.welcome.${viewerId}.${welcome.id}`, '1');
    setWelcome(null);
  }, [viewerId, welcome]);

  const onCreated = useCallback(async (kind: 'community' | 'channel' | 'group' | 'dm') => {
    setSheet(null);
    if (kind === 'community') await loadCommunities();
    await loadSpace(selection);
  }, [loadCommunities, loadSpace, selection]);

  const spaceLabel = selectedCommunity ? selectedCommunity.name : t('community.home');
  const memberCount = selectedCommunity?.isMember ? roster?.data.length : undefined;

  return (
    <Screen topInset={false}>
      {/* The back plate stays on the hub too: it is the one screen that can be
          reached from anywhere (a notification, a deep link), so it must always
          offer a way out. The sidebar control sits under it, matching every
          other screen in the product. */}
      <ChoplyTopBar />


      {/* Head ───────────────────────────────────────────────────────────────
          Discord's DM home header: who you are on the left (their avatar and
          name), the screen's own name under it, and the two chrome actions on
          the right. In a community it names that community and its state. */}
      <Reveal>
        <View style={styles.head}>
          <ProfileAvatar uri={user?.avatarUrl} name={user?.displayName} size={32} />
          <View style={styles.headCopy}>
            <AppText variant="title" numberOfLines={1}>
              {selectedCommunity ? selectedCommunity.name : t('community.title')}
            </AppText>
            <View style={styles.headMetaRow}>
              <Icon
                name={selectedCommunity ? (selectedCommunity.visibility === 'private' ? 'lock' : 'users') : 'hash'}
                size={14}
                color={theme.textSecondary}
              />
              <Meta numberOfLines={1}>
                {selectedCommunity
                  ? [
                    selectedCommunity.visibility === 'private' ? t('community.private') : t('community.public'),
                    memberCount !== undefined
                      ? t(memberCount === 1 ? 'community.memberOne' : 'community.members', { count: memberCount })
                      : null,
                  ].filter(Boolean).join(' · ')
                  : t('community.hubSubtitle')}
              </Meta>
            </View>
          </View>
          <View style={styles.headActions}>
            <BarIcon
              name="bell"
              label={t('notifications.title')}
              dot={unread > 0}
              onPress={() => router.push('/notifications' as never)}
            />
            <BarIcon
              name="plus"
              label={t('community.newAction')}
              filled
              onPress={() => setSheet('channel')}
            />
          </View>
        </View>
      </Reveal>

      {/* Toolbar ────────────────────────────────────────────────────────────
          One row of glyph + word, the way Slack's top bar works on mobile:
          primary destinations first, everything else behind More. */}
      <View style={[styles.toolbar, { borderColor: theme.border }]}>
        <ToolbarItem icon="search" label={t('common.search')} onPress={() => router.push('/community/search' as never)} />
        <ToolbarItem icon="star" label={t('common.saved')} onPress={() => router.push('/(tabs)/library' as never)} />
        <ToolbarItem icon="message-circle" label={t('community.directMessages')} onPress={() => setSheet('dm')} />
      </View>

      {error ? <LoadError message={error} onRetry={() => void loadSpace(selection)} /> : null}
      {/* Welcome card: the community's rules, once, for a new member. */}
      {welcome ? (
        <View style={[styles.welcome, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.welcomeHead}>
            <AppText variant="titleMedium">{t('community.welcomeTitle')}</AppText>
            <Pressable onPress={() => void dismissWelcome()} accessibilityRole="button" accessibilityLabel={t('common.close')} hitSlop={8}>
              <Icon name="x" size={16} color={theme.textSecondary} />
            </Pressable>
          </View>
          <Meta>{t('community.welcomeBody')}</Meta>
          {welcome.rules.slice(0, 5).map((rule, i) => (
            <View key={i} style={styles.welcomeRule}>
              <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{i + 1}</AppText>
              <AppText style={[typeScale.caption, { color: theme.text, flex: 1 }]} numberOfLines={2}>{rule}</AppText>
            </View>
          ))}
          <Button label={t('common.gotIt')} small inline onPress={() => void dismissWelcome()} />
        </View>
      ) : null}
      {notice ? (
        <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
          <Icon name="check-circle" size={16} color={theme.secondaryText} />
          <AppText style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
        </View>
      ) : null}

      {loading ? <SkeletonList rows={4} /> : null}

      {/* With the channel list living in the sidebar, "empty" means no
          communities yet: that is the one thing this page still starts. */}
      {!loading && communities.length === 0 ? (
        <EmptyState
          image={Illustrations.community}
          title={t('community.emptyHubTitle')}
          body={t('community.emptyHubBody')}
          actionLabel={t('community.createCommunity')}
          onAction={() => setSheet('community')}
        />
      ) : null}

      {selectedCommunity && !selectedCommunity.isMember ? (
        selectedCommunity.visibility === 'private' ? (
          // Access-based: a private community is invite-only. The join button
          // here used to POST anyway, which the API now refuses.
          <View style={[styles.notice, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
            <Icon name="lock" size={16} color={theme.textSecondary} />
            <AppText style={[typeScale.caption, { color: theme.textSecondary, flex: 1 }]}>
              {t('community.privateInviteOnly')}
            </AppText>
          </View>
        ) : (
          <Button
            label={t('community.joinCommunity')}
            variant="support"
            onPress={async () => {
              try {
                await joinCommunity(selectedCommunity.id);
                await loadCommunities();
                await loadSpace(selection);
              } catch (e) {
                setNotice(errorMessage(e));
              }
            }}
          />
        )
      ) : null}

      {selectedCommunity && selectedCommunity.isMember ? (
        // The members block is the one detail view that stays on the page:
        // its footer carries the community's management entry points (rules,
        // moderation queue, invite links), which the sidebar does not hold.
        <SidebarSection
          title={t('community.membersTitle')}
          count={roster?.data.length}
          open
          onToggle={() => undefined}
          onAdd={roster?.canManage ? () => setInviteOpen(true) : undefined}
          addLabel={t('community.inviteMember')}
        >
          {(roster?.data ?? []).slice(0, 6).map((m) => (
            <View key={m.userId} style={styles.memberRow}>
              <ProfileAvatar uri={m.avatarUrl} name={m.displayName} size={24} />
              <AppText variant="captionStrong" numberOfLines={1} style={{ flex: 1 }}>{m.displayName}</AppText>
              <Meta>{m.role}</Meta>
            </View>
          ))}
          {(roster?.data.length ?? 0) > 6 ? <SidebarHint>{`+${(roster?.data.length ?? 0) - 6}`}</SidebarHint> : null}
          <View style={styles.memberActions}>
            {/* The members list's own footer, Slack's "View all members":
                the rules are readable by every member, management by managers. */}
            <AdminRow
              icon="shield-check"
              label={t('moderation.rulesTitle')}
              onPress={() => router.push({ pathname: '/community/rules/[id]', params: { id: selectedCommunity.id, canManage: roster?.canManage ? '1' : '0' } } as never)}
            />
            {roster?.canManage ? (
              <>
                <AdminRow
                  icon="alert-triangle"
                  label={t('moderation.openQueue')}
                  onPress={() => router.push({ pathname: '/moderation', params: { communityId: selectedCommunity.id } } as never)}
                />
                <AdminRow icon="link" label={t('community.inviteLinks')} onPress={() => setInvitesOpen(true)} />
              </>
            ) : null}
          </View>
        </SidebarSection>
      ) : null}

      <InviteMemberSheet
        community={inviteOpen ? selectedCommunity : null}
        existing={roster?.data ?? []}
        onClose={() => setInviteOpen(false)}
        onInvited={() => {
          setInviteOpen(false);
          if (selection.kind === 'community') void loadRoster(selection.id);
        }}
        onError={setNotice}
      />

      <InviteLinksSheet
        community={invitesOpen ? selectedCommunity : null}
        onClose={() => setInvitesOpen(false)}
      />

      <ComposerSheet
        kind={sheet}
        spaceLabel={spaceLabel}
        communityId={selection.kind === 'community' ? selection.id : null}
        busy={busy}
        setBusy={setBusy}
        onClose={() => setSheet(null)}
        onNotice={setNotice}
        onCreated={onCreated}
      />
    </Screen>
  );
}

/** A 40pt round icon button for the workspace head. `filled` is the one lead
 *  control on the page. */
function BarIcon({ name, label, dot, filled, onPress }: {
  name: React.ComponentProps<typeof Icon>['name'];
  label: string;
  dot?: boolean;
  filled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={[
        styles.barIcon,
        filled
          ? { backgroundColor: theme.primary, borderColor: theme.primary }
          : { backgroundColor: theme.surface, borderColor: theme.border },
      ]}
    >
      <Icon name={name} size={18} color={filled ? theme.onFilled : theme.text} />
      {dot ? <View style={[styles.barDot, { backgroundColor: theme.secondary }]} /> : null}
    </Pressable>
  );
}

/** One destination in the horizontal toolbar: glyph over a word, both muted
 *  until pressed. */
function ToolbarItem({ icon, label, onPress }: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.toolItem}
    >
      <Icon name={icon} size={18} color={theme.textSecondary} />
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
              { color: theme.textSecondary, textTransform: 'uppercase', letterSpacing: 0.6 },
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

/** An admin action inside the members section: glyph + word, full-width row. */
function AdminRow({ icon, label, onPress }: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.adminRow}
    >
      <Icon name={icon} size={18} color={theme.textSecondary} />
      <AppText style={[typeScale.body, { color: theme.text }]} numberOfLines={1}>{label}</AppText>
      <Icon name="chevron-right" size={14} color={theme.textSecondary} />
    </MotionPressable>
  );
}

interface ComposerProps {
  kind: SheetKind;
  /** The space a channel would be created in, shown in the sheet subtitle. */
  spaceLabel: string;
  communityId: string | null;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
  onCreated: (kind: 'community' | 'channel' | 'group' | 'dm') => Promise<void>;
}

/** The one creation surface: channel / community / group / DM.
 *
 *  Keyboard safety is structural, not incidental: the sheet is capped to a
 *  fraction of the viewport, its body scrolls, and the primary action is
 *  pinned INSIDE the sheet's padding (not inside the scroll), so the soft
 *  keyboard can never push the Create button out of reach. */
function ComposerSheet({ kind, spaceLabel, communityId, busy, setBusy, onClose, onNotice, onCreated }: ComposerProps) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [cookQuery, setCookQuery] = useState('');
  const [cooks, setCooks] = useState<Array<{ id: string; displayName: string; avatarUrl: string | null }>>([]);

  useEffect(() => {
    if (kind === null) {
      setName(''); setDescription(''); setVisibility('public'); setCookQuery(''); setCooks([]);
    }
  }, [kind]);

  useEffect(() => {
    if (kind !== 'dm') return;
    const term = cookQuery.trim();
    if (term.length < 2) { setCooks([]); return; }
    const timer = setTimeout(() => {
      void searchCooks(term).then((r) => setCooks(r.data)).catch(() => setCooks([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [cookQuery, kind]);

  const title = kind === 'community'
    ? t('community.createCommunity')
    : kind === 'group'
      ? t('community.newGroup')
      : kind === 'dm'
        ? t('community.newDirectMessage')
        : t('community.createChannel');

  const submit = async () => {
    if (!kind || busy) return;
    if (kind !== 'dm' && !name.trim()) return;
    setBusy(true);
    try {
      if (kind === 'community') {
        await createCommunity({ name: name.trim(), description: description.trim() || undefined, visibility });
        onNotice(t('community.communityCreated'));
      } else if (kind === 'group') {
        await createGroup({ name: name.trim() });
        onNotice(t('community.groupCreated'));
      } else if (kind === 'channel') {
        if (communityId) {
          await createCommunityChannel(communityId, { name: name.trim(), description: description.trim() || undefined, visibility });
        } else {
          await createChannel({ name: name.trim(), description: description.trim() || undefined, visibility });
        }
        onNotice(t('community.channelCreated'));
      }
      await onCreated(kind);
    } catch (e) {
      onNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const startDm = async (userId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const dm = await openDirectMessage(userId);
      await onCreated('dm');
      router.push({ pathname: '/community/channels/[id]', params: { id: dm.id, name: dm.name } } as never);
    } catch (e) {
      onNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // A Modal on a phone must fill the screen and anchor the sheet to the
  // bottom edge. The sheet's height is its CONTENT (capped), never a fixed
  // half of the screen: a short DM sheet should be short, and a long channel
  // form should scroll instead of overflowing.
  return (
    <Modal visible={kind !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <Pressable style={[styles.backdropFill, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
            onPress={(e) => e.stopPropagation()}
            accessibilityViewIsModal
          >
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="title">{title}</AppText>
                {kind === 'channel' ? <Meta>{spaceLabel}</Meta> : null}
              </View>
              <SheetClose onClose={onClose} />
            </View>

            <ScrollView
              style={styles.sheetScroll}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetBody}
            >
              {kind === 'dm' ? (
                <>
                  <Input
                    placeholder={t('community.searchCooks')}
                    value={cookQuery}
                    onChangeText={setCookQuery}
                    autoCapitalize="none"
                    autoFocus
                    icon={<Icon name="search" size={18} color={theme.textSecondary} />}
                    accessibilityLabel={t('community.searchCooks')}
                  />
                  <View style={styles.cookList}>
                    {cooks.map((cook) => (
                      <MotionPressable
                        key={cook.id}
                        onPress={() => void startDm(cook.id)}
                        accessibilityRole="button"
                        accessibilityLabel={cook.displayName}
                        style={[styles.cookRow, { borderColor: theme.border }]}
                      >
                        <ProfileAvatar uri={cook.avatarUrl} name={cook.displayName} size={36} />
                        <AppText variant="titleMedium" style={{ flex: 1 }}>{cook.displayName}</AppText>
                        <Icon name="message-circle" size={18} color={theme.textSecondary} />
                      </MotionPressable>
                    ))}
                    {cookQuery.trim().length >= 2 && cooks.length === 0 ? (
                      <Meta>{t('community.noCooksFound')}</Meta>
                    ) : null}
                  </View>
                </>
              ) : (
                <>
                  <Input
                    label={
                      kind === 'community'
                        ? t('community.communityName')
                        : kind === 'group'
                          ? t('community.groupName')
                          : t('community.channelName')
                    }
                    placeholder={kind === 'group' ? t('community.groupNamePlaceholder') : t('channel.channelNamePlaceholder')}
                    value={name}
                    onChangeText={setName}
                    maxLength={80}
                    autoFocus
                  />
                  {kind !== 'group' ? (
                    <Input
                      label={t('community.descriptionOptional')}
                      placeholder={t('community.descriptionPlaceholder')}
                      value={description}
                      onChangeText={setDescription}
                      multiline
                    />
                  ) : null}
                  {kind !== 'group' ? (
                    <View style={styles.visibilityRow}>
                      {(['public', 'private'] as const).map((v) => {
                        const on = visibility === v;
                        return (
                          <Pressable
                            key={v}
                            onPress={() => setVisibility(v)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: on }}
                            style={[
                              styles.visibilityOption,
                              on
                                ? { backgroundColor: theme.ink, borderColor: theme.ink }
                                : { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
                            ]}
                          >
                            <Icon name={v === 'private' ? 'lock' : 'users'} size={14} color={on ? theme.onInverseSurface : theme.textSecondary} />
                            <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }]}>
                              {v === 'private' ? t('community.private') : t('community.public')}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : null}
                </>
              )}
            </ScrollView>

            {kind !== 'dm' ? (
              <Button
                label={title}
                variant="action"
                loading={busy}
                disabled={busy || !name.trim()}
                onPress={() => void submit()}
              />
            ) : null}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Invite a cook into a community by ROLE. Owners/managers only; the role is
 *  what decides which channels the invitee gets (member → public channels,
 *  moderator/owner → private ones too). */
function InviteMemberSheet({ community, existing, onClose, onInvited, onError }: {
  community: CommunityBrief | null;
  existing: CommunityMember[];
  onClose: () => void;
  onInvited: () => void;
  onError: (m: string) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [cooks, setCooks] = useState<Array<{ id: string; displayName: string; avatarUrl: string | null }>>([]);
  const [role, setRole] = useState<'member' | 'moderator'>('member');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!community) { setQuery(''); setCooks([]); setRole('member'); }
  }, [community]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) { setCooks([]); return; }
    const timer = setTimeout(() => {
      void searchCooks(term).then((r) => setCooks(r.data)).catch(() => setCooks([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const invite = async (userId: string) => {
    if (!community || busy) return;
    setBusy(userId);
    try {
      await addCommunityMember(community.id, userId, role);
      onInvited();
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const inCommunity = new Set(existing.map((m) => m.userId));

  return (
    <Modal visible={community !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={[styles.backdropFill, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <AppText variant="title" style={{ flex: 1 }}>{t('community.inviteMember')}</AppText>
              <SheetClose onClose={onClose} />
            </View>
            <View style={styles.visibilityRow}>
              {(['member', 'moderator'] as const).map((r) => {
                const on = role === r;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setRole(r)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[
                      styles.visibilityOption,
                      on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
                    ]}
                  >
                    <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }]}>
                      {r === 'member' ? t('community.roleMember') : t('community.roleModerator')}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <Input
              placeholder={t('community.searchCooks')}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              icon={<Icon name="search" size={18} color={theme.textSecondary} />}
              accessibilityLabel={t('community.searchCooks')}
            />
            <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.cookList}>
                {cooks.map((cook) => {
                  const already = inCommunity.has(cook.id);
                  return (
                    <View key={cook.id} style={[styles.cookRow, { borderColor: theme.border }]}>
                      <ProfileAvatar uri={cook.avatarUrl} name={cook.displayName} size={36} />
                      <AppText variant="titleMedium" style={{ flex: 1 }} numberOfLines={1}>{cook.displayName}</AppText>
                      {already ? (
                        <Meta>{t('community.alreadyMember')}</Meta>
                      ) : (
                        <Button
                          label={t('community.invite')}
                          small
                          inline
                          loading={busy === cook.id}
                          onPress={() => void invite(cook.id)}
                        />
                      )}
                    </View>
                  );
                })}
                {query.trim().length >= 2 && cooks.length === 0 ? <Meta>{t('community.noCooksFound')}</Meta> : null}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Invite LINKS for one community: create (token shown once), list, revoke.
 *  A link is the only way into a private community besides a direct add. */
function InviteLinksSheet({ community, onClose }: { community: CommunityBrief | null; onClose: () => void }) {
  const theme = useTheme();
  const [invites, setInvites] = useState<CommunityInvite[]>([]);
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (communityId: string) => {
    try { setInvites((await listCommunityInvites(communityId)).data); } catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => {
    setFreshToken(null); setError(null); setInvites([]);
    if (community) void load(community.id);
  }, [community, load]);

  const create = async () => {
    if (!community || busy) return;
    setBusy(true);
    try {
      const res = await createCommunityInvite(community.id, { maxUses: 0 });
      setFreshToken(res.token);
      await load(community.id);
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const revoke = async (id: string) => {
    if (!community) return;
    try { await revokeCommunityInvite(id); await load(community.id); } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal visible={community !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={[styles.backdropFill, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]} onPress={(e) => e.stopPropagation()}>
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <AppText variant="title" style={{ flex: 1 }}>{t('community.inviteLinks')}</AppText>
              <SheetClose onClose={onClose} />
            </View>
            {error ? <Meta>{error}</Meta> : null}
            <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled">
              {/* The token is shown ONCE: the server keeps only its hash. */}
              {freshToken ? (
                <View style={[styles.tokenBox, { borderColor: theme.primary, backgroundColor: theme.primarySoft }]}>
                  <Meta>{t('community.inviteLinkOnce')}</Meta>
                  <AppText variant="captionStrong" selectable style={styles.tokenText}>{`choply://community/join/${freshToken}`}</AppText>
                </View>
              ) : null}
              <Button label={t('community.createInviteLink')} variant="action" loading={busy} onPress={() => void create()} />
              {invites.length === 0 ? <Meta>{t('community.noInviteLinks')}</Meta> : null}
              {invites.map((inv) => (
                <View key={inv.id} style={[styles.inviteRow, { borderColor: theme.border }]}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="captionStrong">{t('community.inviteUses', { used: inv.uses, max: inv.maxUses ?? '∞' })}</AppText>
                    <Meta tabular>{inv.expiresAt ? t('community.expiresOn', { date: new Date(inv.expiresAt).toLocaleDateString() }) : t('community.neverExpires')}</Meta>
                  </View>
                  <Button label={t('community.revoke')} small inline variant="quiet" onPress={() => void revoke(inv.id)} />
                </View>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Head: avatar, name + meta, actions.
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2], paddingTop: spacing[2] },
  headCopy: { flex: 1, gap: 2 },
  headMetaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  headActions: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  barIcon: {
    width: 40, height: 40, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  barDot: { position: 'absolute', top: 9, right: 10, width: 8, height: 8, borderRadius: radius.pill },

  // Quick actions: one thin row under the head.
  toolbar: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingVertical: spacing[1], borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth,
    marginTop: spacing[3],
  },
  toolItem: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 40, paddingHorizontal: spacing[2], borderRadius: radius.control,
  },

  // Sections and rows: the members block is the only list left on the page.
  section: { gap: 0, paddingTop: spacing[3] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', minHeight: 32 },
  sectionToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 32 },
  sectionAdd: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 36, paddingHorizontal: spacing[1] },
  memberActions: { gap: 0, paddingTop: spacing[1] },
  adminRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 40, paddingHorizontal: spacing[1], borderRadius: radius.control,
  },

  welcome: { gap: spacing[2], padding: spacing[4], borderRadius: radius.card, borderWidth: 1, marginTop: spacing[3] },
  welcomeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  welcomeRule: { flexDirection: 'row', gap: spacing[2], alignItems: 'flex-start' },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, marginTop: spacing[2],
  },

  // Sheets (creation / invite / links) share one anatomy.
  backdrop: { flex: 1 },
  backdropFill: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3],
    // Cap, not a fixed half: a short sheet stays short, a tall form scrolls.
    maxHeight: '88%',
  },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetBody: { gap: spacing[3], paddingBottom: spacing[1] },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill, marginBottom: spacing[1] },
  cookList: { gap: spacing[2] },
  cookRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  visibilityRow: { flexDirection: 'row', gap: spacing[2] },
  visibilityOption: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2],
    minHeight: 44, borderRadius: radius.control, borderWidth: 1,
  },
  tokenBox: { gap: spacing[1], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  tokenText: { fontVariant: ['tabular-nums'] },
  inviteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth },
});
