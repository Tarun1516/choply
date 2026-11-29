// Recipe library (FR-1.7): search, tag/diet/collection filters, four-way sort,
// folder management, and multi-select bulk actions (delete / add-to-collection).
//
// Everything here is server-backed: `listRecipes` passes tag/diet/collectionId/
// sort straight to GET /recipes, and bulk ops hit POST /recipes/bulk. The screen
// only holds selection state — the truth for what a bulk op did comes back from
// the API, then the list is re-fetched.
import React, { useCallback, useState } from 'react';
import { View, StyleSheet, RefreshControl, Pressable, Modal, TextInput, Alert, ScrollView } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import EmptyState from '@/components/EmptyState';
import { Screen, IconButton } from '@/components/ui';
import {
  listRecipes, listCollections, createCollection, deleteCollection, bulkRecipes,
  type RecipeSummary, type CollectionSummary,
} from '@/lib/endpoints';
import { useEndpoint, useOfflineEndpoint } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listRecipes(undefined, query || undefined, {
      diet,
      collectionId,
      sort,
    });
    return (res.data || []) as RecipeSummary[];
  }, [query, diet, collectionId, sort]);
  // FR-1.8: offline-first — serve the last snapshot when the network is down.
  const { data: recipes, loading, error, retry, stale, cachedAt } = useOfflineEndpoint(
    `library:${diet ?? 'any'}:${collectionId ?? 'all'}:${sort}:${query}`,
    load,
    [diet, collectionId, sort, query],
  );

  const loadCollections = useCallback(async () => {
    try { const r = await listCollections(); return r.data; } catch { return [] as CollectionSummary[]; }
  }, []);
  const { data: collections, retry: reloadCollections } = useEndpoint(loadCollections);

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

  const addSelectedTo = useCallback(async (collection: CollectionSummary) => {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      await bulkRecipes([...selected], 'addToCollection', collection.id);
      setFoldersOpen(false);
      exitSelect();
      Alert.alert(t('library.addedToCollection'), t('library.addedToCollectionBody', { count: selected.size, name: collection.name }));
    } catch (e) { Alert.alert(t('library.bulkFailed'), e instanceof Error ? e.message : 'Unknown'); }
    finally { setBusy(false); }
  }, [selected, exitSelect]);

  const newFolder = useCallback(async () => {
    if (!folderName.trim()) return;
    setBusy(true);
    try {
      await createCollection(folderName.trim());
      setFolderName('');
      reloadCollections();
    } catch (e) { Alert.alert(t('library.bulkFailed'), e instanceof Error ? e.message : 'Unknown'); }
    finally { setBusy(false); }
  }, [folderName, reloadCollections]);

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }} tintColor={theme.primary} />}
    >
      <ChoplyTopBar />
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
      <View style={styles.titleRow}>
        <AppText variant="display">{t('library.title')}</AppText>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <IconButton name="download" label={t('library.importsReview')} onPress={() => router.push('/imports')} />
          <IconButton
            name="layout-grid"
            label={selecting ? t('common.cancel') : t('library.select')}
            onPress={() => (selecting ? exitSelect() : setSelecting(true))}
          />
        </View>
      </View>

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

      {/* FR-1.7 — sort + folders row. */}
      <View style={styles.controlRow}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {SORTS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setSort(s)}
              accessibilityRole="radio"
              accessibilityState={{ selected: sort === s }}
              style={[styles.sortChip, { borderColor: sort === s ? theme.ink : theme.border, backgroundColor: sort === s ? theme.surfaceMuted : theme.surface }]}
            >
              <AppText variant="caption" style={{ color: sort === s ? theme.text : theme.textSecondary }}>
                {t(`library.sort_${s}` as Parameters<typeof t>[0])}
              </AppText>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable onPress={() => setFoldersOpen(true)} accessibilityRole="button" accessibilityLabel={t('library.folders')} style={[styles.folderBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}>
          <Icon name="book-open" size={14} color={theme.textSecondary} />
          <AppText variant="caption" style={{ marginLeft: 6, color: theme.textSecondary }}>{t('library.folders')}</AppText>
        </Pressable>
      </View>

      {collectionId ? (
        <Pressable onPress={() => setCollectionId(undefined)} style={{ alignSelf: 'flex-start' }}>
          <Tag label={`${(collections ?? []).find((c) => c.id === collectionId)?.name ?? t('library.folders')} ✕`} selected onPress={() => setCollectionId(undefined)} />
        </Pressable>
      ) : null}

      {selecting ? (
        <View style={styles.bulkBar}>
          <AppText variant="caption" style={{ color: theme.text }}>{t('library.selectedCount', { count: selected.size })}</AppText>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable onPress={bulkDelete} disabled={busy || selected.size === 0} accessibilityRole="button" accessibilityLabel={t('common.delete')} style={[styles.bulkChip, { borderColor: theme.error, opacity: selected.size ? 1 : 0.5 }]}>
              <AppText variant="caption" style={{ color: theme.error, fontWeight: '700' }}>{t('common.delete')}</AppText>
            </Pressable>
            <Pressable onPress={() => setFoldersOpen(true)} disabled={busy || selected.size === 0} accessibilityRole="button" accessibilityLabel={t('library.addToFolder')} style={[styles.bulkChip, { borderColor: theme.ai, opacity: selected.size ? 1 : 0.5 }]}>
              <AppText variant="caption" style={{ color: theme.ai, fontWeight: '700' }}>{t('library.addToFolder')}</AppText>
            </Pressable>
          </View>
        </View>
      ) : null}

      {(recipes ?? []).length === 0 && !loading && !error ? (
        <EmptyState
          title={query || diet || collectionId ? t('library.noMatch') : t('library.emptyTitle')}
          body={query || diet || collectionId ? t('library.noMatchBody') : t('library.emptyBody')}
          actionLabel={t('library.addRecipe')}
          onAction={() => router.push('/recipe/edit')}
        />
      ) : (
        <View style={styles.list}>
          {(recipes ?? []).map((r) => {
            const isSel = selected.has(r.id);
            return (
              <Card key={r.id} padded={false} style={styles.row}>
                <Pressable
                  onPress={() => (selecting ? toggleSelected(r.id) : router.push(`/recipe/${r.id}`))}
                  onLongPress={() => { setSelecting(true); toggleSelected(r.id); }}
                  delayLongPress={350}
                  accessibilityRole="button"
                  accessibilityLabel={r.title}
                  accessibilityState={selecting ? { selected: isSel } : undefined}
                  style={({ pressed }) => [pressed && styles.rowPressed]}
                >
                  <View style={styles.rowContent}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      {selecting ? (
                        <View style={[styles.checkbox, { borderColor: isSel ? theme.primary : theme.border, backgroundColor: isSel ? theme.primary : 'transparent' }]}>
                          {isSel ? <Icon name="circle-check" size={14} color={theme.onPrimary} /> : null}
                        </View>
                      ) : null}
                      <View style={{ flex: 1 }}>
                        <AppText variant="titleMedium" numberOfLines={2}>{r.title}</AppText>
                        <AppText variant="caption" tone="secondary" style={{ fontVariant: ['tabular-nums'] }}>
                          {[r.cuisine, r.totalMinutes ? `${r.totalMinutes} min` : null, r.servings ? `${r.servings} ${t('calendar.servings')}` : null].filter(Boolean).join('  ·  ') || t('calendar.recipe')}
                        </AppText>
                      </View>
                    </View>
                  </View>
                  {!selecting ? <Icon name="chevron-right" size={18} color={theme.textSecondary} /> : null}
                </Pressable>
              </Card>
            );
          })}
        </View>
      )}

      {/* FR-1.7 — folders sheet: browse, create, delete collections. */}
      <Modal visible={foldersOpen} transparent animationType="slide" onRequestClose={() => setFoldersOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setFoldersOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
            <AppText variant="title">{t('library.folders')}</AppText>
            <ScrollView style={{ maxHeight: 280 }}>
              {(collections ?? []).length === 0 ? (
                <AppText style={{ color: theme.textSecondary, paddingVertical: 12 }}>{t('library.noFolders')}</AppText>
              ) : (
                (collections ?? []).map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={() => { setCollectionId(c.id); setFoldersOpen(false); }}
                    onLongPress={() => Alert.alert(t('library.deleteFolderTitle'), t('library.deleteFolderBody', { name: c.name }), [
                      { text: t('common.cancel'), style: 'cancel' },
                      { text: t('common.delete'), style: 'destructive', onPress: async () => { try { await deleteCollection(c.id); if (collectionId === c.id) setCollectionId(undefined); reloadCollections(); } catch { /* ignore */ } } },
                    ])}
                    accessibilityRole="button"
                    accessibilityLabel={`${c.name}, ${c.recipeCount} recipes`}
                    style={[styles.folderRow, { borderColor: theme.border }]}
                  >
                    <AppText style={{ flex: 1, color: theme.text }}>{c.name}</AppText>
                    <AppText variant="caption" style={{ color: theme.textSecondary }}>{c.recipeCount}</AppText>
                  </Pressable>
                ))
              )}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput
                value={folderName}
                onChangeText={setFolderName}
                placeholder={t('library.newFolderPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('library.newFolderPlaceholder')}
                style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: theme.text, backgroundColor: theme.bg }}
              />
              <Pressable onPress={() => void newFolder()} disabled={busy || !folderName.trim()} style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, backgroundColor: folderName.trim() ? theme.primary : theme.surfaceMuted }}>
                <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('common.save')}</AppText>
              </Pressable>
            </View>
            {selecting && selected.size > 0 ? (
              <View style={{ gap: 8 }}>
                <AppText variant="caption" style={{ color: theme.textSecondary }}>{t('library.chooseFolderForSelection', { count: selected.size })}</AppText>
                <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
                  {(collections ?? []).map((c) => (
                    <Pressable key={c.id} onPress={() => void addSelectedTo(c)} style={[styles.bulkChip, { borderColor: theme.ai }]}>
                      <AppText variant="caption" style={{ color: theme.ai, fontWeight: '700' }}>{c.name}</AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chipRow: { gap: 8, paddingRight: 4 },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sortChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  folderBtn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  bulkBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bulkChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  list: { gap: 8 },
  row: { overflow: 'hidden' },
  rowContent: { flex: 1, gap: 6, padding: 16 },
  rowPressed: { opacity: 0.7 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,15,10,0.48)' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, borderWidth: 1, borderBottomWidth: 0, padding: 16, gap: 12, maxHeight: '70%' },
  offlineBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, borderWidth: 1 },
  folderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, borderWidth: 1, marginBottom: 8 },
});
