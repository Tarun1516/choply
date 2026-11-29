// Imports review (FR-1.3): every share-into-app lands here with its pipeline
// state (queued / processing / ready / failed / not_a_recipe). Failed and
// not-a-recipe rows offer retry (POST /imports/:id/retry) or bookmark-with-
// notes; ready rows open the extracted recipe. Polls while anything is
// in-flight so "processing" rows resolve without a manual refresh.
import React, { useCallback, useState, useEffect } from 'react';
import { View, StyleSheet, RefreshControl, ScrollView, Pressable } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import { Screen, StatusPill, Meta, SectionHeader } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { listImports, retryImport, bookmarkImport, type ImportJobView, type ImportStatusFilter } from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';

const FILTERS: Array<{ key: ImportStatusFilter | 'all'; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'queued', label: 'Queued' },
  { key: 'processing', label: 'Processing' },
  { key: 'ready', label: 'Ready' },
  { key: 'failed', label: 'Failed' },
  { key: 'not_a_recipe', label: 'Not a recipe' },
];

export default function ImportsScreen() {
  const theme = useTheme();
  const [filter, setFilter] = useState<ImportStatusFilter | 'all'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await listImports(filter === 'all' ? undefined : filter);
    return (res.data || []) as ImportJobView[];
  }, [filter]);
  const { data: imports, loading, error, retry, setData } = useEndpoint(load);

  // In-flight rows resolve on their own (worker pipelines run ≤60s p95): poll
  // every 5s while any queued/processing row is on screen, and refresh on focus.
  const inFlight = (imports ?? []).some((r) => r.status === 'queued' || r.status === 'processing');
  useEffect(() => {
    if (!inFlight) return;
    const poll = setInterval(() => { void retry(); }, 5000);
    return () => clearInterval(poll);
  }, [inFlight, retry]);
  useFocusEffect(useCallback(() => { void retry(); }, [retry]));

  const onRetry = async (row: ImportJobView) => {
    setBusyId(row.id);
    setActionError(null);
    try {
      track(ANALYTICS_EVENTS.shareReceived, { platform: 'retry' });
      await retryImport(row.id);
      void retry();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const onBookmark = async (row: ImportJobView) => {
    setBusyId(row.id);
    setActionError(null);
    try {
      await bookmarkImport(row.id, (row.rawPayload ?? 'Saved link').slice(0, 80));
      void retry();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setRefreshing(false); }}
          tintColor={theme.primary}
        />
      }
    >
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">Imports</AppText>
        <Meta>Every share lands here — watch it become a recipe</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading && !imports ? <LoadingLine label="Loading imports…" /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <Tag key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
        ))}
      </View>

      <SectionHeader title={`${(imports ?? []).length} import${(imports ?? []).length === 1 ? '' : 's'}`} />

      {(imports ?? []).length === 0 && !loading ? (
        <View style={styles.empty}>
          <AppText variant="titleMedium">Nothing imported yet</AppText>
          <Meta>Share any recipe from Instagram, YouTube or the web — it lands here.</Meta>
          <Button label="Import a link" variant="action" onPress={() => router.push('/recipe/edit')} />
        </View>
      ) : (
        <View style={styles.list}>
          {(imports ?? []).map((row, i) => (
            <Card key={row.id} padded={false} style={i > 0 ? styles.gap : undefined}>
              <Pressable
                onPress={() => { if (row.recipeId) router.push(`/recipe/${row.recipeId}`); }}
                accessibilityRole={row.recipeId ? 'button' : undefined}
                accessibilityLabel={(row.rawPayload ?? 'Import').slice(0, 40) || `Import ${row.id}`}
                style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.rowMain}>
                  <AppText variant="titleMedium" numberOfLines={2}>
                    {(row.rawPayload ?? 'Shared content').replace(/^https?:\/\//, '').slice(0, 90)}
                  </AppText>
                  <Meta>{row.platform ? `${row.platform} · ` : ''}{new Date(row.createdAt).toLocaleString()}</Meta>
                  {row.failureReason ? <Meta>{String(row.failureReason).slice(0, 120)}</Meta> : null}
                  {row.needsReview ? <StatusPill icon="search" label="Low confidence — review" tone="warn" /> : null}
                </View>
                {row.status === 'ready' ? <StatusPill icon="circle-check" label="Ready" tone="ok" />
                  : row.status === 'queued' ? <StatusPill icon="hourglass" label="Queued" tone="neutral" />
                    : row.status === 'processing' ? <StatusPill icon="loader-2" label="Extracting…" tone="ai" />
                      : row.status === 'failed' ? <StatusPill icon="triangle-alert" label="Failed" tone="bad" />
                        : <StatusPill icon="info" label="Not a recipe" tone="warn" />}
              </Pressable>
              {row.status === 'failed' || row.status === 'not_a_recipe' ? (
                <View style={styles.actions}>
                  <Button
                    label={busyId === row.id ? 'Retrying…' : 'Retry'}
                    variant="quiet"
                    small
                    loading={busyId === row.id}
                    onPress={() => { void onRetry(row); }}
                  />
                  <Button
                    label="Save as bookmark"
                    variant="quiet"
                    small
                    disabled={busyId === row.id}
                    onPress={() => { void onBookmark(row); }}
                  />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  list: { gap: 10 },
  gap: { marginTop: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
  rowMain: { flex: 1, gap: 4 },
  actions: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
  empty: { paddingVertical: 32, alignItems: 'center', gap: 12 },
});
