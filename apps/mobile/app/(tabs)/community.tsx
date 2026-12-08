// Community tab — the Discord/Slack-shaped home for channels, communities,
// groups and direct messages.
//
// Layout (mobile adaptation of the two-pane desktop pattern):
//   1. a community rail: "Home" (DMs + groups) then every community, plus "+"
//   2. the selected space's channels, with an inline "+" to create one
//   3. Direct messages and Groups sections with inline "New" affordances
//
// Creation happens IN this page (bottom sheet), never on a separate route:
// the user's explicit requirement. The sheet is the same component for
// channel/community/group; a DM starts from a cook search.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import ProfileAvatar from '@/components/ProfileAvatar';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import {
  createChannel,
  createCommunity,
  createCommunityChannel,
  createGroup,
  joinChannel,
  joinCommunity,
  listChannels,
  listCommunities,
  listCommunityChannels,
  listDirectConversations,
  openDirectMessage,
  searchCooks,
  type ChannelBrief,
  type CommunityBrief,
  type SpaceChannelBrief,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

type RailSelection = { kind: 'home' } | { kind: 'community'; id: string };

export default function CommunityScreen() {
  const theme = useTheme();
  const [communities, setCommunities] = useState<CommunityBrief[]>([]);
  const [selection, setSelection] = useState<RailSelection>({ kind: 'home' });
  const [channels, setChannels] = useState<SpaceChannelBrief[]>([]);
  const [direct, setDirect] = useState<SpaceChannelBrief[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sheet, setSheet] = useState<null | 'community' | 'channel' | 'group' | 'dm'>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadCommunities = useCallback(async () => {
    try {
      const res = await listCommunities();
      setCommunities(res.data);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  const loadSpace = useCallback(async (sel: RailSelection) => {
    setLoading(true);
    try {
      if (sel.kind === 'home') {
        const [discover, dms] = await Promise.all([
          listChannels(),
          listDirectConversations(),
        ]);
        setChannels(discover.data.map((c) => ({ ...c, kind: 'channel' as const, communityId: null })));
        setDirect(dms.data);
      } else {
        const res = await listCommunityChannels(sel.id);
        setChannels(res.data);
        setDirect([]);
      }
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadCommunities(); }, [loadCommunities]);
  useEffect(() => { void loadSpace(selection); }, [selection, loadSpace]);

  const selectedCommunity = selection.kind === 'community'
    ? communities.find((c) => c.id === selection.id) ?? null
    : null;

  const openChannel = useCallback(async (ch: ChannelBrief) => {
    haptics.selection();
    if (!ch.isMember && ch.visibility !== 'private') {
      try {
        await joinChannel(ch.id);
        await loadSpace(selection);
      } catch {
        /* the channel screen surfaces the join state */
      }
    }
    router.push(`/community/channels/${ch.id}` as never);
  }, [loadSpace, selection]);

  const onCreated = useCallback(async (kind: 'community' | 'channel' | 'group' | 'dm') => {
    setSheet(null);
    if (kind === 'community') await loadCommunities();
    await loadSpace(selection);
  }, [loadCommunities, loadSpace, selection]);

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('community.title')}</AppText>
            <Meta>
              {selectedCommunity
                ? selectedCommunity.name
                : t('community.hubSubtitle')}
            </Meta>
          </View>
          <Button
            label={t('community.newAction')}
            icon={<Icon name="plus" size={18} color={theme.onPrimary} />}
            small
            onPress={() => setSheet('channel')}
          />
        </View>
      </Reveal>

      {/* Community rail — the mobile form of Discord's server column. */}
      <View style={styles.rail}>
        <RailItem
          label={t('community.home')}
          icon="users"
          active={selection.kind === 'home'}
          onPress={() => setSelection({ kind: 'home' })}
        />
        {communities.map((c) => (
          <RailItem
            key={c.id}
            label={c.name}
            active={selection.kind === 'community' && selection.id === c.id}
            onPress={() => setSelection({ kind: 'community', id: c.id })}
          />
        ))}
        <RailItem
          label={t('community.createCommunity')}
          icon="plus"
          onPress={() => setSheet('community')}
        />
      </View>

      {error ? <LoadError message={error} onRetry={() => void loadSpace(selection)} /> : null}
      {notice ? (
        <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
          <Icon name="check-circle" size={16} color={theme.secondaryText} />
          <AppText style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
        </View>
      ) : null}

      {loading ? <SkeletonList rows={4} /> : null}

      {!loading && selection.kind === 'home' && channels.length === 0 && direct.length === 0 ? (
        <EmptyState
          icon="users"
          title={t('community.emptyHubTitle')}
          body={t('community.emptyHubBody')}
        />
      ) : null}

      {/* Channels ------------------------------------------------------- */}
      {!loading && channels.length > 0 ? (
        <View style={styles.section}>
          <SectionHeader
            title={selectedCommunity ? selectedCommunity.name : t('community.channels')}
            action={t('community.addShort')}
            onAction={() => setSheet('channel')}
          />
          <View style={styles.list}>
            {channels.map((ch) => (
              <ChannelRow key={ch.id} channel={ch} onPress={() => void openChannel(ch)} />
            ))}
          </View>
        </View>
      ) : null}

      {/* Direct messages + groups --------------------------------------- */}
      {!loading && selection.kind === 'home' ? (
        <View style={styles.section}>
          <SectionHeader
            title={t('community.directMessages')}
            action={t('community.newShort')}
            onAction={() => setSheet('dm')}
          />
          <View style={styles.list}>
            {direct.filter((d) => d.kind === 'dm').map((dm) => (
              <ChannelRow key={dm.id} channel={dm} onPress={() => void openChannel(dm)} />
            ))}
            <ActionRow icon="plus" label={t('community.newDirectMessage')} onPress={() => setSheet('dm')} />
          </View>
        </View>
      ) : null}

      {!loading && selection.kind === 'home' ? (
        <View style={styles.section}>
          <SectionHeader
            title={t('community.groups')}
            action={t('community.newShort')}
            onAction={() => setSheet('group')}
          />
          <View style={styles.list}>
            {direct.filter((d) => d.kind === 'group').map((g) => (
              <ChannelRow key={g.id} channel={g} onPress={() => void openChannel(g)} />
            ))}
            <ActionRow icon="plus" label={t('community.newGroup')} onPress={() => setSheet('group')} />
          </View>
        </View>
      ) : null}

      {selectedCommunity && !selectedCommunity.isMember ? (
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
      ) : null}

      <ComposerSheet
        kind={sheet}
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

/** One rail tile: a circular monogram (communities) or a glyph (Home/new). */
function RailItem({ label, icon, active, onPress }: {
  label: string; icon?: React.ComponentProps<typeof Icon>['name']; active?: boolean; onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: Boolean(active) }}
      style={styles.railItem}
    >
      <View
        style={[
          styles.railDisc,
          {
            backgroundColor: active ? theme.ink : theme.surface,
            borderColor: active ? theme.ink : theme.border,
          },
        ]}
      >
        {icon ? (
          <Icon name={icon} size={18} color={active ? theme.onInverseSurface : theme.textSecondary} />
        ) : (
          <AppText style={[typeScale.captionStrong, { color: active ? theme.onInverseSurface : theme.text }]}>
            {label.slice(0, 1).toUpperCase()}
          </AppText>
        )}
      </View>
      <AppText
        variant="caption"
        numberOfLines={1}
        style={[styles.railLabel, { color: active ? theme.text : theme.textSecondary }]}
      >
        {label}
      </AppText>
    </MotionPressable>
  );
}

function ChannelRow({ channel, onPress }: { channel: ChannelBrief | SpaceChannelBrief; onPress: () => void }) {
  const theme = useTheme();
  const kind = 'kind' in channel ? channel.kind : 'channel';
  const glyph = kind === 'dm' ? 'message-circle' : kind === 'group' ? 'users' : 'hash';
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${channel.name} — ${channel.memberCount} members`}
      style={[styles.row, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}
    >
      <View style={[styles.rowGlyph, { backgroundColor: theme.surfaceMuted }]}>
        <Icon name={glyph} size={16} color={theme.text} />
      </View>
      <View style={styles.rowCopy}>
        <AppText variant="titleMedium" numberOfLines={1}>{channel.name}</AppText>
        <Meta tabular>
          {kind === 'dm'
            ? t('community.directMessage')
            : `${channel.memberCount} ${channel.memberCount === 1 ? t('community.member') : t('community.members', { count: channel.memberCount })}`}
        </Meta>
      </View>
      {channel.isMember ? null : (
        <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>{t('community.join')}</AppText>
      )}
      <Icon name="chevron-right" size={18} color={theme.textSecondary} />
    </MotionPressable>
  );
}

function ActionRow({ icon, label, onPress }: { icon: React.ComponentProps<typeof Icon>['name']; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.actionRow}
    >
      <Icon name={icon} size={16} color={theme.textSecondary} />
      <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{label}</AppText>
    </MotionPressable>
  );
}

interface ComposerProps {
  kind: null | 'community' | 'channel' | 'group' | 'dm';
  communityId: string | null;
  busy: boolean;
  setBusy: (v: boolean) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
  onCreated: (kind: 'community' | 'channel' | 'group' | 'dm') => Promise<void>;
}

/** The one creation surface: channel / community / group / DM. */
function ComposerSheet({ kind, communityId, busy, setBusy, onClose, onNotice, onCreated }: ComposerProps) {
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
      router.push(`/community/channels/${dm.id}` as never);
    } catch (e) {
      onNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={kind !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel="Close">
        <Pressable
          style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
          onPress={(e) => e.stopPropagation()}
          accessibilityViewIsModal
        >
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <AppText variant="title">{title}</AppText>

          {kind === 'dm' ? (
            <View style={styles.sheetBody}>
              <Input
                placeholder={t('community.searchCooks')}
                value={cookQuery}
                onChangeText={setCookQuery}
                autoCapitalize="none"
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
            </View>
          ) : (
            <View style={styles.sheetBody}>
              <Input
                label={kind === 'community' ? t('community.communityName') : t('community.channelName')}
                placeholder={kind === 'group' ? t('community.groupNamePlaceholder') : t('channel.channelNamePlaceholder')}
                value={name}
                onChangeText={setName}
                maxLength={80}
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
              <Button
                label={title}
                variant="action"
                loading={busy}
                disabled={busy || !name.trim()}
                onPress={() => void submit()}
              />
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  rail: { flexDirection: 'row', gap: spacing[3], paddingVertical: spacing[1] },
  railItem: { width: 56, alignItems: 'center', gap: spacing[1] },
  railDisc: {
    width: 48, height: 48, borderRadius: radius.control,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
  },
  railLabel: { textAlign: 'center', maxWidth: 56 },
  section: { gap: spacing[2] },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[3], paddingVertical: spacing[3],
    borderRadius: radius.card, borderWidth: 1, minHeight: 64,
  },
  rowGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  rowCopy: { flex: 1, gap: 2 },
  actionRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 44, paddingHorizontal: spacing[2],
  },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3], maxHeight: '88%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill, marginBottom: spacing[1] },
  sheetBody: { gap: spacing[3] },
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
});