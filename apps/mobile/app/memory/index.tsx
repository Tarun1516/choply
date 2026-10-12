// Memory browser (FR-11.2 recall + FR-11.4 controls): partial-clue recall bar
// ("that paneer thing from two years ago…"), delete, category filter, and the
// per-category memory toggles wired to PATCH /me/settings.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, Pressable, TextInput, FlatList, RefreshControl, Alert, Switch, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { listMemories, deleteMemory, pinMemory, updateMemory, updateMeSettings, fetchMe, recallMemories, wipeMemories, type MemoryItem } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';

const CATEGORIES = ['preference', 'cook_history', 'pantry', 'partner_summary', 'ingredient_note'];

const TOGGLE_KEYS: Array<{ key: 'preferences' | 'cook_history' | 'session_summaries'; labelKey: 'rememberPreferencesLabel' | 'rememberCookHistoryLabel' | 'rememberSummariesLabel' }> = [
  { key: 'preferences', labelKey: 'rememberPreferencesLabel' },
  { key: 'cook_history', labelKey: 'rememberCookHistoryLabel' },
  { key: 'session_summaries', labelKey: 'rememberSummariesLabel' },
];

export default function MemoryScreen() {
  const theme = useTheme();

const chip = { borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 12, paddingVertical: 8 } as const;const chipActive = { backgroundColor: theme.ai, borderColor: theme.ai } as const;
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toggles, setToggles] = useState({ preferences: true, cook_history: true, session_summaries: true });
  // FR-11.2 recall state: query → ranked candidates (name + timestamp).
  const [clue, setClue] = useState('');
  const [recalled, setRecalled] = useState<Array<{ memoryId: string; recipeId: string | null; title: string | null; cookedAt: string; snippet: string }> | null>(null);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={items}
      keyExtractor={(m) => m.id}
      ListHeaderComponent={
        <View style={{ gap: 10 }}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('memory.whatChoplyRemembers')}</Text>

          {/* FR-11.2 recall bar — ask with partial clues */}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextInput
              value={clue}
              onChangeText={setClue}
              onSubmitEditing={() => void runRecall()}
              placeholder={t('memory.recallPlaceholderLong')}
              placeholderTextColor={theme.textSecondary}
              style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
            />
            <Pressable
              onPress={() => void runRecall()}
              disabled={recalling || !clue.trim()}
              accessibilityRole="button"
              accessibilityLabel={t('memory.recallAction')}
              style={{ paddingHorizontal: 14, justifyContent: 'center', borderRadius: 12, backgroundColor: theme.ai }}
            >
              {recalling ? <ActivityIndicator size="small" color={theme.onAi} /> : <Text style={{ color: theme.onAi, fontWeight: '700' }}>{t('memory.recallAction')}</Text>}
            </Pressable>
          </View>
          {recalled ? (
            <View style={{ gap: 6 }}>
              {recalled.length === 0 ? (
                <Text style={{ color: theme.textSecondary }}>{t('memory.nothingMatched')}</Text>
              ) : (
                recalled.map((r) => (
                  <Pressable
                    key={r.memoryId}
                    onPress={() => r.recipeId && router.push(`/recipe/${r.recipeId}`)}
                    accessibilityRole="button"
                    accessibilityLabel={r.title ?? t('memory.cookedDish')}
                    style={{ padding: 12, borderRadius: 12, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai }}
                  >
                    <Text style={{ fontWeight: '700', color: theme.text }}>{r.title ?? t('memory.cookedDish')} · {new Date(r.cookedAt).toLocaleString()}</Text>
                    <Text numberOfLines={2} style={{ color: theme.textSecondary }}>{r.snippet}</Text>
                  </Pressable>
                ))
              )}
              <Pressable onPress={() => setRecalled(null)} accessibilityRole="button" accessibilityLabel={t('memory.clearResults')}>
                <Text style={{ color: theme.textSecondary, textAlign: 'center' }}>{t('memory.clearResults')}</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Pressable key="all" onPress={() => { setCategory(undefined); }} accessibilityRole="button" accessibilityLabel={t('memory.allFilter')} accessibilityState={{ selected: !category }} style={[chip, !category && chipActive]}>
              <Text style={!category ? { color: theme.onAi, fontWeight: '600' } : { color: theme.textSecondary }}>{t('memory.allFilter')}</Text>
            </Pressable>
            {CATEGORIES.map((c) => (
              <Pressable key={c} onPress={() => setCategory(c)} accessibilityRole="button" accessibilityLabel={c.replace(/_/g, ' ')} accessibilityState={{ selected: category === c }} style={[chip, category === c && chipActive]}>
                <Text style={category === c ? { color: theme.onAi, fontWeight: '600' } : { color: theme.textSecondary }}>{c.replace(/_/g, ' ')}</Text>
              </Pressable>
            ))}
          </View>
          {error ? (
            <Pressable onPress={() => void load()} accessibilityRole="button" accessibilityLabel={t('common.retry')}>
              <Text style={{ color: theme.error }}>{`${error} — ${t('library.tapToRetry')}`}</Text>
            </Pressable>
          ) : null}
          {TOGGLE_KEYS.map(({ key, labelKey }) => (
            <View key={key} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 }}>
              <Text style={{ color: theme.textSecondary }}>{t(`memory.${labelKey}` as const)}</Text>
              <Switch
                value={toggles[key]}
                onValueChange={(v) => flipToggle(key, v)}
                trackColor={{ true: theme.ai }}
                accessibilityLabel={t(`memory.${labelKey}` as const)}
              />
            </View>
          ))}
          {/* FR-11.4 privacy control — was unreachable; the API route existed. */}
          <Pressable
            onPress={confirmWipe}
            disabled={wiping}
            accessibilityRole="button"
            accessibilityLabel={t('memory.forgetEverything')}
            style={{ marginTop: 8, padding: 14, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.error }}
          >
            {wiping
              ? <ActivityIndicator size="small" color={theme.error} />
              : <Text style={{ color: theme.error, fontWeight: '700' }}>{t('memory.forgetEverything')}</Text>}
          </Pressable>
        </View>
      }
      ListEmptyComponent={<EmptyState image={Illustrations.memoryEmpty} title={t('memory.nothingStoredYet')} />}
      renderItem={({ item }) => {
        const editing = editingId === item.id;
        return (
          <View style={{ padding: 14, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: item.pinned ? theme.ai : theme.border, gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: theme.textSecondary, fontWeight: '600', textTransform: 'capitalize' }}>
                {item.pinned ? `📌 ${t('memory.pinned')} · ` : ''}{item.category.replace(/_/g, ' ')}
              </Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <Pressable onPress={() => togglePin(item)} accessibilityRole="button" accessibilityLabel={item.pinned ? t('memory.unpin') : t('memory.pin')}>
                  <Text style={{ color: theme.ai, fontWeight: '600' }}>{item.pinned ? t('memory.unpin') : t('memory.pin')}</Text>
                </Pressable>
                {!editing ? (
                  <Pressable onPress={() => startEdit(item)} accessibilityRole="button" accessibilityLabel={t('common.edit')}>
                    <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('common.edit')}</Text>
                  </Pressable>
                ) : null}
                <Pressable onPress={() => remove(item)} accessibilityRole="button" accessibilityLabel={t('memory.forgetAction')}>
                  <Text style={{ color: theme.error, fontWeight: '600' }}>{t('memory.forgetAction')}</Text>
                </Pressable>
              </View>
            </View>
            {editing ? (
              <View style={{ gap: 8 }}>
                <TextInput
                  value={draftText}
                  onChangeText={setDraftText}
                  multiline
                  placeholder={t('memory.editPlaceholder')}
                  placeholderTextColor={theme.textSecondary}
                  style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 10, backgroundColor: theme.bg, color: theme.text, minHeight: 64 }}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {CATEGORIES.map((c) => (
                    <Pressable key={c} onPress={() => setDraftCategory(c)} accessibilityRole="button" accessibilityLabel={c.replace(/_/g, ' ')} accessibilityState={{ selected: draftCategory === c }} style={[chip, draftCategory === c && chipActive]}>
                      <Text style={draftCategory === c ? { color: theme.onAi, fontWeight: '600' } : { color: theme.textSecondary }}>{c.replace(/_/g, ' ')}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable
                    onPress={() => void saveEdit()}
                    disabled={savingEdit}
                    accessibilityRole="button"
                    accessibilityLabel={t('common.save')}
                    style={{ flex: 1, padding: 10, borderRadius: 10, alignItems: 'center', backgroundColor: theme.ai, opacity: savingEdit ? 0.6 : 1 }}
                  >
                    <Text style={{ color: theme.onAi, fontWeight: '700' }}>{savingEdit ? t('common.saving') : t('common.save')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setEditingId(null)}
                    accessibilityRole="button"
                    accessibilityLabel={t('common.cancel')}
                    style={{ padding: 10, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: theme.border }}
                  >
                    <Text style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('common.cancel')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <Text style={{ color: theme.text }}>{item.text ?? '(recalled) '}{item.recipeId ? `· recipe ${item.recipeId.slice(0, 8)}` : ''}</Text>
            )}
          </View>
        );
      }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}


