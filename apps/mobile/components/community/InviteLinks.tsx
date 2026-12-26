// Invite links for a channel or a community: make one, copy it, and see who made
// each. The server decides who gets the link itself (every member of an open
// place, otherwise only its creator); a row without one still shows in the log.
import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import CopyButton from '@/components/CopyButton';
import Icon from '@/components/Icon';
import { Meta } from '@/components/ui';
import {
  createChannelInvite, createCommunityInvite, listChannelInvites, listCommunityInvites,
  revokeChannelInvite, revokeCommunityInvite, type InviteLink, type InviteLinkList,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

const API = {
  channel: { create: createChannelInvite, list: listChannelInvites, revoke: revokeChannelInvite },
  community: { create: (id: string) => createCommunityInvite(id), list: listCommunityInvites, revoke: revokeCommunityInvite },
} as const;

function usesLabel(l: InviteLink): string {
  if (l.maxUses) return t('community.inviteUses', { used: l.uses, max: l.maxUses });
  if (l.uses === 0) return t('community.inviteNotUsed');
  return l.uses === 1 ? t('community.inviteUsedOnce') : t('community.inviteUsedTimes', { count: l.uses });
}

export default function InviteLinks({ scope, id, canCreate }: {
  scope: 'channel' | 'community';
  id: string;
  canCreate: boolean;
}) {
  const theme = useTheme();
  const [list, setList] = useState<InviteLinkList | null>(null);
  // Links made on this visit, kept in case the server cannot show them again.
  const [made, setMade] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<InviteLink | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await API[scope].list(id));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [scope, id]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await API[scope].create(id);
      setMade((prev) => ({ ...prev, [res.id]: res.link }));
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    const target = revoking;
    setRevoking(null);
    if (!target) return;
    try {
      await API[scope].revoke(target.id);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <View style={styles.body}>
      {list ? <Meta>{list.audience === 'members' ? t('community.inviteAudienceMembers') : t('community.inviteAudienceCreator')}</Meta> : null}
      {error ? (
        <View style={styles.inline}>
          <Icon name="alert-triangle" size={14} color={theme.error} />
          <AppText style={[typeScale.caption, styles.flex, { color: theme.error }]}>{error}</AppText>
        </View>
      ) : null}
      {canCreate ? (
        <Button label={t('community.createInviteLink')} variant="outline" loading={busy} icon={<Icon name="plus" size={18} color={theme.text} />} onPress={() => void create()} />
      ) : null}
      {list && list.data.length === 0 ? <Meta>{t('community.channelInviteEmpty')}</Meta> : null}

      {(list?.data ?? []).map((l) => {
        const link = l.link ?? made[l.id];
        const who = l.mine ? t('community.inviteCreatedByYou') : t('community.inviteCreatedBy', { name: l.createdByName });
        const details = [
          usesLabel(l),
          new Date(l.createdAt).toLocaleDateString(),
          l.expiresAt ? t('community.expiresOn', { date: new Date(l.expiresAt).toLocaleDateString() }) : null,
        ].filter(Boolean).join(', ');
        return (
          <View key={l.id} style={[styles.row, { borderColor: theme.border }]}>
            <View style={styles.inline}>
              <View style={styles.flex}>
                <AppText variant="captionStrong">{who}</AppText>
                <Meta tabular>{details}</Meta>
              </View>
              {l.canRevoke ? <Button label={t('community.revoke')} small inline variant="quiet" onPress={() => setRevoking(l)} /> : null}
            </View>
            {!l.working ? (
              <View style={styles.inline}>
                <Icon name="alert-triangle" size={14} color={theme.warningText} />
                <AppText style={[typeScale.caption, styles.flex, { color: theme.warningText }]}>{t('community.inviteStopped')}</AppText>
              </View>
            ) : link ? (
              <>
                <AppText variant="caption" tone="secondary" numberOfLines={1} ellipsizeMode="middle" selectable>{link}</AppText>
                <CopyButton value={link} />
              </>
            ) : null}
          </View>
        );
      })}

      <ConfirmDialog
        visible={revoking !== null}
        title={t('community.inviteRevokeTitle')}
        message={t('community.inviteRevokeBody')}
        confirmLabel={t('community.revoke')}
        tone="danger"
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing[2] },
  flex: { flex: 1, gap: 2 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  row: { gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
});
