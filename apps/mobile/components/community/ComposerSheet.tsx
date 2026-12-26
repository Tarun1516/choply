// The one creation surface (channel / community / group / DM), as a bottom
// sheet. Used by the community hub and by a community's own page.
//
// Keyboard-safe (the Create button stays reachable when the soft keyboard is
// up) and closed by a visible control.
import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import ProfileAvatar from '@/components/ProfileAvatar';
import SheetClose from '@/components/SheetClose';
import Toggle from '@/components/Toggle';
import { Meta } from '@/components/ui';
import {
  createChannel,
  createCommunity,
  createCommunityChannel,
  createGroup,
  getDmPolicy,
  openDirectMessage,
  searchCooks,
  setDmPolicy,
  type SpaceChannelBrief,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

export type SheetKind = null | 'community' | 'channel' | 'group' | 'dm';

/** A label + optional description with a Toggle: one role-setting row, shared
 *  by the creation sheet and the channel manage sheet. */
export function SettingRow({ label, description, value, onValueChange }: {
  label: string; description?: string; value: boolean; onValueChange: (v: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.settingRow, { borderColor: theme.border }]}>
      <View style={{ flex: 1, gap: 1 }}>
        <AppText style={[typeScale.body, { color: theme.text }]}>{label}</AppText>
        {description ? <Meta>{description}</Meta> : null}
      </View>
      <Toggle value={value} onValueChange={onValueChange} accessibilityLabel={label} />
    </View>
  );
}

