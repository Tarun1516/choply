// Recipe library (FR-1.7): search, tag/diet/collection filters, four-way sort,
// folder management, and multi-select bulk actions (delete / add-to-collection).
//
// Everything here is server-backed: `listRecipes` passes tag/diet/collectionId/
// sort straight to GET /recipes, and bulk ops hit POST /recipes/bulk. The screen
// only holds selection state — the truth for what a bulk op did comes back from
// the API, then the list is re-fetched.
//
// Presentation notes: rows carry their cover photo, so finding a recipe is a
// visual act rather than a reading act. The selected sort is an ink plate rather
// than a tinted hairline, which is the same "selected" grammar as the dock.
import React, { useCallback, useState } from 'react';
import { View, StyleSheet, RefreshControl, Pressable, Modal, TextInput, Alert, ScrollView, Image } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import Tag from '@/components/Tag';
import EmptyState from '@/components/EmptyState';
import Button from '@/components/Button';
import { Screen, IconButton, Meta } from '@/components/ui';
import {
  listRecipes, listCollections, createCollection, deleteCollection, bulkRecipes,
  type RecipeSummary, type CollectionSummary,
} from '@/lib/endpoints';
import { useEndpoint, useOfflineEndpoint } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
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
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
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

  const count = (recipes ?? []).length;
  const activeFolder = (collections ?? []).find((c) => c.id === collectionId);

  return (
    <Screen topInset={false}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }} tintColor={theme.primary} />}
          >
      <ChoplyTopBar showBack={false} />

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
                : `${count} ${count === 1 ? 'recipe' : 'recipes'}${activeFolder ? ` · ${activeFolder.name}` : ''}`}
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
        <MotionPressable
          onPress={() => setFoldersOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={t('library.folders')}
          style={[styles.folderBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Icon name="book-open" size={14} color={theme.textSecondary} />
          <AppText style={[typeScale.caption, { marginLeft: 6, color: theme.textSecondary }]}>{t('library.folders')}</AppText>
        </MotionPressable>
      </View>

      {collectionId ? (
        <Pressable onPress={() => setCollectionId(undefined)} style={{ alignSelf: 'flex-start' }}>
          {/* Tag renders its own check glyph when selected, so the label is
              just the folder name (the old trailing close-mark duplicated the
              state and read as an emoji icon). */}
          <Tag label={activeFolder?.name ?? t('library.folders')} selected onPress={() => setCollectionId(undefined)} />
        </Pressable>
      ) : null}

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
            <MotionPressable
              onPress={() => setFoldersOpen(true)}
              disabled={busy || selected.size === 0}
              accessibilityRole="button"
              accessibilityLabel={t('library.addToFolder')}
              style={[styles.bulkChip, { borderColor: theme.ai, opacity: selected.size ? 1 : 0.5 }]}
            >
              <Icon name="book-open" size={14} color={theme.ai} />
              <AppText style={[typeScale.captionStrong, { color: theme.ai }]}>{t('library.addToFolder')}</AppText>
            </MotionPressable>
          </View>
        </View>
      ) : null}

      {(recipes ?? []).length === 0 && !loading && !error ? (
        <EmptyState
          image={query || diet || collectionId ? undefined : Illustrations.libraryEmpty}
          title={query || diet || collectionId ? t('library.noMatch') : t('library.emptyTitle')}
          body={query || diet || collectionId ? t('library.noMatchBody') : t('library.emptyBody')}
          actionLabel={t('library.addRecipe')}
          onAction={() => router.push('/recipe/edit')}
        />
      ) : (
        <View style={styles.list}>
          {(recipes ?? []).map((r, i) => {
            const isSel = selected.has(r.id);
            return (
              <Reveal key={r.id} index={i} distance={8}>
                <MotionPressable
                  onPress={() => { if (selecting) { haptics.selection(); toggleSelected(r.id); } else { haptics.selection(); router.push(`/recipe/${r.id}`); } }}
                  onLongPress={() => { haptics.impact(); setSelecting(true); toggleSelected(r.id); }}
                  delayLongPress={350}
                  accessibilityRole="button"
                  accessibilityLabel={r.title}
                  accessibilityState={selecting ? { selected: isSel } : undefined}
                  style={[
                    styles.row,
                    { backgroundColor: theme.surface, borderColor: isSel ? theme.primary : theme.border },
                  ]}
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
                        .filter(Boolean).join('  ·  ') || t('calendar.recipe')}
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
                  ) : (
                    <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                  )}
                </MotionPressable>
              </Reveal>
            );
          })}
        </View>
      )}

      {/* FR-1.7 — folders sheet: browse, create, delete collections. */}
      <Modal visible={foldersOpen} transparent animationType="slide" onRequestClose={() => setFoldersOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setFoldersOpen(false)}>
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface }, elevation(3, theme, theme.mode)]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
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
                    style={[styles.folderRow, { backgroundColor: theme.surfaceMuted }]}
                  >
                    <Icon name="book-open" size={16} color={theme.textSecondary} />
                    <AppText style={{ flex: 1, color: theme.text }}>{c.name}</AppText>
                    <AppText variant="caption" style={{ color: theme.textSecondary }}>{c.recipeCount}</AppText>
                  </Pressable>
                ))
              )}
            </ScrollView>
            <View style={styles.folderCreate}>
              <TextInput
                value={folderName}
                onChangeText={setFolderName}
                placeholder={t('library.newFolderPlaceholder')}
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('library.newFolderPlaceholder')}
                style={[styles.folderInput, { borderColor: theme.border, color: theme.text, backgroundColor: theme.bg }]}
              />
              <Button
                label={t('common.save')}
                small
                onPress={() => void newFolder()}
                disabled={busy || !folderName.trim()}
              />
            </View>
            {selecting && selected.size > 0 ? (
              <View style={{ gap: 8 }}>
                <AppText variant="caption" style={{ color: theme.textSecondary }}>{t('library.chooseFolderForSelection', { count: selected.size })}</AppText>
                <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
                  {(collections ?? []).map((c) => (
                    <MotionPressable key={c.id} onPress={() => void addSelectedTo(c)} style={[styles.bulkChip, { borderColor: theme.ai }]}>
                      <AppText style={[typeScale.captionStrong, { color: theme.ai }]}>{c.name}</AppText>
                    </MotionPressable>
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
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: 2 },
  titleActions: { flexDirection: 'row', gap: spacing[2] },
  chipRow: { gap: spacing[2], paddingRight: spacing[1] },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  sortChip: { paddingHorizontal: spacing[3], minHeight: 44, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1 },
  folderBtn: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.pill, borderWidth: 1 },
  bulkBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing[2], padding: spacing[3], borderRadius: radius.card, borderWidth: 1,
  },
  bulkActions: { flexDirection: 'row', gap: spacing[2] },
  bulkChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.pill, borderWidth: 1,
  },
  list: { gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[2], borderRadius: radius.card, minHeight: 84, borderWidth: 1,
  },
  // Concentric: an 8pt inset inside a 16pt card radius.
  thumb: { width: 68, height: 68, borderRadius: radius.card - spacing[2], backgroundColor: 'rgba(0,0,0,0.06)' },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  rowBody: { flex: 1, gap: 3 },
  tagRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  tagPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.52)' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    padding: spacing[4], gap: spacing[3], maxHeight: '70%',
  },
  sheetHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, marginBottom: spacing[1] },
  folderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[3], borderRadius: radius.control, marginBottom: spacing[2], minHeight: 48 },
  folderCreate: { flexDirection: 'row', gap: spacing[2], alignItems: 'center' },
  folderInput: { flex: 1, borderWidth: 1, borderRadius: radius.control, paddingHorizontal: spacing[3], minHeight: 44 },
  offlineBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], padding: spacing[3], borderRadius: radius.control, borderWidth: 1 },
});
