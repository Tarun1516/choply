// Workspaces (FR-7.1/7.4): list + create. Scope switch sets X-Workspace-Id.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, Alert, TextInput } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { router } from 'expo-router';
import { listWorkspaces, createWorkspace, searchWorkspaces, requestJoinWorkspace, fetchEntitlements, type WorkspaceBrief } from '@/lib/endpoints';
import { setWorkspaceId, getWorkspaceIdSnapshot } from '@/lib/client';
import { t } from '@/lib/i18n';
import EmptyState from '@/components/EmptyState';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';
import { Illustrations } from '@/lib/illustrations';

/** FR-7.1 — the four workspace types the API accepts. */
type WorkspaceType = 'home' | 'cloud_kitchen' | 'hotel' | 'restaurant';
const WORKSPACE_TYPES: { value: WorkspaceType; labelKey: 'workspaces.typeHome' | 'workspaces.typeCloudKitchen' | 'workspaces.typeHotel' | 'workspaces.typeRestaurant' }[] = [
  { value: 'home', labelKey: 'workspaces.typeHome' },
  { value: 'cloud_kitchen', labelKey: 'workspaces.typeCloudKitchen' },
  { value: 'hotel', labelKey: 'workspaces.typeHotel' },
  { value: 'restaurant', labelKey: 'workspaces.typeRestaurant' },
];

