// Recipe library (FR-1.7): search, tag/diet/collection filters, four-way sort,
// folders listed in the page (FolderSection), and move / copy to folder (FolderSheet),
// for one recipe from its row or for a multi-selection, plus bulk delete.
//
// Everything here is server-backed: `listRecipes` passes tag/diet/collectionId/
// sort straight to GET /recipes, and bulk ops hit POST /recipes/bulk. The screen
// only holds selection state — the truth for what a bulk op did comes back from
// the API, then the list is re-fetched.
//
// Presentation notes: rows carry their cover photo, so finding a recipe is a
// visual act rather than a reading act. The selected sort is an ink plate rather
// than a tinted hairline, which is the same "selected" grammar as the dock.
import React, { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, RefreshControl, Pressable, Alert, ScrollView, Image } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import EmptyState from '@/components/EmptyState';
import FolderSheet, { type FolderMode } from '@/components/FolderSheet';
import FolderSection from '@/components/FolderSection';
import { Screen, IconButton, Meta } from '@/components/ui';
import {
  listRecipes, listCollections, bulkRecipes,
  type RecipeSummary, type CollectionSummary,
} from '@/lib/endpoints';
import { useEndpoint, useOfflineEndpoint } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { Illustrations } from '@/lib/illustrations';

type SortKey = 'recent' | 'az' | 'cooked' | 'last_cooked';
const SORTS: SortKey[] = ['recent', 'az', 'cooked', 'last_cooked'];
const DIETS = [
  { key: undefined as string | undefined, labelKey: 'library.dietAny' },
  { key: 'vegetarian', labelKey: 'library.dietVegetarian' },
  { key: 'vegan', labelKey: 'library.dietVegan' },
  { key: 'high-protein', labelKey: 'library.dietHighProtein' },
  { key: 'gluten-free', labelKey: 'library.dietGlutenFree' },
] as const;

