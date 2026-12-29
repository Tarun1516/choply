// Workspace home (FR-7.5/7.6): members list + role display + danger-zone
// delete (Owner + typed name confirmation, 7-day soft-delete).
import { useCallback, useEffect, useState } from 'react';
import { View, TextInput, Pressable, FlatList, RefreshControl, Alert } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { useSession } from '@/lib/session';
import { deleteWorkspace, updateWorkspace } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

interface Member {
  userId: string;
  role: string;
  displayName: string | null;
  email: string | null;
  joinedAt: string;
}

export default function WorkspaceDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useSession();
  const [members, setMembers] = useState<Member[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-7.6 danger zone: Owner-only delete with typed confirmation.
  const [wsName, setWsName] = useState('');
  const [isOwner, setIsOwner] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);
  // FR-7.1 settings.update: rename is available to Owner + Admin (members.manage).
  const [canManage, setCanManage] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [savingName, setSavingName] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [m, ws] = await Promise.all([
        api.get<{ data: Member[] }>(`/workspaces/${id}/members`),
        api.get<{ id: string; name: string; me?: { role?: string } }>(`/workspaces/${id}`).catch(() => null),
      ]);
      setMembers(m.data);
      if (ws) {
        setWsName(ws.name ?? '');
        setDraftName(ws.name ?? '');
        const role = ws.me?.role ?? m.data.find((x) => x.userId === user?.id)?.role ?? '';
        setIsOwner(role === 'owner');
        setCanManage(role === 'owner' || role === 'admin');
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [id, user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const doDelete = useCallback(async () => {
    if (!id || deleting) return;
    if (confirmName.trim() !== wsName) {
      Alert.alert(t('workspaces.deleteNameMismatch'), t('workspaces.deleteNameMismatchBody', { name: wsName }));
      return;
    }
    Alert.alert(t('workspaces.deleteTitle'), t('workspaces.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('workspaces.deleteAction'),
        style: 'destructive',
        onPress: () => {
          setDeleting(true);
          void deleteWorkspace(id, confirmName.trim())
            .then((r) => {
              Alert.alert(t('workspaces.deleted'), t('workspaces.deletedBody', { date: new Date(r.purgeAt).toLocaleDateString() }), [
                { text: t('common.ok'), onPress: () => router.replace('/workspaces') },
              ]);
            })
            .catch((e: unknown) => Alert.alert(t('workspaces.deleteFailed'), e instanceof Error ? e.message : 'Failed'))
            .finally(() => setDeleting(false));
        },
      },
    ]);
  }, [id, confirmName, wsName, deleting]);

  const doRename = useCallback(async () => {
    if (!id || savingName) return;
    const name = draftName.trim();
    if (!name || name === wsName) return;
    setSavingName(true);
    try {
      const res = await updateWorkspace(id, { name });
      setWsName(res.name);
      setDraftName(res.name);
      Alert.alert(t('workspaces.renamed'), res.name);
    } catch (e) {
      Alert.alert(t('workspaces.renameFailed'), e instanceof Error ? e.message : 'Failed');
    } finally {
      setSavingName(false);
    }
  }, [id, draftName, wsName, savingName]);

  return (
    <View style={{ flex: 1 }}>
      <UneatsTopBar />
      <FlatList
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={members}
        keyExtractor={(m) => m.userId}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            <AppText style={{ ...typeScale.title,}}>{t('workspaces.membersHeader')}</AppText>
            {error ? (
              <Pressable onPress={() => void load()}>
                <AppText style={{ color: theme.error }}>{error} — {t('library.tapToRetry')}</AppText>
              </Pressable>
            ) : null}
            {/* FR-7.1 settings.update — rename (Owner + Admin only). */}
            {/* FR-7.2/7.4: the members, roles and audit-log screens were built
                but nothing in the app ever navigated to them, so they were only
                reachable by a hand-typed deep link. */}
            <View style={{ marginTop: 8, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {[
                { href: `/workspaces/${id}/members`, label: t('workspaces.membersHeader') },
                ...(canManage
                  ? [
                      { href: `/workspaces/${id}/roles`, label: t('workspaces.rolesHeader') },
                      { href: `/workspaces/${id}/audit`, label: t('workspaces.auditHeader') },
                    ]
                  : []),
              ].map((l) => (
                <Pressable
                  key={l.href}
                  onPress={() => router.push(l.href as never)}
                  accessibilityRole="button"
                  style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
                >
                  <AppText style={{ fontWeight: '600' }}>{l.label}</AppText>
                </Pressable>
              ))}
            </View>
            {canManage ? (
              <View style={{ marginTop: 8, padding: 16, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
                <AppText style={{ fontWeight: '600' }}>{t('workspaces.settingsHeader')}</AppText>
                <TextInput
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder={wsName}
                  placeholderTextColor={theme.textSecondary}
                  maxLength={80}
                  style={[{ fontFamily: fontFamily.system }, { borderWidth: 1, borderColor: theme.border, borderRadius: 0, paddingHorizontal: 12, paddingVertical: 12, color: theme.text, backgroundColor: theme.surface }]}
                />
                <Pressable
                  onPress={() => void doRename()}
                  disabled={savingName || !draftName.trim() || draftName.trim() === wsName}
                  style={{ padding: 12, borderRadius: 0, alignItems: 'center', backgroundColor: theme.successText, opacity: savingName || !draftName.trim() || draftName.trim() === wsName ? 0.5 : 1 }}
                >
                  <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('workspaces.saveName')}</AppText>
                </Pressable>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={<AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 32 }}>{t('workspaces.noMembers')}</AppText>}
        renderItem={({ item }) => (
          <View style={{ padding: 16, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
            <AppText style={{ fontWeight: '600' }}>{item.displayName ?? t('workspaces.memberFallback')}</AppText>
            <AppText style={{ color: theme.textSecondary }}>{item.email ?? item.userId}, {item.role}</AppText>
          </View>
        )}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
        ListFooterComponent={
          isOwner ? (
            <View style={{ marginTop: 8, padding: 16, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.error, gap: 8 }}>
              <AppText style={{ fontWeight: '600', color: theme.error }}>{t('workspaces.dangerZone')}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('workspaces.deleteHint', { name: wsName })}</AppText>
              <TextInput
                value={confirmName}
                onChangeText={setConfirmName}
                placeholder={wsName}
                placeholderTextColor={theme.textSecondary}
                autoCapitalize="none"
                style={[{ fontFamily: fontFamily.system }, { borderWidth: 1, borderColor: theme.border, borderRadius: 0, paddingHorizontal: 12, paddingVertical: 12, color: theme.text, backgroundColor: theme.surface }]}
              />
              <Pressable onPress={() => void doDelete()} disabled={deleting} style={{ padding: 12, borderRadius: 0, alignItems: 'center', backgroundColor: theme.destructive, opacity: deleting ? 0.6 : 1 }}>
                {/* Filled red plate → white label, always. In dark mode
                    theme.error is the LIGHT ember step meant for text, so ink
                    labels there would sit ink-on-red; white is the one pair
                    that holds on both themes' filled red. */}
                <AppText style={{ color: theme.onDestructive, fontWeight: '600' }}>{t('workspaces.deleteAction')}</AppText>
              </Pressable>
            </View>
          ) : null
        }
      />
    </View>
  );
}
