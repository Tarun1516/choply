// Who is in a conversation and on what terms. It is the body of the Members page:
//
//   Add member        by username, for whoever the settings allow.
//   Waiting to join   requests the owner and admins accept or decline.
//   The roster        each cook's role; the owner and admins can promote,
//                     demote and remove, others can send a removal request.
//   Removal requests  the two-level approval queue (owner, then first admin).
//
// The channel's switches and invite link stay on its info page.
// Security lives on the server (communityRoles.ts + 0050 definer functions);
// this renders what `GET /channels/:id` says the viewer may do.
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import ProfileAvatar from '@/components/ProfileAvatar';
import { Meta } from '@/components/ui';
import { api } from '@/lib/client';
import {
  addChannelMember,
  approveRemovalRequest,
  getChannelDetail,
  listChannelJoinRequests,
  listChannelMembers,
  listRemovalRequests,
  rejectRemovalRequest,
  removeChannelMember,
  requestMemberRemoval,
  resolveChannelJoinRequest,
  searchCooks,
  setChannelMemberRole,
  type ChannelDetail,
  type CookHit,
  type RemovalRequest,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';
import { t } from '@/lib/i18n';

interface MemberRow {
  id: string;
  displayName: string;
  username?: string | null;
  avatarUrl: string | null;
  role: string;
}

export default function ChannelMembers({ channelId, onChanged }: {
  channelId: string;
  /** Fired after a change (role, removal) so the page refetches. */
  onChanged?: () => void;
}) {
  const theme = useTheme();
  const [detail, setDetail] = useState<ChannelDetail | null>(null);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [requests, setRequests] = useState<RemovalRequest[]>([]);
  const [viewer, setViewer] = useState<{ isOwner: boolean; isFirstAdmin: boolean; role: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add-member search.
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CookHit[]>([]);
  // Removal request composer for one target.
  const [removing, setRemoving] = useState<MemberRow | null>(null);
  const [reason, setReason] = useState('');
  const [waiting, setWaiting] = useState<Array<{ userId: string; displayName: string }>>([]);
  const [confirmRemove, setConfirmRemove] = useState<MemberRow | null>(null);

  const load = useCallback(async () => {
    try {
      const [d, m] = await Promise.all([getChannelDetail(channelId), listChannelMembers(channelId)]);
      setDetail(d);
      setMembers(m.data);
      setError(null);
      if (d.canManage) {
        void listRemovalRequests(channelId)
          .then((r) => { setRequests(r.data); setViewer(r.viewer); })
          .catch(() => { setRequests([]); setViewer(null); });
        void listChannelJoinRequests(channelId)
          .then((r) => setWaiting(r.data))
          .catch(() => setWaiting([]));
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [channelId]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  useEffect(() => {
    if (!addOpen) return;
    const term = query.trim();
    if (term.length < 2) { setHits([]); return; }
    const timer = setTimeout(() => {
      void searchCooks(term).then((r) => setHits(r.data)).catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query, addOpen]);

  const flash = (msg: string) => { setNotice(msg); setError(null); };

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    haptics.selection();
    setBusy(key);
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const promote = (m: MemberRow) => run(`role-${m.id}`, async () => {
    await setChannelMemberRole(channelId, m.id, m.role === 'moderator' ? 'member' : 'admin');
    flash(t('community.settingsSaved'));
  });

  const removeNow = () => {
    const m = confirmRemove;
    setConfirmRemove(null);
    if (!m) return;
    void run(`rm-${m.id}`, async () => {
      await removeChannelMember(channelId, m.id);
      flash(t('community.memberRemoved'));
    });
  };

  const sendRemovalRequest = () => {
    if (!removing || reason.trim().length < 3) return;
    void run('removal', async () => {
      await requestMemberRemoval(channelId, removing.id, reason.trim());
      setRemoving(null);
      setReason('');
      flash(t('community.removalRequested'));
    });
  };

  const approve = (r: RemovalRequest) => run(`ap-${r.id}`, async () => {
    await approveRemovalRequest(channelId, r.id);
    flash(t('community.settingsSaved'));
  });
  const reject = (r: RemovalRequest) => run(`rj-${r.id}`, async () => {
    await rejectRemovalRequest(channelId, r.id);
    flash(t('community.settingsSaved'));
  });

  const answer = (userId: string, approve: boolean) => run(`join-${userId}`, async () => {
    await resolveChannelJoinRequest(channelId, userId, approve);
    flash(t('community.settingsSaved'));
  });

  const roleLabel = (role: string) => {
    if (role === 'owner') return t('community.roleOwner');
    if (role === 'moderator' || role === 'admin') return t('community.roleAdmin');
    return t('community.roleMember');
  };

  // A 1:1 chat has two people and nothing to manage.
  const dm = detail?.kind === 'dm';
  const isMember = (id: string) => members.some((m) => m.id === id);
  const ownerId = detail?.ownerId;

  return (
    <View style={styles.body}>
      <View style={styles.heading} accessibilityRole="header">
        <AppText variant="display" style={{ flex: 1 }}>{t('community.membersTitle')}</AppText>
        {detail ? <Meta tabular>{detail.memberCount}</Meta> : null}
      </View>

      {notice ? (
        <View style={[styles.notice, { backgroundColor: theme.secondarySoft, borderColor: theme.secondary }]}>
          <Icon name="check-circle" size={14} color={theme.secondaryText} />
          <AppText style={[typeScale.caption, { color: theme.secondaryText, flex: 1 }]}>{notice}</AppText>
        </View>
      ) : null}
      {error ? (
        <View style={[styles.notice, { backgroundColor: theme.surfaceMuted, borderColor: theme.error }]}>
          <Icon name="alert-triangle" size={14} color={theme.error} />
          <AppText style={[typeScale.caption, { color: theme.error, flex: 1 }]}>{error}</AppText>
        </View>
      ) : null}

                  {detail?.canAdd && !dm ? (
                    addOpen ? (
                      <View style={[styles.addBox, { borderColor: theme.border }]}>
                        <Input
                          placeholder={t('community.searchCooksByUsername')}
                          value={query}
                          onChangeText={setQuery}
                          autoCapitalize="none"
                          autoFocus
                          icon={<Icon name="search" size={18} color={theme.textSecondary} />}
                        />
                        {hits.map((cook) => {
                          const already = isMember(cook.id);
                          return (
                            <View key={cook.id} style={[styles.row, { borderBottomColor: theme.border }]}>
                              <ProfileAvatar uri={cook.avatarUrl} name={cook.displayName} size={32} />
                              <View style={{ flex: 1, gap: 1 }}>
                                <AppText variant="captionStrong" numberOfLines={1}>{cook.displayName}</AppText>
                                {cook.username ? <Meta numberOfLines={1}>@{cook.username}</Meta> : null}
                              </View>
                              {already ? <Meta>{t('community.alreadyMember')}</Meta> : (
                                <Button
                                  label={t('community.addMember')}
                                  small
                                  inline
                                  loading={busy === `add-${cook.id}`}
                                  onPress={() => void run(`add-${cook.id}`, async () => {
                                    await addChannelMember(channelId, cook.id, 'member');
                                    setQuery(''); setHits([]);
                                    flash(t('community.settingsSaved'));
                                  })}
                                />
                              )}
                            </View>
                          );
                        })}
                        {query.trim().length >= 2 && hits.length === 0 ? <Meta>{t('community.noCooksFound')}</Meta> : null}
                        <Button label={t('common.cancel')} variant="quiet" small onPress={() => { setAddOpen(false); setQuery(''); setHits([]); }} />
                      </View>
                    ) : (
                      <Button
                        label={t('community.addMember')}
                        variant="action"
                        icon={<Icon name="plus" size={18} color={theme.onFilled} />}
                        onPress={() => setAddOpen(true)}
                      />
                    )
                  ) : null}

                  {removing ? (
                    <View style={[styles.addBox, { borderColor: theme.border }]}>
                      <AppText variant="captionStrong">{`${t('community.requestRemoval')}: ${removing.displayName}`}</AppText>
                      <Input
                        label={t('community.removalReasonLabel')}
                        placeholder={t('community.removalReasonPlaceholder')}
                        value={reason}
                        onChangeText={setReason}
                        multiline
                        maxLength={280}
                        autoFocus
                      />
                      <View style={styles.rowActions}>
                        <Button label={t('community.requestRemoval')} variant="action" small loading={busy === 'removal'} disabled={reason.trim().length < 3} onPress={sendRemovalRequest} />
                        <Button label={t('common.cancel')} variant="quiet" small onPress={() => { setRemoving(null); setReason(''); }} />
                      </View>
                    </View>
                  ) : null}

      {waiting.length > 0 ? (
        <>
          <AppText variant="titleMedium">{t('community.waitingToJoin')}</AppText>
          {waiting.map((w) => (
            <View key={w.userId} style={[styles.reqCard, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
              <AppText variant="captionStrong">{w.displayName}</AppText>
              <View style={styles.rowActions}>
                <Button label={t('community.letIn')} variant="support" small loading={busy === `join-${w.userId}`} onPress={() => void answer(w.userId, true)} />
                <Button label={t('community.turnAway')} variant="outline" small onPress={() => void answer(w.userId, false)} />
              </View>
            </View>
          ))}
          <View style={[styles.divider, { backgroundColor: theme.border }]} />
        </>
      ) : null}

                  {members.filter((m) => m.role !== 'pending').map((m) => {
                    const isOwnerRow = m.id === ownerId || m.role === 'owner';
                    const isAdminRow = m.role === 'moderator' || m.role === 'admin';
                    const canPromote = !dm && detail?.canManage && !isOwnerRow;
                    const canRemoveNow = !dm && detail?.canManage && !isOwnerRow;
                    const canRequest = !dm && !canRemoveNow && detail?.canRemove && !isOwnerRow && m.id !== detail?.ownerId;
                    return (
                      <View key={m.id} style={[styles.memberRow, { borderBottomColor: theme.border }]}>
                        <ProfileAvatar uri={m.avatarUrl} name={m.displayName} size={34} />
                        <View style={{ flex: 1, gap: 1 }}>
                          <AppText variant="captionStrong" numberOfLines={1}>{m.displayName}</AppText>
                          <Meta numberOfLines={1}>{[m.username ? `@${m.username}` : null, roleLabel(m.role)].filter(Boolean).join(', ')}</Meta>
                        </View>
                        {canPromote ? (
                          <Pressable
                            onPress={() => promote(m)}
                            accessibilityRole="button"
                            accessibilityLabel={isAdminRow ? t('community.demoteAdmin') : t('community.promoteAdmin')}
                            hitSlop={8}
                            style={[styles.iconBtn, { borderColor: theme.border }]}
                          >
                            <Icon name={isAdminRow ? 'shield-check' : 'check-circle'} size={16} color={isAdminRow ? theme.ink : theme.textSecondary} />
                          </Pressable>
                        ) : null}
                        {canRemoveNow ? (
                          <Pressable
                            onPress={() => setConfirmRemove(m)}
                            accessibilityRole="button"
                            accessibilityLabel={t('community.removeMember')}
                            hitSlop={8}
                            style={[styles.iconBtn, { borderColor: theme.border }]}
                          >
                            <Icon name="circle-minus" size={16} color={theme.error} />
                          </Pressable>
                        ) : canRequest ? (
                          <Pressable
                            onPress={() => { setRemoving(m); setReason(''); setNotice(null); }}
                            accessibilityRole="button"
                            accessibilityLabel={t('community.requestRemoval')}
                            hitSlop={8}
                            style={[styles.iconBtn, { borderColor: theme.border }]}
                          >
                            <Icon name="circle-minus" size={16} color={theme.textSecondary} />
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })}

      {requests.length > 0 ? (
        <>
          <View style={[styles.divider, { backgroundColor: theme.border }]} />
          <AppText variant="titleMedium">{t('community.removalRequestsTitle')}</AppText>
                  {requests.map((r) => {
                    const canApprove = r.awaiting === 'owner' ? Boolean(viewer?.isOwner) : r.awaiting === 'first_admin' ? Boolean(viewer?.isFirstAdmin) : false;
                    return (
                      <View key={r.id} style={[styles.reqCard, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
                        <AppText variant="captionStrong">{t('community.removeMember')}: {r.targetName}</AppText>
                        <Meta>{r.requesterName}</Meta>
                        {r.reason ? <AppText style={[typeScale.caption, { color: theme.text }]}>{r.reason}</AppText> : null}
                        <Meta>
                          {r.level1By
                            ? `${t('community.removalLevel1')}${r.level1ByName ? `, ${r.level1ByName}` : ''}`
                            : t('community.removalAwaitingOwner')}
                          {', '}
                          {r.awaiting === 'first_admin' ? t('community.removalAwaitingAdmin') : r.awaiting === 'done' ? t('community.removalLevel2') : ''}
                        </Meta>
                        {canApprove ? (
                          <View style={styles.rowActions}>
                            <Button label={t('community.removalApprove')} variant="support" small loading={busy === `ap-${r.id}`} onPress={() => approve(r)} />
                            <Button label={t('community.removalReject')} variant="outline" small loading={busy === `rj-${r.id}`} onPress={() => reject(r)} />
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
        </>
      ) : null}

      <ConfirmDialog
        visible={confirmRemove !== null}
        title={t('community.removeMember')}
        message={confirmRemove?.displayName}
        confirmLabel={t('community.removeMember')}
        tone="danger"
        onConfirm={removeNow}
        onCancel={() => setConfirmRemove(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[2] },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[2] },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    padding: spacing[2], borderRadius: radius.control, borderWidth: 1,
  },
  addBox: { gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingVertical: spacing[2], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  memberRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    minHeight: 52, paddingVertical: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconBtn: {
    width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.control, borderWidth: 1,
  },
  reqCard: { gap: spacing[1], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: spacing[2] },
});