function DmPolicyPicker({ onNotice }: { onNotice: (m: string) => void }) {
  const theme = useTheme();
  const [policy, setPolicy] = useState<'anyone' | 'mutual' | 'request' | null>(null);
  useEffect(() => {
    void getDmPolicy().then((r) => setPolicy(r.dmPolicy)).catch(() => setPolicy('anyone'));
  }, []);
  const choose = async (next: 'anyone' | 'mutual' | 'request') => {
    const prev = policy;
    setPolicy(next);
    try {
      await setDmPolicy(next);
      onNotice(t('community.dmPolicySaved'));
    } catch (e) {
      setPolicy(prev ?? 'anyone');
      onNotice(errorMessage(e));
    }
  };
  const options: Array<{ key: 'anyone' | 'mutual' | 'request'; label: string; desc: string; icon: React.ComponentProps<typeof Icon>['name'] }> = [
    { key: 'anyone', label: t('community.dmPolicyAnyone'), desc: t('community.dmPolicyAnyoneDesc'), icon: 'users' },
    { key: 'mutual', label: t('community.dmPolicyMutual'), desc: t('community.dmPolicyMutualDesc'), icon: 'shield-check' },
    { key: 'request', label: t('community.dmPolicyRequest'), desc: t('community.dmPolicyRequestDesc'), icon: 'inbox' },
  ];
  return (
    <View style={{ gap: spacing[2] }}>
      <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>
        {t('community.dmPolicyTitle')}
      </AppText>
      {options.map((o) => {
        const on = policy === o.key;
        return (
          <Pressable
            key={o.key}
            onPress={() => void choose(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            accessibilityHint={o.desc}
            style={[
              styles.policyRow,
              on
                ? { backgroundColor: theme.ink, borderColor: theme.ink }
                : { backgroundColor: theme.surfaceMuted, borderColor: theme.border },
            ]}
          >
            <Icon name={o.icon} size={18} color={on ? theme.onInverseSurface : theme.textSecondary} />
            <View style={{ flex: 1, gap: 1 }}>
              <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.text }]}>{o.label}</AppText>
              <AppText style={[typeScale.caption, { color: on ? theme.onInverseSurface : theme.textSecondary }]} numberOfLines={2}>
                {o.desc}
              </AppText>
            </View>
            {on ? <Icon name="check" size={16} color={theme.onInverseSurface} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

interface ComposerProps {
  kind: SheetKind;
  /** The space a channel would be created in, shown in the sheet subtitle. */
  spaceLabel: string;
  communityId: string | null;
  /** Existing 1:1 conversations: offered as the contacts for a new group. */
  dmContacts: SpaceChannelBrief[];
  busy: boolean;
  setBusy: (v: boolean) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
  /** `created` is the new conversation to step into, when there is one. */
  onCreated: (kind: 'community' | 'channel' | 'group' | 'dm', created?: { id: string; name: string }) => Promise<void>;
}

/** The one creation surface: channel / community / group / DM.
 *
 *  Keyboard safety is structural, not incidental: the sheet is capped to a
 *  fraction of the viewport, its body scrolls, and the primary action is
 *  pinned INSIDE the sheet's padding (not inside the scroll), so the soft
 *  keyboard can never push the Create button out of reach. */
export default function ComposerSheet({ kind, spaceLabel, communityId, dmContacts, busy, setBusy, onClose, onNotice, onCreated }: ComposerProps) {
  const theme = useTheme();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [cookQuery, setCookQuery] = useState('');
  const [cooks, setCooks] = useState<Array<{ id: string; displayName: string; username?: string | null; avatarUrl: string | null }>>([]);
  // Role settings, asked at creation and editable later from Settings:
  // may plain members add people, may they request removals, is the space
  // read-only for them? Admins and the owner always can.
  const [membersCanAdd, setMembersCanAdd] = useState(false);
  const [membersCanRemove, setMembersCanRemove] = useState(false);
  // "Allow everyone to message" (channels start as a discussion).
  const [membersCanPost, setMembersCanPost] = useState(true);
  // Group creation: contacts chosen from existing DM conversations + search.
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);

  useEffect(() => {
    if (kind === null) {
      setName(''); setDescription(''); setVisibility('public'); setCookQuery(''); setCooks([]);
      setMembersCanAdd(false); setMembersCanRemove(false); setMembersCanPost(true);
      setGroupMemberIds([]);
    }
  }, [kind]);

  useEffect(() => {
    if (kind !== 'dm' && kind !== 'group') return;
    const term = cookQuery.trim();
    if (term.length < 2) { setCooks([]); return; }
    const timer = setTimeout(() => {
      void searchCooks(term).then((r) => setCooks(r.data)).catch(() => setCooks([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [cookQuery, kind]);

  const toggleGroupMember = (userId: string) => {
    haptics.selection();
    setGroupMemberIds((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  };

  const title = kind === 'community'
    ? t('community.createCommunity')
    : kind === 'group'
      ? t('community.createGroup')
      : kind === 'dm'
        ? t('community.newDirectMessage')
        : t('community.createChannel');

  const submit = async () => {
    if (!kind || busy) return;
    if (kind !== 'dm' && !name.trim()) return;
    setBusy(true);
    try {
      const roleSettings = { membersCanAdd, membersCanRemove, readOnlyMembers: !membersCanPost };
      // The new conversation, so the caller can step straight into it.
      let opened: { id: string; name: string } | undefined;
      let invited: { id: string; name: string } | undefined;
      if (kind === 'community') {
        await createCommunity({ name: name.trim(), description: description.trim() || undefined, visibility, ...roleSettings });
        onNotice(t('community.communityCreated'));
      } else if (kind === 'group') {
        const group = await createGroup({ name: name.trim(), memberIds: groupMemberIds.length ? groupMemberIds : undefined });
        onNotice(t('community.groupCreated'));
        opened = { id: group.id, name: group.name };
      } else if (kind === 'channel') {
        const input = {
          name: name.trim(),
          description: description.trim() || undefined,
          visibility,
          ...roleSettings,
          membersCanPost,
        };
        const created: { id: string; name: string; inviteLink?: string } = communityId
          ? await createCommunityChannel(communityId, input)
          : await createChannel(input);
        // A private channel is reached by its invite link, so it opens on the
        // info page, which shows the link with a copy button.
        onNotice(t('community.channelCreated'));
        if (created.inviteLink) invited = { id: created.id, name: created.name };
        else opened = { id: created.id, name: created.name };
      }
      await onCreated(kind, opened);
      if (invited) router.push({ pathname: '/community/channels/info/[id]', params: invited } as never);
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
                        <View style={{ flex: 1, gap: 1 }}>
                          <AppText variant="titleMedium" numberOfLines={1}>{cook.displayName}</AppText>
                          {cook.username ? <Meta numberOfLines={1}>@{cook.username}</Meta> : null}
                        </View>
                        <Icon name="message-circle" size={18} color={theme.textSecondary} />
                      </MotionPressable>
                    ))}
                    {cookQuery.trim().length >= 2 && cooks.length === 0 ? (
                      <Meta>{t('community.noCooksFound')}</Meta>
                    ) : null}
                  </View>
                  {/* Who may message ME: the same three-mode choice the
                      recipient's setting applies to anyone starting a DM. */}
                  <DmPolicyPicker onNotice={onNotice} />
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
                  {kind === 'group' ? (
                    <View style={{ gap: spacing[2] }}>
                      <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>
                        {t('community.groupMembers')}
                      </AppText>
                      {dmContacts.filter((c) => c.peerId).map((contact) => {
                        const uid = contact.peerId as string;
                        const on = groupMemberIds.includes(uid);
                        return (
                          <MotionPressable
                            key={contact.id}
                            onPress={() => toggleGroupMember(uid)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: on }}
                            accessibilityLabel={contact.name}
                            style={[styles.cookRow, { borderColor: theme.border }]}
                          >
                            <ProfileAvatar uri={null} name={contact.name} size={32} />
                            <AppText variant="titleMedium" style={{ flex: 1 }} numberOfLines={1}>{contact.name}</AppText>
                            <Icon name={on ? 'check-circle' : 'plus'} size={18} color={on ? theme.primaryText : theme.textSecondary} />
                          </MotionPressable>
                        );
                      })}
                      {dmContacts.filter((c) => c.peerId).length === 0 ? (
                        <Meta>{t('community.noContactsYet')}</Meta>
                      ) : null}
                      <Input
                        placeholder={t('community.searchCooks')}
                        value={cookQuery}
                        onChangeText={setCookQuery}
                        autoCapitalize="none"
                        icon={<Icon name="search" size={18} color={theme.textSecondary} />}
                        accessibilityLabel={t('community.searchCooks')}
                      />
                      {cooks.map((cook) => {
                        const on = groupMemberIds.includes(cook.id);
                        return (
                          <MotionPressable
                            key={cook.id}
                            onPress={() => toggleGroupMember(cook.id)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: on }}
                            accessibilityLabel={cook.displayName}
                            style={[styles.cookRow, { borderColor: theme.border }]}
                          >
                            <ProfileAvatar uri={cook.avatarUrl} name={cook.displayName} size={32} />
                            <View style={{ flex: 1, gap: 1 }}>
                              <AppText variant="titleMedium" numberOfLines={1}>{cook.displayName}</AppText>
                              {cook.username ? <Meta numberOfLines={1}>@{cook.username}</Meta> : null}
                            </View>
                            <Icon name={on ? 'check-circle' : 'plus'} size={18} color={on ? theme.primaryText : theme.textSecondary} />
                          </MotionPressable>
                        );
                      })}
                      {cookQuery.trim().length >= 2 && cooks.length === 0 ? (
                        <Meta>{t('community.noCooksFound')}</Meta>
                      ) : null}
                      {groupMemberIds.length > 0 ? (
                        <Meta>{t('community.selectedCount', { count: groupMemberIds.length })}</Meta>
                      ) : null}
                    </View>
                  ) : null}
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
                  {/* Role settings asked at creation (a community or a channel
                      alike), editable later by the owner/admin: who may add
                      people, who may request removals, and whether members
                      can post at all. */}
                  {kind !== 'group' ? (
                    <View style={{ gap: spacing[2] }}>
                      <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>
                        {t('community.addSettingsTitle')}
                      </AppText>
                      <SettingRow
                        label={t('community.settingsMembersAdd')}
                        value={membersCanAdd}
                        onValueChange={setMembersCanAdd}
                      />
                      <SettingRow
                        label={t('community.settingsMembersRemove')}
                        value={membersCanRemove}
                        onValueChange={setMembersCanRemove}
                      />
                      <SettingRow
                        label={t('community.settingsAnyoneCanMessage')}
                        description={t('community.settingsAnyoneCanMessageDesc')}
                        value={membersCanPost}
                        onValueChange={setMembersCanPost}
                      />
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

const styles = StyleSheet.create({
  settingRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[2], paddingHorizontal: spacing[3],
    borderRadius: radius.control, borderWidth: 1, minHeight: 56,
  },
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
  policyRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1, minHeight: 54,
  },
});
