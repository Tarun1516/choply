// Workspace members + invites/join-requests (FR-7.2–7.6).
//
// Member rows carry the lifecycle actions the API has always supported but no
// screen exposed: change role (FR-7.2), remove / leave (FR-7.6), and transfer
// ownership (FR-7.6, password re-auth per ADR-0008). Every action is gated in
// the UI by the actor's own role, then enforced again server-side — the client
// only hides controls it cannot legally use, it never grants anything.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, TextInput, Alert, ActivityIndicator, ScrollView, Modal } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { t } from '@/lib/i18n';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { changeMemberRole, removeMember, transferOwnership, fetchMe } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Member { userId: string; displayName: string | null; role: string; joinedAt: string }
interface Role { key: string; name: string }

/** Roles the API accepts for PATCH …/role. `owner` is set only by transfer. */
const ASSIGNABLE_ROLES = ['member', 'editor', 'admin'] as const;
/** Roles allowed to manage members (members.manage in BUILTIN_ROLE_PERMISSIONS). */
const MANAGER_ROLES = new Set(['owner', 'admin']);

export default function WorkspaceMembersScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [members, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [meId, setMeId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('member');
  const [busy, setBusy] = useState<string | null>(null);
  // FR-7.2 — role picker for an existing member.
  const [roleTarget, setRoleTarget] = useState<Member | null>(null);
  // FR-7.6 — ownership transfer (needs password re-auth) + typed-name delete.
  const [transferTarget, setTransferTarget] = useState<Member | null>(null);
  const [password, setPassword] = useState('');

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [r, rs] = await Promise.all([
        api.get<{ data: Member[] }>(`/workspaces/${id}/members`),
        api.get<{ data: Role[] }>(`/workspaces/${id}/roles`).catch(() => ({ data: [] as Role[] })),
      ]);
      setMembers(r.data);
      setRoles(rs.data);
    } catch { /* surfaced by the empty state + retry */ }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    void (async () => {
      try { const me = await fetchMe(); setMeId(me.id); } catch { /* signed out */ }
    })();
  }, []);

  const me = members.find((m) => m.userId === meId) ?? null;
  const canManage = me ? MANAGER_ROLES.has(me.role) : false;
  const isOwner = me?.role === 'owner';

  const invite = useCallback(async () => {
    if (!id || !email.trim()) return;
    try {
      await api.post(`/workspaces/${id}/invites`, { email: email.trim(), role });
      track(ANALYTICS_EVENTS.wsInviteSent, { role, workspace_id: id });
      Alert.alert(t('workspaces.inviteSent'), t('workspaces.inviteSentBody', { email }));
      setEmail('');
      void load();
    } catch (e) {
      Alert.alert(t('workspaces.couldNotInvite'), e instanceof Error ? e.message : 'Unknown');
    }
  }, [id, email, role, load]);

  // FR-7.2 — change a member's role.
  const applyRole = useCallback(async (target: Member, nextRole: string) => {
    if (!id) return;
    setBusy(target.userId);
    try {
      await changeMemberRole(id, target.userId, nextRole);
      setMembers((prev) => prev.map((m) => (m.userId === target.userId ? { ...m, role: nextRole } : m)));
      setRoleTarget(null);
    } catch (e) {
      Alert.alert(t('workspaces.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
    } finally {
      setBusy(null);
    }
  }, [id]);

  // FR-7.6 — remove another member, or leave yourself.
  const remove = useCallback((target: Member, self: boolean) => {
    if (!id) return;
    Alert.alert(
      self ? t('workspaces.leaveTitle') : t('workspaces.removeTitle'),
      self ? t('workspaces.leaveBody') : t('workspaces.removeBody', { name: target.displayName ?? target.userId.slice(0, 8) }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: self ? t('workspaces.leave') : t('common.remove'),
          style: 'destructive',
          onPress: async () => {
            setBusy(target.userId);
            try {
              await removeMember(id, target.userId);
              if (self) router.replace('/workspaces');
              else setMembers((prev) => prev.filter((m) => m.userId !== target.userId));
            } catch (e) {
              Alert.alert(t('workspaces.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
            } finally {
              setBusy(null);
            }
          },
        },
      ],
    );
  }, [id]);

  // FR-7.6 — transfer ownership (password re-auth; server verifies a recent session).
  const doTransfer = useCallback(async () => {
    if (!id || !transferTarget || !password.trim()) return;
    setBusy(transferTarget.userId);
    try {
      await transferOwnership(id, transferTarget.userId, password.trim());
      setTransferTarget(null);
      setPassword('');
      Alert.alert(t('workspaces.transferredTitle'), t('workspaces.transferredBody'));
      void load();
    } catch (e) {
      Alert.alert(t('workspaces.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
    } finally {
      setBusy(null);
    }
  }, [id, transferTarget, password, load]);

  return (
    <View style={{ flex: 1 }}>
      <UneatsTopBar />
      <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        <AppText style={{ ...typeScale.title, color: theme.text }}>{t('workspaces.membersTitle')}</AppText>

        {members.length === 0 ? (
          <AppText style={{ color: theme.textSecondary }}>{t('common.loading')}</AppText>
        ) : (
          members.map((item) => {
            const self = item.userId === meId;
            const isTargetOwner = item.role === 'owner';
            return (
              <View key={item.userId} style={{ padding: 12, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <AppText style={{ fontWeight: '600', color: theme.text }}>
                      {item.displayName ?? item.userId.slice(0, 8)}{self ? ` (${t('workspaces.you')})` : ''}
                    </AppText>
                    <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{new Date(item.joinedAt).toLocaleDateString()}</AppText>
                  </View>
                  <View style={{ backgroundColor: theme.surfaceMuted, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0 }}>
                    <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{item.role}</AppText>
                  </View>
                </View>

                {busy === item.userId ? <ActivityIndicator color={theme.primary} /> : null}
                {!isTargetOwner || canManage ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {/* FR-7.2 — change role (members.manage). */}
                    {canManage && !isTargetOwner ? (
                      <Pressable
                        onPress={() => setRoleTarget(item)}
                        accessibilityRole="button"
                        accessibilityLabel={t('workspaces.changeRole')}
                        style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg }}
                      >
                        <AppText style={{ color: theme.text, fontWeight: '600' }}>{t('workspaces.changeRole')}</AppText>
                      </Pressable>
                    ) : null}
                    {/* FR-7.6 — transfer ownership (owner only, to a non-owner). */}
                    {isOwner && !isTargetOwner && !self ? (
                      <Pressable
                        onPress={() => setTransferTarget(item)}
                        accessibilityRole="button"
                        accessibilityLabel={t('workspaces.makeOwner')}
                        style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg }}
                      >
                        <AppText style={{ color: theme.text, fontWeight: '600' }}>{t('workspaces.makeOwner')}</AppText>
                      </Pressable>
                    ) : null}
                    {/* FR-7.6 — remove (manage) or leave (self, never the owner). */}
                    {(!isTargetOwner && (canManage || self)) ? (
                      <Pressable
                        onPress={() => remove(item, self)}
                        accessibilityRole="button"
                        accessibilityLabel={self ? t('workspaces.leave') : t('common.remove')}
                        style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, borderWidth: 1, borderColor: theme.error, backgroundColor: theme.bg }}
                      >
                        <AppText style={{ color: theme.error, fontWeight: '600' }}>{self ? t('workspaces.leave') : t('common.remove')}</AppText>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            );
          })
        )}

        {canManage ? (
          <>
            <AppText style={{ fontWeight: '600', marginTop: 8, color: theme.text }}>{t('workspaces.inviteByEmailLabel')}</AppText>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder={t('workspaces.invitePlaceholder')}
              placeholderTextColor={theme.textSecondary}
              keyboardType="email-address"
              accessibilityLabel={t('workspaces.inviteByEmailLabel')}
              style={[{ fontFamily: fontFamily.system }, { borderWidth: 1, borderColor: theme.border, borderRadius: 0, padding: 12, backgroundColor: theme.surface, color: theme.text }]}
            />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {ASSIGNABLE_ROLES.map((r) => (
                <Pressable
                  key={r}
                  onPress={() => setRole(r)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: role === r }}
                  style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, backgroundColor: role === r ? theme.ai : theme.surface, borderWidth: 1, borderColor: role === r ? theme.ai : theme.border }}
                >
                  <AppText style={{ color: role === r ? theme.onAi : theme.textSecondary, fontWeight: '600' }}>{r}</AppText>
                </Pressable>
              ))}
              {roles.filter((x) => !(ASSIGNABLE_ROLES as readonly string[]).includes(x.key)).map((x) => (
                <Pressable
                  key={x.key}
                  onPress={() => setRole(x.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: role === x.key }}
                  style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, backgroundColor: role === x.key ? theme.ai : theme.surface, borderWidth: 1, borderColor: role === x.key ? theme.ai : theme.border }}
                >
                  <AppText style={{ color: role === x.key ? theme.onAi : theme.textSecondary, fontWeight: '600' }}>{x.name}</AppText>
                </Pressable>
              ))}
            </View>
            <Pressable onPress={invite} accessibilityRole="button" accessibilityLabel={t('workspaces.sendInvite')} style={{ padding: 16, borderRadius: 0, alignItems: 'center', backgroundColor: theme.ai }}>
              <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('workspaces.sendInvite')}</AppText>
            </Pressable>
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('workspaces.inviteFootnote')}</AppText>
          </>
        ) : null}

        {/* FR-7.2 — role picker sheet. */}
        <Modal visible={roleTarget !== null} transparent animationType="slide" onRequestClose={() => setRoleTarget(null)}>
          <Pressable style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }} onPress={() => setRoleTarget(null)}>
            <Pressable style={{ backgroundColor: theme.surface, borderTopLeftRadius: 0, borderTopRightRadius: 0, padding: 20, gap: 10, borderWidth: 1, borderColor: theme.border }} onPress={(e) => e.stopPropagation()}>
              <AppText style={{ ...typeScale.title, color: theme.text }}>{t('workspaces.changeRole')}</AppText>
              {[...ASSIGNABLE_ROLES, ...roles.filter((x) => !(ASSIGNABLE_ROLES as readonly string[]).includes(x.key)).map((x) => x.key)].map((r) => (
                <Pressable
                  key={r}
                  onPress={() => roleTarget && void applyRole(roleTarget, r)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: roleTarget?.role === r }}
                  style={{ padding: 14, borderRadius: 0, borderWidth: 1, borderColor: roleTarget?.role === r ? theme.ai : theme.border, backgroundColor: roleTarget?.role === r ? theme.aiSoft : theme.bg }}
                >
                  <AppText style={{ color: theme.text, fontWeight: '600' }}>{r}</AppText>
                </Pressable>
              ))}
            </Pressable>
          </Pressable>
        </Modal>

        {/* FR-7.6 — ownership transfer sheet (password re-auth). */}
        <Modal visible={transferTarget !== null} transparent animationType="slide" onRequestClose={() => setTransferTarget(null)}>
          <Pressable style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: theme.overlay }} onPress={() => setTransferTarget(null)}>
            <Pressable style={{ backgroundColor: theme.surface, borderTopLeftRadius: 0, borderTopRightRadius: 0, padding: 20, gap: 12, borderWidth: 1, borderColor: theme.border }} onPress={(e) => e.stopPropagation()}>
              <AppText style={{ ...typeScale.title, color: theme.text }}>{t('workspaces.makeOwner')}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('workspaces.transferBody', { name: transferTarget?.displayName ?? '' })}</AppText>
              <TextInput
                value={password}
                onChangeText={setPassword}
                placeholder={t('workspaces.passwordPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                secureTextEntry
                accessibilityLabel={t('workspaces.passwordPlaceholder')}
                style={[{ fontFamily: fontFamily.system }, { borderWidth: 1, borderColor: theme.border, borderRadius: 0, padding: 12, backgroundColor: theme.bg, color: theme.text }]}
              />
              <Pressable onPress={() => void doTransfer()} disabled={!password.trim()} style={{ padding: 14, borderRadius: 0, alignItems: 'center', backgroundColor: password.trim() ? theme.primary : theme.surfaceMuted }}>
                <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('workspaces.transferConfirm')}</AppText>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      </ScrollView>
    </View>
  );
}
