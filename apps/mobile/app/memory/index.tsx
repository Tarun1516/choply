// Memory browser (FR-11.2 recall + FR-11.4 controls): partial-clue recall bar
// ("that paneer thing from two years ago…"), delete, category filter, and the
// per-category memory toggles wired to PATCH /me/settings.
//
// Presentation: this screen answers a question ("what do you remember about
// me?"), so it opens with the recall bar as the primary action and keeps the
// archive below it as quiet ruled rows. Recall results are the one place with a
// lifted plate — they are the answer, not the list. "Why this matched" stays as
// small words on a grey fill; there is no hue left to badge them with.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, TextInput, FlatList, RefreshControl, Alert } from 'react-native';

import { router } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import { listMemories, deleteMemory, pinMemory, updateMemory, updateMeSettings, fetchMe, recallMemories, wipeMemories, type MemoryItem } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale, fontFamily } from '@/lib/theme/type';
import EmptyState from '@/components/EmptyState';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Skeleton from '@/components/Skeleton';
import Tag from '@/components/Tag';
import Toggle from '@/components/Toggle';
import { Meta, SectionHeader } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { Illustrations } from '@/lib/illustrations';

const CATEGORIES = ['preference', 'cook_history', 'pantry', 'partner_summary', 'ingredient_note'];

const TOGGLE_KEYS: Array<{ key: 'preferences' | 'cook_history' | 'session_summaries'; labelKey: 'rememberPreferencesLabel' | 'rememberCookHistoryLabel' | 'rememberSummariesLabel' }> = [
  { key: 'preferences', labelKey: 'rememberPreferencesLabel' },
  { key: 'cook_history', labelKey: 'rememberCookHistoryLabel' },
  { key: 'session_summaries', labelKey: 'rememberSummariesLabel' },
];

