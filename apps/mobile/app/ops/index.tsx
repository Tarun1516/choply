// B1/B2 — kitchen ops (new_features.md): cloud-kitchen consistency dashboard +
// dish-cost rollups with CSV/PDF exports. Team/Enterprise only (server-gated);
// the workspace is resolved from the active workspace scope header.
//
// Presentation: a dashboard needs comparability, so cook and dish rows are the
// same shape — an identifier on the left, the score and session count as tabular
// figures on the right — inside one ruled plate per list. The two exports are a
// strong secondary pair, not two leads; the only filled plate on the screen is
// the one that creates something (an organisation).
import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Alert } from 'react-native';
import { router } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import { getWorkspaceIdSnapshot } from '@/lib/client';
import { fetchCompliance, fetchDishCosts, createOrg, listOrgs, fetchOrgComparison } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import Tag from '@/components/Tag';
import { IconButton, Meta, Screen, SectionHeader } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';

export default function OpsScreen() {
  const theme = useTheme();
  const [tab, setTab] = useState<'compliance' | 'costs'>('compliance');
  const [compliance, setCompliance] = useState<Awaited<ReturnType<typeof fetchCompliance>> | null>(null);
  const [costs, setCosts] = useState<Awaited<ReturnType<typeof fetchDishCosts>>['data']>([]);
  const [orgs, setOrgs] = useState<Awaited<ReturnType<typeof listOrgs>>['data']>([]);
  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const workspaceId = getWorkspaceIdSnapshot();

  const load = useCallback(async () => {
    if (!workspaceId) { setLoading(false); return; }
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
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportReport = async (format: 'csv' | 'pdf') => {
    if (!workspaceId) return;
    track(ANALYTICS_EVENTS.opsReportExported, { format });
    Alert.alert(t('nf.opsDishCosts'), format === 'csv'
      ? `${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8790/v1'}/ops/dish-costs.csv?workspaceId=${workspaceId}`
      : `${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8790/v1'}/ops/dish-costs.pdf?workspaceId=${workspaceId}`);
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

  const planGated = error?.includes('402') || error?.toLowerCase().includes('plan');

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <Reveal>
        <View style={styles.header}>
          <View style={styles.headerCopy}>
            <AppText variant="display">{t('nf.opsTitle')}</AppText>
            <Meta>{t('nf.opsSubtitle')}</Meta>
          </View>
          <MotionPressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel={t('common.done')}
            style={styles.done}
          >
            <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.done')}</AppText>
          </MotionPressable>
        </View>
      </Reveal>

      {!workspaceId ? (
        <MotionPressable
          onPress={() => router.push('/workspaces')}
          accessibilityRole="button"
          accessibilityLabel={t('workspaces.title')}
          style={[styles.notice, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Icon name="layout-grid" size={18} color={theme.textSecondary} />
          <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{t('workspaces.title')}</AppText>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </MotionPressable>
      ) : null}

      {planGated ? (
        <MotionPressable
          onPress={() => router.push('/settings/billing')}
          accessibilityRole="button"
          accessibilityLabel={`${t('nf.opsTitle')} (Team)`}
          style={[styles.notice, { backgroundColor: theme.aiSoft, borderColor: theme.border }]}
        >
          <Icon name="sliders-horizontal" size={20} color={theme.ai} />
          <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{t('nf.opsTitle')} (Team)</AppText>
          <Icon name="chevron-right" size={18} color={theme.textSecondary} />
        </MotionPressable>
      ) : error ? (
        <View style={[styles.notice, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="triangle-alert" size={18} color={theme.error} />
          <Meta>{error}</Meta>
        </View>
      ) : null}

      <Reveal index={1}>
        <View style={styles.tabRail}>
          {(['compliance', 'costs'] as const).map((k) => (
            <Tag
              key={k}
              label={k === 'compliance' ? t('nf.opsCompliance') : t('nf.opsDishCosts')}
              selected={tab === k}
              onPress={() => setTab(k)}
            />
          ))}
        </View>
      </Reveal>

      {loading ? (
        <View
          style={styles.skeleton}
          accessibilityRole="progressbar"
          accessibilityLabel={t('common.loadingContent')}
          accessibilityState={{ busy: true }}
        >
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} height={64} radius={radius.card} />
          ))}
        </View>
      ) : null}

      {/* Compliance: two rollups, same row shape so scores compare down the page. */}
      {!loading && tab === 'compliance' ? (
        <>
          <Reveal index={2}>
            <View style={styles.section}>
              <SectionHeader title={t('nf.opsByCook')} />
              {compliance?.byCook.length ? (
                <Card padded={false}>
                  {compliance.byCook.map((c, i) => (
                    <View key={c.cookUserId} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                      <View style={[styles.mark, { backgroundColor: theme.surfaceMuted }]}>
                        <Icon name="users" size={18} color={theme.text} />
                      </View>
                      <AppText style={[typeScale.body, styles.rowName, { color: theme.text }]} tabular>
                        {c.cookUserId.slice(0, 8)}
                      </AppText>
                      <AppText style={[typeScale.caption, styles.tabular, { color: theme.textSecondary }]}>
                        {t('nf.opsScore', { score: c.avgScore != null ? c.avgScore.toFixed(2) : '—' })}, {t('nf.opsSessions', { count: c.sessions })}
                      </AppText>
                    </View>
                  ))}
                </Card>
              ) : (
                <Meta>{t('common.empty')}</Meta>
              )}
            </View>
          </Reveal>

          <Reveal index={3}>
            <View style={styles.section}>
              <SectionHeader title={t('nf.opsByDish')} />
              {compliance?.byDish.length ? (
                <Card padded={false}>
                  {compliance.byDish.map((d, i) => (
                    <View key={d.recipeId} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                      <View style={[styles.mark, { backgroundColor: theme.surfaceMuted }]}>
                        <Icon name="soup" size={18} color={theme.text} />
                      </View>
                      <AppText style={[typeScale.body, styles.rowName, { color: theme.text }]} tabular>
                        {d.recipeId.slice(0, 8)}
                      </AppText>
                      <AppText style={[typeScale.caption, styles.tabular, { color: theme.textSecondary }]}>
                        {t('nf.opsScore', { score: d.avgScore != null ? d.avgScore.toFixed(2) : '—' })}, {t('nf.opsSessions', { count: d.sessions })}
                      </AppText>
                    </View>
                  ))}
                </Card>
              ) : (
                <Meta>{t('common.empty')}</Meta>
              )}
            </View>
          </Reveal>
        </>
      ) : null}

      {/* Dish costs + the two exports. */}
      {!loading && tab === 'costs' ? (
        <Reveal index={2}>
          <View style={styles.section}>
            <SectionHeader title={t('nf.opsDishCosts')} />
            {costs.length === 0 ? (
              <EmptyState icon="receipt-text" title={t('common.empty')} />
            ) : (
              <Card padded={false}>
                {costs.map((r, i) => (
                  <View key={`${r.recipeId}:${r.periodStart}`} style={[styles.costRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                    <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>
                      {r.recipeId.slice(0, 8)}, {r.periodStart}
                    </AppText>
                    <Meta>
                      ₹{(r.costMinor / 100).toLocaleString('en-IN')}{r.costPerServingMinor != null ? `, ₹${(r.costPerServingMinor / 100).toFixed(2)}/serving` : ''}, {r.sessionCount} sessions{r.unpricedCount > 0 ? `, ${r.unpricedCount} unpriced` : ''}
                    </Meta>
                  </View>
                ))}
              </Card>
            )}
            <View style={styles.exportRow}>
              <Button
                label={t('nf.opsExportCsv')}
                variant="support"
                icon={<Icon name="download" size={18} color={theme.text} />}
                onPress={() => void exportReport('csv')}
                style={styles.flex}
              />
              <Button
                label={t('nf.opsExportPdf')}
                variant="outline"
                icon={<Icon name="download" size={18} color={theme.text} />}
                onPress={() => void exportReport('pdf')}
                style={styles.flex}
              />
            </View>
          </View>
        </Reveal>
      ) : null}

      {/* Organisations — the lead action on this screen creates one. */}
      <Reveal index={4}>
        <View style={styles.section}>
          <SectionHeader title={t('nf.opsOrgs')} />
          {orgs.length === 0 ? (
            <Meta>{t('common.empty')}</Meta>
          ) : (
            <Card padded={false}>
              {orgs.map((o, i) => (
                <MotionPressable
                  key={o.id}
                  onPress={() => void compareOrg(o.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${o.name}, ${o.outletCount} outlets`}
                  style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                >
                  <View style={[styles.mark, { backgroundColor: theme.surfaceMuted }]}>
                    <Icon name="layout-grid" size={18} color={theme.text} />
                  </View>
                  <View style={styles.orgCopy}>
                    <AppText style={[typeScale.body, { color: theme.text }]}>{o.name}</AppText>
                    <Meta>{o.outletCount} outlets</Meta>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                </MotionPressable>
              ))}
            </Card>
          )}
          <View style={styles.createRow}>
            <View style={styles.flex}>
              <Input
                value={orgName}
                onChangeText={setOrgName}
                placeholder={t('nf.opsCreateOrg')}
                accessibilityLabel={t('nf.opsCreateOrg')}
              />
            </View>
            <IconButton name="plus" label={t('nf.opsCreateOrg')} onPress={() => void addOrg()} tone="action" />
          </View>
        </View>
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  headerCopy: { flex: 1, gap: spacing[1] },
  done: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  notice: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[4], borderRadius: radius.card, borderWidth: 1, minHeight: 56,
  },
  tabRail: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  section: { gap: spacing[3] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 60, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  rowName: { flex: 1, fontWeight: '600' },
  mark: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  orgCopy: { flex: 1, gap: 2 },
  costRow: { padding: spacing[4], gap: spacing[1] },
  exportRow: { flexDirection: 'row', gap: spacing[2] },
  createRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  skeleton: { gap: spacing[3] },
});