export default function LibraryScreen() {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [diet, setDiet] = useState<string | undefined>(undefined);
  const [collectionId, setCollectionId] = useState<string | undefined>(undefined);
  const [sort, setSort] = useState<SortKey>('recent');
  const [refreshing, setRefreshing] = useState(false);
  // Bulk-select mode: long-press a row (or tap "Select") to enter it.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The recipes being filed into a folder, and whether it opened as copy or move.
  const [filing, setFiling] = useState<{ ids: string[]; mode: FolderMode } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listRecipes(undefined, query || undefined, { diet, collectionId, sort });
    return (res.data || []) as RecipeSummary[];
  }, [query, diet, collectionId, sort]);
  // FR-1.8: offline-first — serve the last snapshot when the network is down.
  const { data: recipes, loading, error, retry, stale, cachedAt } = useOfflineEndpoint(
    `library:${diet ?? 'any'}:${collectionId ?? 'all'}:${sort}:${query}`,
    load,
    [diet, collectionId, sort, query],
  );
  // A saved recipe must appear the moment the cook comes back here. The list
  // loads once on mount, and the tab is kept alive behind the pushed screens,
  // so without a refetch on focus a save → back left the library showing its
  // pre-save snapshot.
  useFocusEffect(useCallback(() => { retry(); }, [retry]));

  const loadCollections = useCallback(async () => {
    try { const r = await listCollections(); return r.data; } catch { return [] as CollectionSummary[]; }
  }, []);
  const { data: collections, retry: reloadCollections } = useEndpoint(loadCollections);
  // Counts change when recipes are saved or removed elsewhere.
  useFocusEffect(useCallback(() => { reloadCollections(); }, [reloadCollections]));

  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  const exitSelect = useCallback(() => { setSelecting(false); setSelected(new Set()); }, []);

  const bulkDelete = useCallback(() => {
    if (selected.size === 0) return;
    Alert.alert(t('library.bulkDeleteTitle'), t('library.bulkDeleteBody', { count: selected.size }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await bulkRecipes([...selected], 'delete');
            exitSelect();
            retry();
          } catch (e) { Alert.alert(t('library.bulkFailed'), e instanceof Error ? e.message : 'Unknown'); }
          finally { setBusy(false); }
        },
      },
    ]);
  }, [selected, retry, exitSelect]);

  const filed = useCallback((message: string) => {
    setNotice(message);
    exitSelect();
    reloadCollections();
    retry();
  }, [exitSelect, reloadCollections, retry]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const count = (recipes ?? []).length;
  const activeFolder = (collections ?? []).find((c) => c.id === collectionId);

  return (
    <Screen topInset={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }} tintColor={theme.primary} />}
          >
      <UneatsTopBar />

      {stale ? (
        <View style={[styles.offlineBanner, { borderColor: theme.warning, backgroundColor: theme.warningSoft }]}>
          <Icon name="info" size={14} color={theme.warningText} />
          <AppText variant="caption" style={{ color: theme.warningText, flex: 1 }}>
            {t('library.offlineBanner', { when: cachedAt ? new Date(cachedAt).toLocaleString() : '' })}
          </AppText>
          <Pressable onPress={retry} hitSlop={8}><AppText variant="captionStrong" style={{ color: theme.warningText }}>{t('common.retry')}</AppText></Pressable>
        </View>
      ) : null}
      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label={t('common.loading')} /> : null}

      <Reveal>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="display">{t('library.title')}</AppText>
            <Meta tabular>
              {count === 0
                ? t('library.emptyBody')
                : `${count} ${count === 1 ? 'recipe' : 'recipes'}${activeFolder ? `, ${activeFolder.name}` : ''}`}
            </Meta>
          </View>
          <View style={styles.titleActions}>
            <IconButton name="download" label={t('library.importsReview')} onPress={() => router.push('/imports')} />
            <IconButton
              name={selecting ? 'x' : 'layout-grid'}
              label={selecting ? t('common.cancel') : t('library.select')}
              tone={selecting ? 'ink' : 'quiet'}
              onPress={() => { haptics.selection(); if (selecting) exitSelect(); else setSelecting(true); }}
            />
          </View>
        </View>
      </Reveal>

      <Input
        placeholder={t('library.searchPlaceholder')}
        value={query}
        onChangeText={setQuery}
        icon={<Icon name="search" size={18} color={theme.textSecondary} />}
        accessibilityLabel={t('library.searchPlaceholder')}
      />

      {/* FR-1.7 — diet chips. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {DIETS.map((d) => (
          <Tag key={d.labelKey} label={t(d.labelKey)} selected={diet === d.key} onPress={() => setDiet(d.key)} />
        ))}
      </ScrollView>

      {/* FR-1.7 — sort + folders row. The selected sort is an ink plate: same
          "selected" grammar as the dock, so nothing has to relearn it. */}
      <View style={styles.controlRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {SORTS.map((s) => {
            const on = sort === s;
            return (
              <MotionPressable
                key={s}
                onPress={() => { if (!on) { haptics.selection(); setSort(s); } }}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t(`library.sort_${s}` as Parameters<typeof t>[0])}
                style={[
                  styles.sortChip,
                  { backgroundColor: on ? theme.ink : theme.surface, borderColor: on ? theme.ink : theme.border },
                ]}
              >
                <AppText
                  style={[typeScale.caption, { color: on ? theme.onInverseSurface : theme.textSecondary, fontWeight: on ? '600' : '400' }]}
                >
                  {t(`library.sort_${s}` as Parameters<typeof t>[0])}
                </AppText>
              </MotionPressable>
            );
          })}
        </ScrollView>
      </View>

      <FolderSection
        folders={collections ?? []}
        activeId={collectionId}
        onSelect={setCollectionId}
        onChanged={reloadCollections}
      />

      {selecting ? (
        <View style={[styles.bulkBar, { backgroundColor: theme.inkSoft, borderColor: theme.border }]}>
          <AppText variant="captionStrong" style={{ color: theme.text }}>
            {/* `n` is the English template's placeholder; every other locale
                uses `count`. Pass both so the count interpolates in all 36
                languages instead of leaking `{{n}}` / `{{count}}` raw. */}
            {t('library.selectedCount', { n: selected.size, count: selected.size })}
          </AppText>
          <View style={styles.bulkActions}>
            <MotionPressable
              onPress={bulkDelete}
              disabled={busy || selected.size === 0}
              accessibilityRole="button"
              accessibilityLabel={t('common.delete')}
              style={[styles.bulkChip, { borderColor: theme.error, opacity: selected.size ? 1 : 0.5 }]}
            >
              <Icon name="circle-minus" size={14} color={theme.error} />
              <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('common.delete')}</AppText>
            </MotionPressable>
            {(['move', 'copy'] as const).map((mode) => (
              <MotionPressable
                key={mode}
                onPress={() => setFiling({ ids: [...selected], mode })}
                disabled={busy || selected.size === 0}
                accessibilityRole="button"
                accessibilityLabel={t(mode === 'move' ? 'library.moveTo' : 'library.copyTo')}
                style={[styles.bulkChip, { borderColor: theme.border, backgroundColor: theme.surface, opacity: selected.size ? 1 : 0.5 }]}
              >
                <Icon name={mode === 'move' ? 'folder' : 'folder-plus'} size={14} color={theme.text} />
                <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{t(mode === 'move' ? 'library.move' : 'library.copy')}</AppText>
              </MotionPressable>
            ))}
          </View>
        </View>
      ) : null}

      {notice ? (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <Icon name="circle-check" size={18} color={theme.success} />
          <AppText variant="caption" style={{ flex: 1 }}>{notice}</AppText>
        </View>
      ) : null}

      {(recipes ?? []).length === 0 && !loading && !error ? (
        <EmptyState
          image={query || diet || collectionId ? undefined : Illustrations.libraryEmpty}
          title={query || diet || collectionId ? t('library.noMatch') : t('library.emptyTitle')}
          body={query || diet || collectionId ? t('library.noMatchBody') : t('library.emptyBody')}
          actionLabel={t('library.addRecipe')}
          onAction={() => router.push(collectionId ? { pathname: '/recipe/edit', params: { folder: collectionId } } : '/recipe/edit')}
        />
      ) : (
        <View style={styles.list}>
          {(recipes ?? []).map((r, i) => {
            const isSel = selected.has(r.id);
            return (
              <Reveal key={r.id} index={i} distance={8}>
                <View style={[styles.row, { backgroundColor: theme.surface, borderColor: isSel ? theme.primary : theme.border }]}>
                <MotionPressable
                  onPress={() => { if (selecting) { haptics.selection(); toggleSelected(r.id); } else { haptics.selection(); router.push(`/recipe/${r.id}`); } }}
                  onLongPress={() => { haptics.impact(); setSelecting(true); toggleSelected(r.id); }}
                  delayLongPress={350}
                  accessibilityRole="button"
                  accessibilityLabel={r.title}
                  accessibilityState={selecting ? { selected: isSel } : undefined}
                  style={styles.rowMain}
                >
                  {r.coverUrl ? (
                    <Image source={{ uri: r.coverUrl }} style={styles.thumb} accessibilityIgnoresInvertColors />
                  ) : (
                    <View style={[styles.thumb, styles.thumbFallback, { backgroundColor: theme.inkSoft }]}>
                      <Icon name="chef-hat" size={20} color={theme.primary} />
                    </View>
                  )}
                  <View style={styles.rowBody}>
                    <AppText variant="titleMedium" numberOfLines={2}>{r.title}</AppText>
                    <Meta tabular>
                      {[r.cuisine, r.totalMinutes ? `${r.totalMinutes} min` : null, r.servings ? `${r.servings} ${t('calendar.servings')}` : null]
                        .filter(Boolean).join(', ') || t('calendar.recipe')}
                    </Meta>
                    {r.tags.length > 0 ? (
                      <View style={styles.tagRow}>
                        {r.tags.slice(0, 3).map((tag) => (
                          <View key={tag} style={[styles.tagPill, { backgroundColor: theme.surfaceMuted }]}>
                            <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{tag}</AppText>
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </View>
                  {selecting ? (
                    <View style={[styles.checkbox, { borderColor: isSel ? theme.primary : theme.border, backgroundColor: isSel ? theme.primary : 'transparent' }]}>
                      {isSel ? <Icon name="circle-check" size={14} color={theme.onPrimary} /> : null}
                    </View>
                  ) : null}
                </MotionPressable>
                {selecting ? null : (
                  <Pressable
                    onPress={() => { haptics.selection(); setFiling({ ids: [r.id], mode: 'copy' }); }}
                    accessibilityRole="button"
                    accessibilityLabel={t('library.folderOptions', { name: r.title })}
                    style={styles.rowMore}
                  >
                    <Icon name="folder-plus" size={20} color={theme.textSecondary} />
                  </Pressable>
                )}
                </View>
              </Reveal>
            );
          })}
        </View>
      )}

      <FolderSheet
        visible={filing !== null}
        recipeIds={filing?.ids ?? []}
        initialMode={filing?.mode}
        from={activeFolder}
        onClose={() => setFiling(null)}
        onDone={filed}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: 2 },
  titleActions: { flexDirection: 'row', gap: spacing[2] },
  chipRow: { gap: spacing[2], paddingRight: spacing[1] },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  sortChip: { paddingHorizontal: spacing[3], minHeight: 44, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1 },
  bulkBar: {
    gap: spacing[2], padding: spacing[3], borderRadius: radius.card, borderWidth: 1,
  },
  bulkActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  bulkChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.pill, borderWidth: 1,
  },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    borderRadius: radius.card, minHeight: 84, borderWidth: 1,
  },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[2] },
  rowMore: { width: 48, height: 64, alignItems: 'center', justifyContent: 'center' },
  // Concentric: an 8pt inset inside a 16pt card radius.
  thumb: { width: 68, height: 68, borderRadius: radius.card - spacing[2], backgroundColor: 'rgba(0,0,0,0.06)' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: 3 },
  tagRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  tagPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  offlineBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
});
