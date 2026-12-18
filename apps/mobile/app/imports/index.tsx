// Imports review (FR-1.3): every share-into-app lands here with its pipeline
// state (queued / processing / ready / failed / not_a_recipe). Failed and
// not-a-recipe rows offer retry (POST /imports/:id/retry) or bookmark-with-
// notes; ready rows open the extracted recipe. Polls while anything is
// in-flight so "processing" rows resolve without a manual refresh.
//
// Presentation: an import has a lifecycle, so each row leads with where it is in
// that lifecycle — an icon plus a word in a pill — and the raw shared text drops
// to a second line. In a monochrome world that pill is the only thing that can
// say "this one failed"; nothing here relies on a tint.
import { useCallback, useState, useEffect } from 'react';
import { View, StyleSheet, RefreshControl } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Tag from '@/components/Tag';
import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import { Screen, StatusPill, Meta, SectionHeader } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import Skeleton from '@/components/Skeleton';
import { listImports, retryImport, bookmarkImport, type ImportJobView, type ImportStatusFilter } from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { Illustrations } from '@/lib/illustrations';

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
  const { data: imports, loading, error, retry } = useEndpoint(load);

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

  const count = (imports ?? []).length;

  return (
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setRefreshing(false); }}
          tintColor={theme.primary}
        />
      }
    topInset={false}
    >
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">Imports</AppText>
          <Meta>Every share lands here — watch it become a recipe</Meta>
        </View>
      </Reveal>

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <Reveal index={1}>
        <View style={styles.filters}>
          {FILTERS.map((f) => (
            <Tag key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
          ))}
        </View>
      </Reveal>

      <Reveal index={2}>
        <SectionHeader title={`${count} import${count === 1 ? '' : 's'}`} />
      </Reveal>

      {loading && !imports ? (
        <View
          style={styles.skeleton}
          accessibilityRole="progressbar"
          accessibilityLabel="Loading imports…"
          accessibilityState={{ busy: true }}
        >
          {[0, 1, 2].map((i) => (
            <Card key={i} padded={false} style={styles.skeletonCard}>
              <View style={styles.skeletonRow}>
                <View style={styles.rowMain}>
                  <Skeleton width="72%" height={16} />
                  <Skeleton width="46%" height={12} />
                </View>
                <Skeleton width={88} height={24} radius={radius.pill} />
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      {count === 0 && !loading ? (
        <EmptyState
          image={Illustrations.socialImport}
          title="Nothing imported yet"
          body="Share any recipe from Instagram, YouTube or the web — it lands here."
          actionLabel="Import a link"
          onAction={() => router.push('/recipe/edit')}
        />
      ) : (
        <View style={styles.list}>
          {(imports ?? []).map((row, i) => (
            <Reveal key={row.id} index={i} distance={8}>
              <Card padded={false}>
                <MotionPressable
                  onPress={() => { if (row.recipeId) router.push(`/recipe/${row.recipeId}`); }}
                  accessibilityRole={row.recipeId ? 'button' : undefined}
                  accessibilityLabel={(row.rawPayload ?? 'Import').slice(0, 40) || `Import ${row.id}`}
                  style={styles.row}
                >
                  <View style={styles.rowMain}>
                    <AppText variant="titleMedium" numberOfLines={2}>
                      {(row.rawPayload ?? 'Shared content').replace(/^https?:\/\//, '').slice(0, 90)}
                    </AppText>
                    <Meta>
                      {row.platform ? `${row.platform} · ` : ''}{new Date(row.createdAt).toLocaleString()}
                    </Meta>
                    {row.failureReason ? <Meta>{String(row.failureReason).slice(0, 120)}</Meta> : null}
                    {row.needsReview ? <StatusPill icon="search" label="Low confidence — review" tone="warn" /> : null}
                  </View>
                  <View style={styles.status}>
                    {row.status === 'ready' ? <StatusPill icon="circle-check" label="Ready" tone="ok" />
                      : row.status === 'queued' ? <StatusPill icon="hourglass" label="Queued" tone="neutral" />
                        : row.status === 'processing' ? <StatusPill icon="loader-2" label="Extracting…" tone="ai" />
                          : row.status === 'failed' ? <StatusPill icon="triangle-alert" label="Failed" tone="bad" />
                            : <StatusPill icon="info" label="Not a recipe" tone="warn" />}
                  </View>
                </MotionPressable>
                {row.status === 'failed' || row.status === 'not_a_recipe' ? (
                  <View style={[styles.actions, { borderTopColor: theme.border }]}>
                    <Button
                      label={busyId === row.id ? 'Retrying…' : 'Retry'}
                      variant="support"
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
            </Reveal>
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  list: { gap: spacing[3] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4], minHeight: 72 },
  rowMain: { flex: 1, gap: spacing[1] },
  status: { alignItems: 'flex-end' },
  actions: {
    flexDirection: 'row', gap: spacing[2],
    paddingHorizontal: spacing[4], paddingBottom: spacing[4],
    borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing[3],
  },
  skeleton: { gap: spacing[3] },
  skeletonCard: { padding: spacing[4] },
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
});
