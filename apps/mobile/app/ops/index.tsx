// B1/B2 — kitchen ops (new_features.md): cloud-kitchen consistency dashboard +
// dish-cost rollups with CSV/PDF exports. Team/Enterprise only (server-gated);
// the workspace is resolved from the active workspace scope header.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ScrollView, TextInput, Alert } from 'react-native';
import { router } from 'expo-router';
import { getWorkspaceIdSnapshot } from '@/lib/client';
import { fetchCompliance, fetchDishCosts, createOrg, listOrgs, fetchOrgComparison } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';

export default function OpsScreen() {
  const theme = useTheme();
  const [tab, setTab] = useState<'compliance' | 'costs'>('compliance');
  const [compliance, setCompliance] = useState<Awaited<ReturnType<typeof fetchCompliance>> | null>(null);
  const [costs, setCosts] = useState<Awaited<ReturnType<typeof fetchDishCosts>>['data']>([]);
  const [orgs, setOrgs] = useState<Awaited<ReturnType<typeof listOrgs>>['data']>([]);
  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const workspaceId = getWorkspaceIdSnapshot();

  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const [c, dc, orgRes] = await Promise.all([
        fetchCompliance(workspaceId).catch(() => null),
        fetchDishCosts(workspaceId).catch(() => ({ data: [] })),
        listOrgs(),
      ]);
      setCompliance(c);
      setCosts(dc.data);
      setOrgs(orgRes.data);
      if (c) track(ANALYTICS_EVENTS.complianceViewed, { scope: 'workspace' });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportReport = async (format: 'csv' | 'pdf') => {
    if (!workspaceId) return;
    track(ANALYTICS_EVENTS.opsReportExported, { format });
    Alert.alert(t('nf.opsDishCosts'), format === 'csv'
      ? `${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1'}/ops/dish-costs.csv?workspaceId=${workspaceId}`
      : `${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8787/v1'}/ops/dish-costs.pdf?workspaceId=${workspaceId}`);
  };

  const addOrg = async () => {
    if (!orgName.trim()) return;
    try {
      await createOrg(orgName.trim());
      setOrgName('');
      await load();
    } catch {
      Alert.alert(t('common.error'), 'Could not create organization');
    }
  };

  const compareOrg = async (orgId: string) => {
    try {
      const res = await fetchOrgComparison(orgId);
      Alert.alert(t('nf.opsComparison'), res.outlets.map((o) => `${o.workspaceName ?? o.workspaceId.slice(0, 8)}: ${o.avgScore != null ? o.avgScore.toFixed(2) : '—'} (${o.sessions})`).join('\n') || '—');
    } catch {
      Alert.alert(t('common.error'), 'Comparison failed');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <AppText style={{ ...typeScale.displayL, color: theme.text }}>{t('nf.opsTitle')}</AppText>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('nf.opsSubtitle')}</AppText>
        </View>
        <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ padding: 8, minHeight: 44, minWidth: 44 }}>
          <AppText style={{ color: theme.ai }}>{t('common.done')}</AppText>
        </Pressable>
      </View>

      {!workspaceId ? (
        <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>{t('workspaces.title')} →</AppText>
      ) : null}

      {error?.includes('402') || error?.toLowerCase().includes('plan') ? (
        <Pressable onPress={() => router.push('/settings/billing')} accessibilityRole="button" style={{ padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ color: theme.text }}>{t('nf.opsTitle')} · Team</AppText>
        </Pressable>
      ) : error ? (
        <AppText style={{ color: theme.error }}>{error}</AppText>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['compliance', 'costs'] as const).map((k) => (
          <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="button" style={{ flex: 1, paddingVertical: 12, borderRadius: 12, backgroundColor: tab === k ? theme.primary : theme.surface, borderWidth: 1, borderColor: theme.border, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
            <AppText style={{ color: tab === k ? theme.onPrimary : theme.textSecondary }}>
              {k === 'compliance' ? t('nf.opsCompliance') : t('nf.opsDishCosts')}
            </AppText>
          </Pressable>
        ))}
      </View>

      {tab === 'compliance' && compliance ? (
        <View style={{ gap: 12 }}>
          <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('nf.opsByCook')}</AppText>
          {compliance.byCook.map((c) => (
            <View key={c.cookUserId} style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
              <AppText style={{ ...typeScale.body, color: theme.text }}>{c.cookUserId.slice(0, 8)}</AppText>
              <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>
                {t('nf.opsScore', { score: c.avgScore != null ? c.avgScore.toFixed(2) : '—' })} · {t('nf.opsSessions', { count: c.sessions })}
              </AppText>
            </View>
          ))}
          <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('nf.opsByDish')}</AppText>
          {compliance.byDish.map((d) => (
            <View key={d.recipeId} style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
              <AppText style={{ ...typeScale.body, color: theme.text }}>{d.recipeId.slice(0, 8)}</AppText>
              <AppText style={{ ...typeScale.body, color: theme.textSecondary }}>
                {t('nf.opsScore', { score: d.avgScore != null ? d.avgScore.toFixed(2) : '—' })} · {t('nf.opsSessions', { count: d.sessions })}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {tab === 'costs' ? (
        <View style={{ gap: 12 }}>
          {costs.map((r) => (
            <View key={`${r.recipeId}:${r.periodStart}`} style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 4 }}>
              <AppText style={{ ...typeScale.bodyStrong, color: theme.text }}>{r.recipeId.slice(0, 8)} · {r.periodStart}</AppText>
              <AppText style={{ ...typeScale.caption, color: theme.textSecondary }}>
                ₹{(r.costMinor / 100).toLocaleString('en-IN')}{r.costPerServingMinor != null ? ` · ₹${(r.costPerServingMinor / 100).toFixed(2)}/serving` : ''} · {r.sessionCount} sessions{r.unpricedCount > 0 ? ` · ${r.unpricedCount} unpriced` : ''}
              </AppText>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable onPress={() => void exportReport('csv')} accessibilityRole="button" style={{ flex: 1, padding: 12, borderRadius: 12, backgroundColor: theme.ai, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
              <AppText style={{ color: theme.onPrimary }}>{t('nf.opsExportCsv')}</AppText>
            </Pressable>
            <Pressable onPress={() => void exportReport('pdf')} accessibilityRole="button" style={{ flex: 1, padding: 12, borderRadius: 12, backgroundColor: theme.ai, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
              <AppText style={{ color: theme.onPrimary }}>{t('nf.opsExportPdf')}</AppText>
            </Pressable>
          </View>
        </View>
      ) : null}

      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{t('nf.opsOrgs')}</AppText>
      {orgs.map((o) => (
        <Pressable key={o.id} onPress={() => void compareOrg(o.id)} accessibilityRole="button" style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, minHeight: 44, alignItems: 'center' }}>
          <AppText style={{ color: theme.text }}>{o.name}</AppText>
          <AppText style={{ color: theme.textSecondary }}>{o.outletCount} outlets</AppText>
        </Pressable>
      ))}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput value={orgName} onChangeText={setOrgName} placeholder={t('nf.opsCreateOrg')} placeholderTextColor={theme.textSecondary} style={{ flex: 1, padding: 12, borderRadius: 12, backgroundColor: theme.surfaceMuted, color: theme.text }} />
        <Pressable onPress={() => void addOrg()} accessibilityRole="button" style={{ paddingHorizontal: 16, borderRadius: 12, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center', minHeight: 44 }}>
          <AppText style={{ color: theme.onPrimary }}>+</AppText>
        </Pressable>
      </View>
    </ScrollView>
  );
}