export default function WorkspacesScreen() {
  const theme = useTheme();
  // Team+ can reach the org-wide admin console; the server gates the data.
  const [isAdminPlan, setIsAdminPlan] = useState(false);
  useEffect(() => {
    void (async () => {
      try {
        const me = await fetchEntitlements();
        setIsAdminPlan(me.plan === 'team' || me.plan === 'enterprise');
      } catch {
        /* signed out or offline: hide the link rather than offer a dead end */
      }
    })();
  }, []);
  const [workspaces, setWorkspaces] = useState<WorkspaceBrief[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  // FR-7.1 — workspace type picker. The create call hardcoded `home`, so a
  // cloud kitchen, hotel or restaurant could never be created from the app
  // even though the API accepts all four and the whole B2B story depends on it.
  const [type, setType] = useState<WorkspaceType>('home');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-7.4 join-request discovery: name search → request to join.
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Array<{ id: string; name: string; type: string; memberCount: number }>>([]);
  const [searching, setSearching] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listWorkspaces();
      setWorkspaces(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = useCallback(async () => {
    if (!name.trim()) {
      Alert.alert(t('workspaces.nameRequired'));
      return;
    }
    setCreating(true);
    try {
      const ws = await createWorkspace({ name: name.trim(), type });
      setWorkspaces((prev) => [...prev, { id: ws.id, name: ws.name, type: ws.type, plan: ws.plan, seats: ws.seats, role: ws.role }]);
      setName('');
      Alert.alert(t('workspaces.created'), t('workspaces.createdBody', { role: ws.role, name: ws.name }));
    } catch (e) {
      Alert.alert(t('workspaces.createFailed'), e instanceof Error ? e.message : t('workspaces.createFailedBody'));
    } finally {
      setCreating(false);
    }
  }, [name, type]);

  const switchScope = useCallback((ws: WorkspaceBrief) => {
    setWorkspaceId(ws.id);
    Alert.alert(t('workspaces.scopeSwitched'), t('workspaces.scopeSwitchedBody', { name: ws.name }));
  }, []);

  const doSearch = useCallback(async () => {
    if (!search.trim()) { setResults([]); return; }
    setSearching(true);
    try {
      const res = await searchWorkspaces(search.trim());
      setResults(res.data);
    } catch (e) {
      Alert.alert(t('workspaces.searchFailed'), e instanceof Error ? e.message : t('workspaces.searchFailedBody'));
    } finally {
      setSearching(false);
    }
  }, [search]);

  const doRequestJoin = useCallback(async (wsId: string, wsName: string) => {
    try {
      await requestJoinWorkspace(wsId);
      Alert.alert(t('workspaces.joinRequested'), t('workspaces.joinRequestedBody', { name: wsName }));
    } catch (e) {
      Alert.alert(t('workspaces.joinFailed'), e instanceof Error ? e.message : t('workspaces.joinFailedBody'));
    }
  }, []);

  return (
    <View style={{ flex: 1 }}>
      <UneatsTopBar />
      <FlatList
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        data={workspaces}
        keyExtractor={(w) => w.id}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <AppText style={{ ...typeScale.title,}}>{t('workspaces.title')}</AppText>
            <AppText style={{ color: theme.textSecondary }}>
              {t('workspaces.activeScope', { scope: getWorkspaceIdSnapshot() ?? t('workspaces.personal') })}
            </AppText>
            {/* C10 admin console. The screen was fully built but nothing ever
                navigated to it. Gated on the plan because /admin/workspaces is
                Team+ server-side, so showing the link on Free would be a dead
                end. */}
            {isAdminPlan ? (
              <Pressable
                onPress={() => router.push('/workspaces/admin')}
                accessibilityRole="button"
                accessibilityLabel={t('workspaces.adminConsole')}
                style={{ alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
              >
                <AppText style={{ fontWeight: '600' }}>{t('workspaces.adminConsole')}</AppText>
              </Pressable>
            ) : null}
            {/* FR-7.1 type picker: home | cloud kitchen | hotel | restaurant. */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {WORKSPACE_TYPES.map((opt) => {
                const selected = type === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setType(opt.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={t(opt.labelKey)}
                    style={{
                      paddingHorizontal: 12, paddingVertical: 8, borderRadius: 0,
                      borderWidth: 1,
                      borderColor: selected ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.primarySoft : theme.surface,
                    }}
                  >
                    <AppText style={{ color: selected ? theme.primary : theme.textSecondary, ...typeScale.body }}>
                      {t(opt.labelKey)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput value={name} onChangeText={setName} placeholder={t('workspaces.newNamePlaceholder')} placeholderTextColor={theme.textSecondary} style={[{ fontFamily: fontFamily.system }, { flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 0, padding: 12, color: theme.text, backgroundColor: theme.surface }]} />
              <Pressable onPress={create} disabled={creating} style={{ backgroundColor: theme.primary, borderRadius: 0, paddingHorizontal: 16, justifyContent: 'center' }}>
                <AppText style={{ color: theme.onFilled, ...typeScale.body }}>{creating ? t('workspaces.creating') : t('workspaces.createAction')}</AppText>
              </Pressable>
            </View>
            {error ? (
              <Pressable onPress={() => void load()}>
                <AppText style={{ color: theme.error }}>{error} — {t('library.tapToRetry')}</AppText>
              </Pressable>
            ) : null}
            {/* FR-7.4: find a workspace by name and request to join */}
            <AppText style={{ fontWeight: '600', marginTop: 4 }}>{t('workspaces.findTitle')}</AppText>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput value={search} onChangeText={setSearch} placeholder={t('workspaces.searchPlaceholder')} placeholderTextColor={theme.textSecondary} onSubmitEditing={() => void doSearch()} style={[{ fontFamily: fontFamily.system }, { flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 0, padding: 12, color: theme.text, backgroundColor: theme.surface }]} />
              <Pressable onPress={() => void doSearch()} disabled={searching} style={{ backgroundColor: theme.primary, borderRadius: 0, paddingHorizontal: 16, justifyContent: 'center', opacity: searching ? 0.6 : 1 }}>
                <AppText style={{ color: theme.onFilled, fontWeight: '600' }}>{t('workspaces.searchAction')}</AppText>
              </Pressable>
            </View>
            {results.map((r) => (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
                <View style={{ flex: 1 }}>
                  <AppText style={{ fontWeight: '600' }}>{r.name}</AppText>
                  <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{r.type}, {r.memberCount} {t('workspaces.members')}</AppText>
                </View>
                <Pressable onPress={() => void doRequestJoin(r.id, r.name)} style={{ backgroundColor: theme.primary, borderRadius: 0, paddingHorizontal: 12, paddingVertical: 8 }}>
                  <AppText style={{ color: theme.onFilled, ...typeScale.body }}>{t('workspaces.requestJoin')}</AppText>
                </Pressable>
              </View>
            ))}
          </View>
        }
        ListEmptyComponent={<EmptyState image={Illustrations.workspaces} title={t('workspaces.noWorkspaces')} />}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push(`/workspaces/${item.id}`)}
            onLongPress={() => switchScope(item)}
            style={{ padding: 16, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText style={{ fontWeight: '600' }}>{item.name}</AppText>
              <AppText style={{ color: theme.textSecondary }}>{item.plan}</AppText>
            </View>
            <AppText style={{ color: theme.textSecondary }}>{t('workspaces.roleScopeHint', { role: item.role, seats: item.seats })}</AppText>
          </Pressable>
        )}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
      />
    </View>
  );
}
