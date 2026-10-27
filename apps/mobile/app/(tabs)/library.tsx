// Recipe library (FR-1.7) + Imports pipeline view (FR-1.3): search/sort
// (recent / A–Z / most-cooked), queued→processing→ready/failed/not_a_recipe
// states with retry.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, TextInput, Pressable, FlatList, RefreshControl, Alert, ScrollView, Image } from 'react-native';
import { router } from 'expo-router';
import {
  listRecipes,
  listImports,
  retryImport,
  bookmarkImport,
  bulkRecipes,
  listCollections,
  type RecipeSummary,
  type ImportJobView,
  type CollectionSummary,
} from '@/lib/endpoints';
import { useSession } from '@/lib/session';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon, { type IconName } from '@/components/Icon';
import { cacheRecipes, getCachedRecipes } from '@/lib/powersync';
import { Illustrations } from '@/lib/illustrations';
import type { Theme } from '@choply/config';
import { typeScale } from '@choply/config';
import AppText from '@/components/AppText';
import ErrorState from '@/components/ErrorState';
import { SkeletonList } from '@/components/Skeleton';

type Tab = 'recipes' | 'imports';
type SortKey = 'recent' | 'az' | 'cooked' | 'last_cooked';
type SourceFilter = 'all' | 'manual' | 'community' | 'import' | 'ai_discovery';

const IMPORT_FILTERS = ['all', 'queued', 'processing', 'ready', 'failed', 'not_a_recipe'] as const;
type ImportFilter = (typeof IMPORT_FILTERS)[number];

function statusColor(status: string, t: Theme): string {
  switch (status) {
    case 'ready': return t.success;
    case 'failed': return t.error;
    case 'not_a_recipe': return t.warning;
    case 'processing': return t.ai;
    default: return t.textSecondary; // queued
  }
}

/** Glyph paired with the status colour so the import row never relies on
 *  colour alone (docs/11 §2.4: status = icon + label). */
function statusGlyph(status: string): IconName {
  switch (status) {
    case 'ready': return 'check';
    case 'failed': return 'x';
    case 'not_a_recipe': return 'octagon-alert';
    case 'processing': return 'loader-2';
    default: return 'minus'; // queued
  }
}

/** Source-chip labels reuse the closest existing keys (no filter-specific
 *  strings ship in en.json). */
function sourceLabel(src: SourceFilter): string {
  switch (src) {
    case 'all': return t('library.all');
    case 'manual': return t('pantry.manual');
    case 'community': return t('tabs.community');
    case 'import': return t('library.imports');
    case 'ai_discovery': return t('ai.discovery');
  }
}