export default function MemoryScreen() {
  const theme = useTheme();
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toggles, setToggles] = useState({ preferences: true, cook_history: true, session_summaries: true });
  // FR-11.2 recall state: query → ranked candidates (name + timestamp).
  const [clue, setClue] = useState('');
  const [recalled, setRecalled] = useState<
    Array<{
      memoryId: string;
      recipeId: string | null;
      title: string | null;
      cookedAt: string;
      snippet: string;
      matchedOn?: { semantic: number; recency: number; frequency: number; ingredientOverlap: number };
      matchedIngredients?: string[];
    }> | null
  >(null);
  const [recalling, setRecalling] = useState(false);
  // FR-11.4 — 'forget everything'. The API endpoint existed the whole time
  // but no screen ever called it, so the PRD's privacy control was unreachable.
  const [wiping, setWiping] = useState(false);
  // Pin + edit state (POST /:id/pin toggles structured.pinned; PATCH /:id
  // edits text/category). Optimistic pin flips revert on failure so the UI
  // never claims a state the server rejected (fail-closed).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftText, setDraftText] = useState('');
  const [draftCategory, setDraftCategory] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await listMemories(category);
      setItems(res.data.filter((m) => !m.tombstone));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    void load();
    // Load current toggle state from the settings blob.
    void fetchMe()
      .then((me) => {
        const t = (me.settings as { memoryToggles?: typeof toggles } | null)?.memoryToggles;
        if (t) setToggles({ preferences: t.preferences ?? true, cook_history: t.cook_history ?? true, session_summaries: t.session_summaries ?? true });
      })
      .catch(() => undefined);
  }, [load]);

  const flipToggle = useCallback((key: 'preferences' | 'cook_history' | 'session_summaries', value: boolean) => {
    const next = { ...toggles, [key]: value };
    setToggles(next);
    void updateMeSettings({ memoryCategoryToggles: next } as never).catch(() => {
      Alert.alert(t('memory.couldNotSaveToggle'), t('memory.toggleNotPersisted'));
    });
  }, [toggles]);

  /** FR-11.2 partial-clue recall — emits memory_recall{succeeded} for the KPI
   *  tile (docs/12 §8: ≥80% recall success target). */
  const runRecall = useCallback(async () => {
    if (!clue.trim() || recalling) return;
    setRecalling(true);
    try {
      const res = await recallMemories(clue.trim());
      setRecalled(res.candidates);
      track(ANALYTICS_EVENTS.memoryRecall, { succeeded: res.candidates.length > 0 });
    } catch (e) {
      Alert.alert(t('memory.recallFailed'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setRecalling(false);
    }
  }, [clue, recalling]);

  /** FR-11.4 — hard-delete every memory row (and vector). Double-confirmed:
   *  one tap arms the destructive action, a second confirms it. */
  const confirmWipe = useCallback(() => {
    if (wiping) return;
    setWiping(true);
    Alert.alert(t('memory.forgetEverything'), t('memory.forgetConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('memory.forgetAction'),
        style: 'destructive',
        onPress: async () => {
          try {
            const res = await wipeMemories();
            setRecalled([]);
            await load();
            Alert.alert(t('memory.forgetEverything'), t('memory.forgetDone', { n: res.deleted }));
          } catch (e) {
            Alert.alert(t('errors.unknown'), e instanceof Error ? e.message : t('library.unknownError'));
          }
        },
      },
    ]);
  }, [wiping, load]);

  const togglePin = useCallback((item: MemoryItem) => {
    const next = !item.pinned;
    setItems((prev) => prev.map((m) => (m.id === item.id ? { ...m, pinned: next } : m)));
    void pinMemory(item.id)
      .then((res) => {
        setItems((prev) => prev.map((m) => (m.id === item.id ? { ...m, pinned: res.pinned } : m)));
      })
      .catch(() => {
        setItems((prev) => prev.map((m) => (m.id === item.id ? { ...m, pinned: item.pinned } : m)));
        Alert.alert(t('memory.updateFailed'), t('library.unknownError'));
      });
  }, []);

  const startEdit = useCallback((item: MemoryItem) => {
    setEditingId(item.id);
    setDraftText(item.text ?? '');
    setDraftCategory(item.category);
  }, []);

  const saveEdit = useCallback(async () => {
    if (!editingId || savingEdit) return;
    const text = draftText.trim();
    if (!text) {
      Alert.alert(t('memory.updateFailed'), t('memory.editPlaceholder'));
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await updateMemory(editingId, { text, category: draftCategory || undefined });
      setItems((prev) => prev.map((m) => (m.id === editingId ? { ...m, ...updated } : m)));
      setEditingId(null);
    } catch (e) {
      Alert.alert(t('memory.updateFailed'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setSavingEdit(false);
    }
  }, [editingId, draftText, draftCategory, savingEdit]);

  const remove = useCallback((item: MemoryItem) => {
    Alert.alert(t('memory.forgetThisMemory'), t('memory.forgetThisBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('memory.forgetAction'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteMemory(item.id);
            track(ANALYTICS_EVENTS.memoryRecall, { succeeded: false });
            setItems((prev) => prev.filter((m) => m.id !== item.id));
          } catch (e) {
            Alert.alert(t('memory.couldNotDelete'), e instanceof Error ? e.message : t('library.unknownError'));
          }
        },
      },
    ]);
  }, []);

  const count = useMemo(() => items.length, [items]);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={[styles.page, { paddingTop: spacing[4] }]}
      data={items}
      keyExtractor={(m) => m.id}
      ListHeaderComponent={
        <View style={styles.header}>
      <UneatsTopBar />
          <Reveal>
            <View style={styles.heading}>
              <AppText variant="display">{t('memory.whatUneatsRemembers')}</AppText>
              <Meta tabular>{count}</Meta>
            </View>
          </Reveal>

          {/* FR-11.2 recall bar — ask with partial clues */}
          <Reveal index={1}>
            <View style={styles.recallRow}>
              <View style={styles.recallField}>
                <Input
                  value={clue}
                  onChangeText={setClue}
                  onSubmitEditing={() => void runRecall()}
                  placeholder={t('memory.recallPlaceholderLong')}
                  accessibilityLabel={t('memory.recallPlaceholderLong')}
                  icon={<Icon name="search" size={18} color={theme.textSecondary} />}
                />
              </View>
              <Button
                label={t('memory.recallAction')}
                loading={recalling}
                disabled={recalling || !clue.trim()}
                onPress={() => void runRecall()}
              />
            </View>
          </Reveal>

          {recalled ? (
            <View style={styles.results}>
              {recalled.length === 0 ? (
                <Meta>{t('memory.nothingMatched')}</Meta>
              ) : (
                recalled.map((r, i) => (
                  <Reveal key={r.memoryId} index={i} distance={8}>
                    <MotionPressable
                      onPress={() => r.recipeId && router.push(`/recipe/${r.recipeId}`)}
                      accessibilityRole="button"
                      accessibilityLabel={r.title ?? t('memory.cookedDish')}
                      style={[styles.result, { backgroundColor: theme.surface, borderColor: theme.border }]}
                    >
                      <AppText style={[typeScale.body, { color: theme.text, fontWeight: '600' }]}>
                        {r.title ?? t('memory.cookedDish')}, {new Date(r.cookedAt).toLocaleString()}
                      </AppText>
                      <AppText numberOfLines={2} style={[typeScale.body, { color: theme.textSecondary }]}>
                        {r.snippet}
                      </AppText>
                      {(() => {
                        // FR-11.3 "why I suggested this" chips — human-legible
                        // match signals instead of an opaque score.
                        const chips: string[] = [...(r.matchedIngredients ?? [])];
                        const m = r.matchedOn;
                        if (m) {
                          if (m.semantic >= 0.5) chips.push(t('memory.matchedSemantic'));
                          if (m.ingredientOverlap > 0) chips.push(t('memory.matchedIngredients'));
                          if (m.frequency >= 0.2) chips.push(t('memory.matchedFrequent'));
                          if (m.recency >= 0.7) chips.push(t('memory.matchedRecent'));
                        }
                        if (chips.length === 0) return null;
                        return (
                          <View style={styles.chipRow}>
                            {chips.slice(0, 4).map((c, i) => (
                              <View key={i} style={[styles.reasonChip, { backgroundColor: theme.surfaceMuted }]}>
                                <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>{c}</AppText>
                              </View>
                            ))}
                          </View>
                        );
                      })()}
                    </MotionPressable>
                  </Reveal>
                ))
              )}
              <MotionPressable
                onPress={() => setRecalled(null)}
                accessibilityRole="button"
                accessibilityLabel={t('memory.clearResults')}
                style={styles.clear}
              >
                <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('memory.clearResults')}</AppText>
              </MotionPressable>
            </View>
          ) : null}

          <Reveal index={2}>
            <View style={styles.filterRow}>
              <Tag label={t('memory.allFilter')} selected={!category} onPress={() => { setCategory(undefined); }} />
              {CATEGORIES.map((c) => (
                <Tag
                  key={c}
                  label={c.replace(/_/g, ' ')}
                  selected={category === c}
                  onPress={() => setCategory(c)}
                />
              ))}
            </View>
          </Reveal>

          {error ? (
            <MotionPressable
              onPress={() => void load()}
              accessibilityRole="button"
              accessibilityLabel={t('common.retry')}
              style={[styles.errorRow, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <Icon name="triangle-alert" size={18} color={theme.error} />
              <Meta>{`${error} — ${t('library.tapToRetry')}`}</Meta>
            </MotionPressable>
          ) : null}

          <Reveal index={3}>
            <View style={styles.section}>
              <SectionHeader title={t('memory.rememberPreferences')} />
              <Card padded={false}>
                {TOGGLE_KEYS.map(({ key, labelKey }, i) => (
                  <View
                    key={key}
                    style={[styles.toggleRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}
                  >
                    <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]}>{t(`memory.${labelKey}` as const)}</AppText>
                    <Toggle
                      value={toggles[key]}
                      onValueChange={(v) => flipToggle(key, v)}
                      accessibilityLabel={t(`memory.${labelKey}` as const)}
                    />
                  </View>
                ))}
              </Card>
            </View>
          </Reveal>

          {/* FR-11.4 privacy control — was unreachable; the API route existed. */}
          <Reveal index={4}>
            <Button
              label={t('memory.forgetEverything')}
              variant="danger"
              loading={wiping}
              disabled={wiping}
              onPress={confirmWipe}
              style={styles.stretch}
            />
          </Reveal>

          {loading ? (
            <View
              style={styles.skeleton}
              accessibilityRole="progressbar"
              accessibilityLabel={t('common.loadingContent')}
              accessibilityState={{ busy: true }}
            >
              {[0, 1, 2].map((i) => (
                <Card key={i} padded={false} style={styles.skeletonCard}>
                  <Skeleton width="46%" height={14} />
                  <Skeleton width="86%" height={16} />
                  <Skeleton width="68%" height={14} />
                </Card>
              ))}
            </View>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        loading ? null : <EmptyState image={Illustrations.memoryRecall} title={t('memory.nothingStoredYet')} />
      }
      renderItem={({ item, index }) => {
        const editing = editingId === item.id;
        return (
          <Reveal index={index} distance={8}>
            <Card padded={false} style={styles.memoryCard}>
              <View style={styles.memoryBody}>
                <View style={styles.memoryHead}>
                  <View style={styles.memoryKind}>
                    {item.pinned ? <Icon name="pin" size={14} color={theme.ink} /> : null}
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary, textTransform: 'capitalize' }]}>
                      {item.pinned ? `${t('memory.pinned')}, ` : ''}{item.category.replace(/_/g, ' ')}
                    </AppText>
                  </View>
                  <View style={styles.memoryActions}>
                    <MotionPressable
                      onPress={() => togglePin(item)}
                      accessibilityRole="button"
                      accessibilityLabel={item.pinned ? t('memory.unpin') : t('memory.pin')}
                      style={styles.wordAction}
                    >
                      <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{item.pinned ? t('memory.unpin') : t('memory.pin')}</AppText>
                    </MotionPressable>
                    {!editing ? (
                      <MotionPressable
                        onPress={() => startEdit(item)}
                        accessibilityRole="button"
                        accessibilityLabel={t('common.edit')}
                        style={styles.wordAction}
                      >
                        <AppText style={[typeScale.captionStrong, { color: theme.ink }]}>{t('common.edit')}</AppText>
                      </MotionPressable>
                    ) : null}
                    <MotionPressable
                      onPress={() => remove(item)}
                      accessibilityRole="button"
                      accessibilityLabel={t('memory.forgetAction')}
                      style={styles.wordAction}
                    >
                      <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('memory.forgetAction')}</AppText>
                    </MotionPressable>
                  </View>
                </View>
                {editing ? (
                  <View style={styles.editForm}>
                    <TextInput
                      value={draftText}
                      onChangeText={setDraftText}
                      multiline
                      placeholder={t('memory.editPlaceholder')}
                      placeholderTextColor={theme.textSecondary}
                      style={[{ fontFamily: fontFamily.system }, [
                        styles.editField,
                        { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text },
                      ]]}
                    />
                    <View style={styles.chipRow}>
                      {CATEGORIES.map((c) => (
                        <Tag key={c} label={c.replace(/_/g, ' ')} selected={draftCategory === c} onPress={() => setDraftCategory(c)} />
                      ))}
                    </View>
                    <View style={styles.editActions}>
                      <Button
                        label={savingEdit ? t('common.saving') : t('common.save')}
                        variant="support"
                        loading={savingEdit}
                        small
                        onPress={() => void saveEdit()}
                        disabled={savingEdit}
                        style={styles.flex}
                      />
                      <Button
                        label={t('common.cancel')}
                        variant="outline"
                        small
                        onPress={() => setEditingId(null)}
                        style={styles.flex}
                      />
                    </View>
                  </View>
                ) : (
                  <AppText style={[typeScale.body, { color: theme.text }]}>
                    {item.text ?? '(recalled) '}{item.recipeId ? `, recipe ${item.recipeId.slice(0, 8)}` : ''}
                  </AppText>
                )}
              </View>
            </Card>
          </Reveal>
        );
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing[4], paddingBottom: spacing[8], gap: spacing[3] },
  header: { gap: spacing[6] },
  heading: { gap: spacing[1] },
  recallRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  recallField: { flex: 1 },
  results: { gap: spacing[2] },
  result: { padding: spacing[4], borderRadius: radius.card, borderWidth: 1, gap: spacing[2] },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  reasonChip: { paddingHorizontal: spacing[2], paddingVertical: 2, borderRadius: radius.control },
  clear: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  section: { gap: spacing[3] },
  toggleRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 56, paddingHorizontal: spacing[4], paddingVertical: spacing[2],
  },
  errorRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  stretch: { alignSelf: 'stretch' },
  memoryCard: { marginBottom: spacing[2] },
  memoryBody: { padding: spacing[4], gap: spacing[2] },
  memoryHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  memoryKind: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], flex: 1 },
  memoryActions: { flexDirection: 'row', gap: spacing[3] },
  wordAction: { minHeight: 44, justifyContent: 'center' },
  editForm: { gap: spacing[2] },
  editField: {
    minHeight: 72, borderWidth: 1, borderRadius: radius.control,
    paddingHorizontal: spacing[3], paddingVertical: spacing[2], textAlignVertical: 'top',
    ...typeScale.body,
  },
  editActions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  skeleton: { gap: spacing[3] },
  skeletonCard: { padding: spacing[4], gap: spacing[2] },
});
