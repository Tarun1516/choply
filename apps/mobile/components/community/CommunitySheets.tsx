// The sheets an owner or manager uses on a community: invite a cook by role,
// hand out invite links, and change the role settings. The API re-checks every
// action; these only render what it allows.
import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import ProfileAvatar from '@/components/ProfileAvatar';
import SheetClose from '@/components/SheetClose';
import { Meta } from '@/components/ui';
import InviteLinks from '@/components/community/InviteLinks';
import ToggleRow, { useAutoSave } from '@/components/community/ToggleRow';
import {
  addCommunityMember,
  searchCooks,
  updateCommunitySettings,
  type CommunityBrief,
  type CommunityMember,
} from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { t } from '@/lib/i18n';

/** Invite a cook into a community by ROLE. Owners/managers only; the role is
 *  what decides which channels the invitee gets (member → public channels,
 *  moderator/owner → private ones too). */
export function InviteMemberSheet({ community, existing, onClose, onInvited, onError }: {
  community: CommunityBrief | null;
  existing: CommunityMember[];
  onClose: () => void;
  onInvited: () => void;
  onError: (m: string) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [cooks, setCooks] = useState<Array<{ id: string; displayName: string; username?: string | null; avatarUrl: string | null }>>([]);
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

/** Invite LINKS for one community. A link is the only way into a private
 *  community besides a direct add. */
export function InviteLinksSheet({ community, canCreate, onClose }: { community: CommunityBrief | null; canCreate: boolean; onClose: () => void }) {
  const theme = useTheme();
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
            <ScrollView style={styles.sheetScroll} keyboardShouldPersistTaps="handled">
              {community ? <InviteLinks scope="community" id={community.id} canCreate={canCreate} /> : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Community settings for the owner/manager: the same three role toggles set
 *  at creation, changeable forever. Each saves as it is flipped. */
export function CommunitySettingsSheet({ community, onClose, onSaved }: { community: CommunityBrief | null; onClose: () => void; onSaved: () => void }) {
  const theme = useTheme();
  const [error, setError] = useState<string | null>(null);
  const communityId = community?.id;
  useEffect(() => { setError(null); }, [communityId]);

  const save = useCallback(async (patch: Partial<{ membersCanAdd: boolean; membersCanRemove: boolean; readOnlyMembers: boolean }>) => {
    if (!communityId) return;
    setError(null);
    await updateCommunitySettings(communityId, patch);
    onSaved();
  }, [communityId, onSaved]);
  const fail = useCallback((e: unknown) => setError(errorMessage(e)), []);
  const [values, change] = useAutoSave(
    community
      ? {
          membersCanAdd: Boolean(community.membersCanAdd),
          membersCanRemove: Boolean(community.membersCanRemove),
          readOnlyMembers: Boolean(community.readOnlyMembers),
        }
      : null,
    save,
    fail,
  );

  return (
    <Modal visible={community !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={[styles.backdropFill, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]} onPress={(e) => e.stopPropagation()}>
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.sheetHead}>
              <AppText variant="title" style={{ flex: 1 }}>{t('community.communitySettingsTitle')}</AppText>
              <SheetClose onClose={onClose} />
            </View>
            {error ? <Meta>{error}</Meta> : null}
            {values ? (
              <View style={{ gap: spacing[2] }}>
                <ToggleRow label={t('community.settingsMembersAdd')} value={values.membersCanAdd} onValueChange={(v) => change({ membersCanAdd: v })} />
                <ToggleRow label={t('community.settingsMembersRemove')} value={values.membersCanRemove} onValueChange={(v) => change({ membersCanRemove: v })} />
                <ToggleRow label={t('community.settingsReadOnly')} description={t('community.settingsReadOnlyDesc')} value={values.readOnlyMembers} onValueChange={(v) => change({ readOnlyMembers: v })} />
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
});