export default function LibraryScreen() {
  const { user } = useSession();
  const theme = useTheme();
  const [tab, setTab] = useState<Tab>('recipes');
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [imports, setImports] = useState<ImportJobView[]>([]);
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [importFilter, setImportFilter] = useState<ImportFilter>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [source, setSource] = useState<SourceFilter>('all');
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [collectionFilter, setCollectionFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Checklist #1 — skeleton screen: true until the first load resolves, so the
  // list shows pulsing placeholders instead of a blank screen.
  const [loading, setLoading] = useState(true);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  // FR-1.7 bulk actions: selection mode (tap to toggle, long-press to start).
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async (search = query) => {
    try {
      // Server narrows by text (title/cuisine) + tag + collectionId + sort;
      // the server now also honors ?source= via the zod schema. Source/vault
      // chips still filter locally below so offline-cached reads behave
      // identically. Any fetch failure falls back to the cached snapshot
      // + local filtering.
      const [rec, imp, cols] = await Promise.all([
        listRecipes(undefined, search || undefined, {
          source: source !== 'all' ? source : undefined,
          tag: tagFilter ?? undefined,
          collectionId: collectionFilter ?? undefined,
          sort,
        }),
        listImports(),
        listCollections().catch(() => ({ data: [] as CollectionSummary[] })),
      ]);
      setRecipes(rec.data);
      setImports(imp.data);
      setCollections(cols.data ?? []);
      setError(null);
      // FR-1.8 offline read cache — snapshot the latest list for airplane mode.
      void cacheRecipes(rec.data);
    } catch (e) {
      // Offline fallback: render the cached snapshot instead of an error wall.
      const cached = await getCachedRecipes<typeof recipes[number]>();
      if (cached && cached.length > 0) {
        setRecipes(cached);
        setError(t('library.offlineNotice'));
        return;
      }
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    } finally {
      setLoading(false);
    }
  }, [query, sort, source, tagFilter, collectionFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // FR-1.7 bulk actions (tag/move/delete): runs against POST /recipes/bulk
  // and reconciles the list from the per-id result.
  const runBulk = useCallback(async (op: 'delete' | 'addToCollection' | 'removeFromCollection', collectionId?: string) => {
    if (selected.size === 0) return;
    setBulkBusy(true);
    try {
      const res = await bulkRecipes([...selected], op, collectionId);
      if (op === 'delete') setRecipes((prev) => prev.filter((r) => !selected.has(r.id)));
      Alert.alert(t('library.bulkDone', { n: res.applied }));
      setSelected(new Set());
      if (op === 'delete') setSelecting(false);
      await load();
    } catch (e) {
      Alert.alert(t('library.retryFailedTitle'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBulkBusy(false);
    }
  }, [selected, load]);

  const onBulkMove = useCallback(() => {
    // Move into the active collection filter, else the first collection.
    const target = collectionFilter ?? collections[0]?.id ?? null;
    if (!target) {
      Alert.alert(t('library.noCollections'));
      return;
    }
    void runBulk('addToCollection', target);
  }, [collectionFilter, collections, runBulk]);
  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const r of recipes) {
      const tags = ((r as unknown as { tags?: string[] }).tags ?? []) as string[];
      for (const tg of tags) if (tg) set.add(tg);
    }
    return Array.from(set).sort();
  }, [recipes]);

  const shownRecipes = useMemo(() => {
    let arr = [...recipes];
    if (source !== 'all') {
      const want = source;
      arr = arr.filter((r) => (r.source as { type?: string })?.type === want || (r.source as { kind?: string })?.kind === want);
    }
    // Tag/collection filters are server-side via ?tag / ?collectionId when the
    // user just changed them, but we also defensively re-filter locally so a
    // chip change + offline cached snapshot still narrows correctly.
    if (tagFilter) {
      const want = tagFilter.toLowerCase();
      arr = arr.filter((r) => (((r as unknown as { tags?: string[] }).tags ?? []) as string[]).some((t) => t.toLowerCase() === want));
    }
    // Sort. The server already sorts via ?sort=, but we keep the client-side
    // pass so the offline cache (which carries no sort order) also renders
    // the expected order.
    if (sort === 'az') arr.sort((a, b) => a.title.localeCompare(b.title));
    else if (sort === 'cooked') arr.sort((a, b) => ((b as { cookCount?: number }).cookCount ?? 0) - ((a as { cookCount?: number }).cookCount ?? 0));
    else if (sort === 'last_cooked') {
      arr.sort((a, b) => {
        const av = new Date(((a as { lastCookedAt?: string | null }).lastCookedAt ?? (a as { updatedAt?: string }).updatedAt ?? 0) as string).getTime();
        const bv = new Date(((b as { lastCookedAt?: string | null }).lastCookedAt ?? (b as { updatedAt?: string }).updatedAt ?? 0) as string).getTime();
        return bv - av;
      });
    }
    return arr; // default = API's most-recent-first
  }, [recipes, sort, source, tagFilter]);

  // The four-way sort cycle when the user taps the sort chip.
  const cycleSort = useCallback(() => {
    setSort((prev) => (prev === 'recent' ? 'az' : prev === 'az' ? 'cooked' : prev === 'cooked' ? 'last_cooked' : 'recent'));
  }, []);

  const sortLabel = sort === 'recent' ? t('library.sortRecent') : sort === 'az' ? t('library.sortAz') : sort === 'cooked' ? t('library.sortMostCooked') : t('library.sortLastCooked');

  const shownImports = useMemo(
    () => (importFilter === 'all' ? imports : imports.filter((i) => i.status === importFilter)),
    [imports, importFilter],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: imports.length };
    for (const i of imports) c[i.status] = (c[i.status] ?? 0) + 1;
    return c;
  }, [imports]);

  const onRetry = useCallback(async (imp: ImportJobView) => {
    setRetryingId(imp.id);
    try {
      await retryImport(imp.id);
      Alert.alert(t('library.reEnqueuedTitle'), t('library.reEnqueuedBody'));
      await load();
    } catch (e) {
      Alert.alert(t('library.retryFailedTitle'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setRetryingId(null);
    }
  }, [load]);

  // FR-1.3 manual fallback: bookmark a failed/not-a-recipe import as an
  // editable recipe, then open it in the editor.
  const onBookmark = useCallback(async (imp: ImportJobView) => {
    setRetryingId(imp.id);
    try {
      const title = (imp.rawPayload ?? `${imp.kind} import`).slice(0, 80);
      const res = await bookmarkImport(imp.id, title);
      router.push(`/recipe/edit?id=${res.recipeId}`);
      await load();
    } catch (e) {
      Alert.alert(t('library.retryFailedTitle'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setRetryingId(null);
    }
  }, [load]);

  const renderImport = ({ item }: { item: ImportJobView }) => (
    <Pressable
      onPress={() => item.recipeId && router.push(`/recipe/${item.recipeId}`)}
      accessibilityRole="button"
      accessibilityLabel={item.rawPayload ?? `${item.kind} import — ${item.status}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
    >
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 9,
          borderWidth: 1.5,
          borderColor: statusColor(item.status, theme),
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={statusGlyph(item.status)} size={10} color={statusColor(item.status, theme)} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, fontWeight: '600' }} numberOfLines={1}>
          {item.rawPayload ?? `${item.kind} ${t('library.imports')}`}
        </AppText>
        <AppText style={{ color: theme.textSecondary }}>
          {new Date(item.createdAt).toLocaleString()}
          {item.failureReason ? ` · ${item.failureReason}` : ''}
        </AppText>
      </View>
      <AppText style={{ color: statusColor(item.status, theme), textTransform: 'capitalize' }}>{item.status.replace('_', ' ')}</AppText>
      {item.needsReview ? (
        <View style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.primarySoft }}>
          <AppText style={{ color: theme.warningText, ...typeScale.captionStrong }}>{t('library.needsReview')}</AppText>
        </View>
      ) : null}
      {(item.status === 'failed' || item.status === 'not_a_recipe') && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable
            onPress={() => void onRetry(item)}
            disabled={retryingId === item.id}
            accessibilityRole="button"
            accessibilityLabel={t('common.retry')}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.primarySoft }}
          >
            <AppText style={{ color: theme.primaryText, fontWeight: '600' }}>{t('common.retry')}</AppText>
          </Pressable>
          <Pressable
            onPress={() => void onBookmark(item)}
            disabled={retryingId === item.id}
            accessibilityRole="button"
            accessibilityLabel={t('library.saveBookmark')}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
          >
            <AppText style={{ color: theme.text, fontWeight: '600' }}>{t('library.saveBookmark')}</AppText>
          </Pressable>
        </View>
      )}
    </Pressable>
  );

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={(tab === 'recipes' ? shownRecipes : shownImports) as Array<RecipeSummary | ImportJobView>}
      keyExtractor={(r) => r.id}
      ListHeaderComponent={
        <View style={{ gap: 12 }}>
          {/* Segmented: Recipes | Imports */}
          <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceMuted, borderRadius: 12, padding: 4 }}>
            {(['recipes', 'imports'] as const).map((k) => (
              <Pressable
                key={k}
                onPress={() => setTab(k)}
                accessibilityRole="button"
                accessibilityLabel={k === 'recipes' ? t('library.recipesTab') : t('library.importsTab')}
                accessibilityState={{ selected: tab === k }}
                style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: tab === k ? theme.surface : 'transparent' }}
              >
                <AppText style={{ fontWeight: '600', color: tab === k ? theme.text : theme.textSecondary, textTransform: 'capitalize' }}>{k === 'recipes' ? t('library.recipesTab') : t('library.importsTab')}</AppText>
              </Pressable>
            ))}
          </View>

          {tab === 'recipes' ? (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  onSubmitEditing={() => void load(query)}
                  placeholder={t('library.searchPlaceholder')}
                  placeholderTextColor={theme.textSecondary}
                  style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
                />
                <Pressable
                  onPress={cycleSort}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('common.sort')}: ${sortLabel}`}
                  style={{ paddingHorizontal: 12, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
                >
                  <AppText style={{ color: theme.primaryText, fontWeight: '600' }}>{`${t('common.sort')} · ${sortLabel}`}</AppText>
                </Pressable>
                <Pressable
                  onPress={() => router.push('/recipe/edit')}
                  accessibilityRole="button"
                  accessibilityLabel={t('library.newRecipe')}
                  style={{ backgroundColor: theme.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' }}
                >
                  <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('library.newRecipe')}</AppText>
                </Pressable>
                {/* FR-1.7 bulk select toggle */}
                <Pressable
                  onPress={() => { setSelecting((s) => !s); setSelected(new Set()); }}
                  accessibilityRole="button"
                  accessibilityLabel={t('library.select')}
                  style={{ paddingHorizontal: 12, justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: selecting ? theme.primarySoft : theme.surface }}
                >
                  <AppText style={{ color: selecting ? theme.primaryText : theme.textSecondary, fontWeight: '600' }}>
                    {selecting ? t('library.done') : t('library.select')}
                  </AppText>
                </Pressable>
              </View>
              {/* B1.3 — quick filter chips: cuisine, source, vault. The server
                  only narrows by text (title/cuisine via ?q=); source/vault
                  have no server param so the chips filter the loaded list
                  locally — the same path the offline cache takes. */}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {(['all', 'manual', 'community', 'import', 'ai_discovery'] as const).map((src) => (
                  <Pressable key={src} onPress={() => setSource(src)} style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, backgroundColor: source === src ? theme.ai : theme.surface, borderColor: source === src ? theme.ai : theme.border }}>
                    <AppText style={{ color: source === src ? theme.onAi : theme.textSecondary, ...typeScale.caption }}>{sourceLabel(src)}</AppText>
                  </Pressable>
                ))}
              </View>
              {/* B1.3 — collection (folder) chips. Server-side via ?collectionId=
                  so empty folders short-circuit the query. Tapping a chip again
                  clears it (null). Hidden when the user has no collections. */}
              {collections.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
                  <Pressable
                    onPress={() => setCollectionFilter(null)}
                    style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, backgroundColor: collectionFilter === null ? theme.ai : theme.surface, borderColor: collectionFilter === null ? theme.ai : theme.border }}
                  >
                    <AppText style={{ color: collectionFilter === null ? theme.onAi : theme.textSecondary, ...typeScale.caption }}>{t('library.all')}</AppText>
                  </Pressable>
                  {collections.map((c) => (
                    <Pressable
                      key={c.id}
                      onPress={() => setCollectionFilter(collectionFilter === c.id ? null : c.id)}
                      style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, backgroundColor: collectionFilter === c.id ? theme.ai : theme.surface, borderColor: collectionFilter === c.id ? theme.ai : theme.border }}
                    >
                      <AppText style={{ color: collectionFilter === c.id ? theme.onAi : theme.textSecondary, ...typeScale.caption }}>
                        {c.name}{' · '}{c.recipeCount}
                      </AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
              {/* B1.3 — diet-tag chips (FR-1.7 "tags" filter). Derived from the
                  loaded recipe list so the chip set adapts to the user's actual
                  library; server-side via ?tag= as the authoritative filter. */}
              {availableTags.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
                  <Pressable
                    onPress={() => setTagFilter(null)}
                    style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, backgroundColor: tagFilter === null ? theme.primarySoft : theme.surface, borderColor: tagFilter === null ? theme.primary : theme.border }}
                  >
                    <AppText style={{ color: tagFilter === null ? theme.primaryText : theme.textSecondary, ...typeScale.caption }}>{t('library.all')}</AppText>
                  </Pressable>
                  {availableTags.map((tg) => (
                    <Pressable
                      key={tg}
                      onPress={() => setTagFilter(tagFilter === tg ? null : tg)}
                      style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, borderWidth: 1, backgroundColor: tagFilter === tg ? theme.primarySoft : theme.surface, borderColor: tagFilter === tg ? theme.primary : theme.border }}
                    >
                      <AppText style={{ color: tagFilter === tg ? theme.primaryText : theme.textSecondary, ...typeScale.caption }}>{tg}</AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
            </>
          ) : (
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {IMPORT_FILTERS.map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setImportFilter(f)}
                  style={{
                    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1,
                    backgroundColor: importFilter === f ? theme.primarySoft : theme.surface,
                    borderColor: importFilter === f ? theme.primary : theme.border,
                  }}
                >
                  <AppText style={{ color: importFilter === f ? theme.primaryText : theme.textSecondary, ...typeScale.caption,textTransform: 'capitalize' }}>
                    {f.replace('_', ' ')}{f !== 'all' && counts[f] ? ` (${counts[f]})` : ''}
                  </AppText>
                </Pressable>
              ))}
            </View>
          )}

          {error ? (
            <ErrorState
              message={error}
              onRetry={() => void load()}
              retryLabel={t('common.retry')}
              style={{ paddingVertical: 24 }}
            />
          ) : loading ? (
            <SkeletonList rows={6} style={{ paddingVertical: 8 }} />
          ) : null}
          {/* FR-1.7 bulk action bar */}
          {selecting && tab === 'recipes' ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <AppText style={{ color: theme.textSecondary }}>{t('library.selectedCount', { n: selected.size })}</AppText>
              <Pressable
                onPress={() => void runBulk('delete')}
                disabled={bulkBusy || selected.size === 0}
                accessibilityRole="button"
                accessibilityLabel={t('library.delete')}
                style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: theme.error, opacity: bulkBusy || selected.size === 0 ? 0.5 : 1 }}
              >
                <AppText style={{ color: theme.onError, fontWeight: '700' }}>{t('library.delete')}</AppText>
              </Pressable>
              <Pressable
                onPress={onBulkMove}
                disabled={bulkBusy || selected.size === 0}
                accessibilityRole="button"
                accessibilityLabel={t('library.move')}
                style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: theme.ai, opacity: bulkBusy || selected.size === 0 ? 0.5 : 1 }}
              >
                <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{t('library.move')}</AppText>
              </Pressable>
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        user && tab === 'recipes' ? (
          // A1: empty-state card — teaches the user how to share a Reel/post
          // into Choply. Mirrors the copy in app/share-intent.tsx.
          <View style={{ gap: 12, marginTop: 24 }}>
            <View style={{ padding: 16, backgroundColor: theme.surface, borderRadius: 16, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
              <Image
                source={Illustrations.libraryEmpty}
                style={{ width: '100%', height: 180, borderRadius: 12 }}
                resizeMode="cover"
                accessibilityIgnoresInvertColors
                accessibilityLabel={t('library.emptyRecipes')}
              />
              <AppText style={{ ...typeScale.liveSubtitle, color: theme.text, textAlign: 'center' }}>{t('library.emptyRecipes')}</AppText>
              <AppText style={{ color: theme.textSecondary, textAlign: 'center' }}>
                {t('library.empty')}
              </AppText>
            </View>
            <Pressable
              onPress={() => router.push('/recipe/edit')}
              accessibilityRole="button"
              accessibilityLabel={t('library.newRecipe')}
              style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
            >
              <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('library.newRecipe')}</AppText>
            </Pressable>
          </View>
        ) : (
          <AppText style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 40 }}>
            {user
              ? tab === 'recipes'
                ? t('library.emptyRecipes')
                : t('library.emptyImports')
              : t('library.signInToSee')}
          </AppText>
        )
      }
      renderItem={({ item }) =>
        tab === 'recipes'
          ? (
            <Pressable
              onPress={() => {
                const rid = (item as RecipeSummary).id;
                if (selecting) {
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (next.has(rid)) next.delete(rid);
                    else next.add(rid);
                    return next;
                  });
                } else {
                  router.push(`/recipe/${rid}`);
                }
              }}
              onLongPress={() => {
                const rid = (item as RecipeSummary).id;
                setSelecting(true);
                setSelected(new Set([rid]));
              }}
              accessibilityRole="button"
              accessibilityLabel={(item as RecipeSummary).title}
              style={{ flexDirection: 'row', gap: 12, padding: 16, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: selected.has((item as RecipeSummary).id) ? theme.primary : theme.border }}
            >
              {selecting ? (
                <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: theme.primary, backgroundColor: selected.has((item as RecipeSummary).id) ? theme.primary : 'transparent', alignItems: 'center', justifyContent: 'center', alignSelf: 'center' }}>
                  {selected.has((item as RecipeSummary).id) ? <Icon name="check" size={14} color={theme.onPrimary} /> : null}
                </View>
              ) : null}
              <View style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                {(item as RecipeSummary).coverUrl ? null : <Icon name="utensils-crossed" size={22} color={theme.textSecondary} />}
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText style={{ ...typeScale.titleM, color: theme.text }} numberOfLines={1}>{(item as RecipeSummary).title}</AppText>
                <AppText style={{ color: theme.textSecondary }} numberOfLines={1}>
                  {[(item as RecipeSummary).cuisine, (item as RecipeSummary).totalMinutes ? t('library.minShort', { count: (item as RecipeSummary).totalMinutes! }) : null, (item as RecipeSummary).servings ? t('library.servingsShort', { count: (item as RecipeSummary).servings! }) : null].filter(Boolean).join(' · ')}
                </AppText>
                <AppText style={{ color: theme.textSecondary }}>{(item as RecipeSummary).updatedAt ? t('library.updated', { date: new Date((item as RecipeSummary).updatedAt!).toLocaleDateString() }) : ' '}</AppText>
              </View>
            </Pressable>
          )
          : renderImport({ item: item as ImportJobView })
      }
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }}
        />
      }
    />
  );
}
