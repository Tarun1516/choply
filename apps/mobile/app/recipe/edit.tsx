// Recipe editor: create + edit with autosave drafts (FR-1.5). Ingredients/
// steps as editable lines. Drafts persist to SecureStore debounced and are
// offered for restore on reopen; cleared on successful save.
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, Alert, ActivityIndicator, Image, Switch } from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { fetchRecipe, createRecipe, updateRecipe, uploadStepMedia } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import TagInput from '@/components/TagInput';
import type { RecipeInput } from '@choply/shared';
import { queueOfflineWrite } from '@/lib/powersync';

interface IngredientLine {
  name: string;
  quantity: string;
  unit: string;
  /** FR-1.5 ingredient group heading ("For the marinade"). */
  group?: string;
  optional?: boolean;
}
interface StepLine { text: string; timerMinutes: string; mediaUrl?: string }
interface DraftShape {
  title: string; servings: string; cuisine: string; prepMinutes: string; cookMinutes: string;
  ings: IngredientLine[]; steps: StepLine[]; savedAt: string;
}

const DRAFT_PREFIX = 'choply.draft.';
const AUTOSAVE_MS = 800;

/**
 * Tag suggestions for the FR-1.7 chip input. These are the values the library
 * filter is most useful on; they are free-form so anything else still works.
 */
const DIET_TAG_SUGGESTIONS = [
  'weeknight',
  'batch-cook',
  'quick',
  'one-pot',
  'vegetarian',
  'vegan',
  'high-protein',
  'low-carb',
  'family',
];

export default function RecipeEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const editId = id && id !== 'new' ? id : null;
  const draftKey = `${DRAFT_PREFIX}${editId ?? 'new'}`;
  const theme = useTheme();

  const [loading, setLoading] = useState(!!editId);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [servings, setServings] = useState('4');
  const [cuisine, setCuisine] = useState('');
  const [prepMinutes, setPrepMinutes] = useState('');
  const [cookMinutes, setCookMinutes] = useState('');
  const [ings, setIngs] = useState<IngredientLine[]>([{ name: '', quantity: '', unit: '' }]);
  const [steps, setSteps] = useState<StepLine[]>([{ text: '', timerMinutes: '' }]);
  // FR-1.5/FR-1.7 fields the schema already accepted but the editor never sent.
  const [description, setDescription] = useState('');
  const [course, setCourse] = useState('');
  const [notes, setNotes] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  // Read-only once loaded: these come from Gemini on import and must survive an
  // edit. Previously the editor hardcoded `dietTags: []`, so saving any imported
  // recipe silently wiped the dietary taxonomy the library filter depends on.
  const [dietTags, setDietTags] = useState<string[]>([]);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<number | null>(null);

  // FR-1.5 per-step photo: image-library pick → POST /recipes/media → URL.
  const attachStepPhoto = useCallback(async (idx: number) => {
    setPhotoBusy(idx);
    try {
      const picker = (await import('expo-image-picker').catch(() => null)) as never as {
        launchImageLibraryAsync?: (opts?: unknown) => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
        requestMediaLibraryPermissionsAsync?: () => Promise<{ granted: boolean }>;
      } | null;
      if (!picker?.launchImageLibraryAsync) {
        Alert.alert(t('pantry.cameraUnavailable'), t('pantry.cameraUnavailableBody'));
        return;
      }
      const perm = await picker.requestMediaLibraryPermissionsAsync?.();
      if (perm && !perm.granted) return;
      const res = await picker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.7 });
      const uri = !res.canceled ? res.assets?.[0]?.uri : null;
      if (!uri) return;
      const uploaded = await uploadStepMedia(uri);
      setSteps((prev) => prev.map((x, j) => (j === idx ? { ...x, mediaUrl: uploaded.url } : x)));
    } catch (e) {
      Alert.alert(t('recipe.saveFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setPhotoBusy(null);
    }
  }, []);

  // ── Autosave (FR-1.5): debounced SecureStore persistence of the raw form ──
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydrated = useRef(false);

  const persistDraft = useCallback((state: unknown) => {
    void (async () => {
      try {
        const SecureStore = await import('expo-secure-store');
        await SecureStore.setItemAsync(draftKey, JSON.stringify(state));
      } catch {
        /* storage unavailable — autosave silently degrades */
      }
    })();
  }, [draftKey]);

  useEffect(() => {
    if (!hydrated.current) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const stamp = new Date().toISOString();
      persistDraft({ title, servings, cuisine, prepMinutes, cookMinutes, ings, steps, savedAt: stamp });
      // Drive the "Saved" indicator the screen already renders — previously
      // `savedAt` was never set, so the autosave happened silently and the
      // state was dead code (FR-1.5 autosave drafts).
      setSavedAt(stamp);
    }, AUTOSAVE_MS);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [title, servings, cuisine, prepMinutes, cookMinutes, ings, steps, hydrated, persistDraft]);

  // Load server copy first, then offer the local draft if one exists.
  useEffect(() => {
    void (async () => {
      let draft: DraftShape | null = null;
      try {
        const SecureStore = await import('expo-secure-store');
        const raw = await SecureStore.getItemAsync(draftKey);
        if (raw) draft = JSON.parse(raw);
      } catch { /* ignore corrupt drafts */ }

      if (editId) {
        try {
          const r = await fetchRecipe(editId);
          setTitle(r.title);
          setServings(String(r.servings ?? ''));
          setCuisine(r.cuisine ?? '');
          setPrepMinutes(r.prepMinutes ? String(r.prepMinutes) : '');
          setCookMinutes(r.cookMinutes ? String(r.cookMinutes) : '');
          setDescription(r.description ?? '');
          setCourse(r.course ?? '');
          setNotes(r.notes ?? '');
          setCoverUrl(r.coverUrl ?? '');
          // FR-1.7: load the real tags so a save round-trips instead of
          // clearing them, and so the editor does not lose the diet taxonomy
          // the extraction job attached.
          setTags(r.tags ?? []);
          setDietTags(r.dietTags ?? []);
          setIngs(r.ingredients.map((i) => ({
            name: i.name,
            quantity: i.quantity?.toString() ?? '',
            unit: i.unit ?? '',
            group: i.group ?? '',
            optional: i.optional ?? false,
          })));
          setSteps(r.steps.map((s) => ({ text: s.text, timerMinutes: s.timerMinutes?.toString() ?? '', mediaUrl: (s as { mediaUrl?: string }).mediaUrl })));
        } catch (e) {
          Alert.alert(t('recipe.couldNotLoad'), e instanceof Error ? e.message : t('errors.unknown'));
        }
      }

      if (draft && (draft.title || draft.ings.some((i) => i.name))) {
        Alert.alert(
          t('recipe.resumeDraftTitle'),
          draft.savedAt
            ? t('recipe.resumeDraftBodyWithDate', { date: new Date(draft.savedAt).toLocaleString() })
            : t('recipe.resumeDraftBody'),
          [
            { text: t('common.discard'), style: 'destructive', onPress: () => void SecureStoreDelete(draftKey) },
            {
              text: t('common.restore'),
              onPress: () => {
                setTitle(draft!.title);
                setServings(draft!.servings);
                setCuisine(draft!.cuisine);
                setPrepMinutes(draft!.prepMinutes);
                setCookMinutes(draft!.cookMinutes);
                setIngs(draft!.ings.length ? draft!.ings : [{ name: '', quantity: '', unit: '' }]);
                setSteps(draft!.steps.length ? draft!.steps : [{ text: '', timerMinutes: '' }]);
              },
            },
          ],
        );
      }
      setLoading(false);
      hydrated.current = true;
    })();
  }, [editId, draftKey]);

  const save = useCallback(async () => {
    if (!title.trim() || ings.some((i) => !i.name.trim()) || steps.some((s) => !s.text.trim())) {
      Alert.alert(t('recipe.missingFields'), t('recipe.missingFieldsBody'));
      return;
    }
    setBusy(true);
    try {
      const input: RecipeInput = {
        title: title.trim(),
        servings: Number(servings) > 0 ? Number(servings) : 4,
        prepMinutes: prepMinutes ? Number(prepMinutes) : undefined,
        cookMinutes: cookMinutes ? Number(cookMinutes) : undefined,
        cuisine: cuisine.trim() || undefined,
        course: course.trim() || undefined,
        description: description.trim() || undefined,
        notes: notes.trim() || undefined,
        coverUrl: coverUrl.trim() || undefined,
        tags,
        // Preserve whatever the extraction job wrote. Omitting the key entirely
        // is not enough here because the PATCH route applies `dietTags` whenever
        // it is !== undefined, so it must be sent back verbatim.
        dietTags,
        ingredients: ings
          .filter((i) => i.name.trim())
          .map((i) => ({
            name: i.name.trim(),
            quantity: i.quantity ? Number(i.quantity) : undefined,
            unit: i.unit.trim() || undefined,
            group: i.group?.trim() || undefined,
            optional: i.optional || undefined,
          })),
        steps: steps
          .filter((s) => s.text.trim())
          .map((s, i) => ({
            position: i + 1,
            text: s.text.trim(),
            timerMinutes: s.timerMinutes ? Number(s.timerMinutes) : undefined,
            mediaUrl: s.mediaUrl || undefined,
          })),
        vaultEncrypted: false,
        source: { type: 'manual' },
      };
      const saved = editId ? await updateRecipe(editId, input) : await createRecipe(input);
      await SecureStoreDelete(draftKey); // clear autosave on success
      router.replace(`/recipe/${saved.id}`);
    } catch (e) {
      // FR-1.8 — a network failure must not lose the edit. Queue it durably
      // (only for an existing recipe: a queued insert needs the server to
      // allocate the id, so a brand-new recipe keeps its autosave draft and is
      // re-submitted by the cook rather than replaying blind). Then tell the
      // cook it is queued instead of showing a bare failure.
      if (editId) {
        const queued = await queueOfflineWrite('recipes', 'update', { id: editId, changes: input });
        if (queued) {
          await SecureStoreDelete(draftKey);
          Alert.alert(
            t('recipe.saveFailed'),
            t('library.savedOfflineQueued'),
            [{ text: t('common.ok'), onPress: () => router.replace(`/recipe/${editId}`) }],
          );
          setBusy(false);
          return;
        }
      }
      Alert.alert(t('recipe.saveFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [title, servings, cuisine, prepMinutes, cookMinutes, ings, steps, editId, draftKey]);

  if (loading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.bg }}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Stack.Screen options={{ title: editId ? t('recipe.editRecipe') : t('recipe.newRecipe') }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{editId ? t('recipe.editRecipe') : t('recipe.newRecipe')}</Text>
        {savedAt ? <Text style={{ color: theme.textSecondary }}>{t('common.saved')}</Text> : null}
      </View>
      <TextInput value={title} onChangeText={setTitle} placeholder={t('recipe.titlePlaceholder')} placeholderTextColor={theme.textSecondary} style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />

      {/* FR-1.5 description. */}
      <TextInput
        value={description}
        onChangeText={setDescription}
        placeholder={t('recipe.descriptionPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        multiline
        style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text, minHeight: 64, textAlignVertical: 'top' }]}
      />

      {/* FR-1.5 cover photo. */}
      <TextInput
        value={coverUrl}
        onChangeText={setCoverUrl}
        placeholder={t('recipe.coverUrlPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        autoCapitalize="none"
        keyboardType="url"
        style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]}
      />
      {coverUrl.trim() ? (
        <Image
          source={{ uri: coverUrl.trim() }}
          style={{ width: '100%', height: 150, borderRadius: 12, backgroundColor: theme.surfaceMuted }}
          resizeMode="cover"
        />
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {[
          { v: servings, s: setServings, p: t('recipe.servingsShort'), k: 'numeric' as const, f: 1 },
          { v: cuisine, s: setCuisine, p: t('recipe.cuisine'), k: 'default' as const, f: 2 },
          { v: course, s: setCourse, p: t('recipe.course'), k: 'default' as const, f: 2 },
          { v: prepMinutes, s: setPrepMinutes, p: t('recipe.prepMinShort'), k: 'numeric' as const, f: 1 },
          { v: cookMinutes, s: setCookMinutes, p: t('recipe.cookMinShort'), k: 'numeric' as const, f: 1 },
        ].map((f) => (
          <TextInput
            key={f.p}
            value={f.v}
            onChangeText={f.s}
            placeholder={f.p}
            placeholderTextColor={theme.textSecondary}
            keyboardType={f.k}
            style={[input, { flex: f.f, padding: 8, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]}
          />
        ))}
      </View>

      <Text style={[sectionTitle, { color: theme.text }]}>{t('recipe.ingredients')}</Text>
      {ings.map((ing, i) => (
        <View key={i} style={{ gap: 4 }}>
          {/* FR-1.5 ingredient group heading — only the first row of a group
              carries the value, so the backend groups on it. */}
          <TextInput
            placeholder={t('recipe.ingredientGroupPlaceholder')}
            value={ing.group ?? ''}
            onChangeText={(v) => setIngs(ings.map((x, j) => (j === i ? { ...x, group: v } : x)))}
            placeholderTextColor={theme.textSecondary}
            style={[input, { padding: 6, marginBottom: 0, fontSize: 12, borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.textSecondary }]}
          />
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <TextInput placeholder={t('pantry.qtyPlaceholder')} value={ing.quantity} onChangeText={(v) => setIngs(ings.map((x, j) => (j === i ? { ...x, quantity: v } : x)))} placeholderTextColor={theme.textSecondary} style={[input, { flex: 1, padding: 6, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} keyboardType="numeric" />
            <TextInput placeholder={t('pantry.unitPlaceholder')} value={ing.unit} onChangeText={(v) => setIngs(ings.map((x, j) => (j === i ? { ...x, unit: v } : x)))} placeholderTextColor={theme.textSecondary} style={[input, { flex: 1, padding: 6, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
            <TextInput placeholder={t('recipe.ingredientPlaceholder')} value={ing.name} onChangeText={(v) => setIngs(ings.map((x, j) => (j === i ? { ...x, name: v } : x)))} placeholderTextColor={theme.textSecondary} style={[input, { flex: 3, padding: 6, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
            <Switch
              value={ing.optional ?? false}
              onValueChange={(v) => setIngs(ings.map((x, j) => (j === i ? { ...x, optional: v } : x)))}
              trackColor={{ true: theme.ai }}
              accessibilityLabel={t('recipe.ingredientOptional')}
            />
          </View>
        </View>
      ))}
      <Pressable onPress={() => setIngs([...ings, { name: '', quantity: '', unit: '' }])} style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
        <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.addIngredient')}</Text>
      </Pressable>

      <Text style={[sectionTitle, { color: theme.text }]}>{t('recipe.steps')}</Text>
      {steps.map((s, i) => (
        <View key={i} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            <Text style={{ color: theme.ai, fontWeight: '700', width: 22, marginTop: 12 }}>{i + 1}</Text>
            <TextInput value={s.text} onChangeText={(v) => setSteps(steps.map((x, j) => (j === i ? { ...x, text: v } : x)))} placeholder={t('recipe.stepPlaceholder', { n: i + 1 })} placeholderTextColor={theme.textSecondary} style={[input, { flex: 3, padding: 6, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} multiline />
            <TextInput value={s.timerMinutes} onChangeText={(v) => setSteps(steps.map((x, j) => (j === i ? { ...x, timerMinutes: v } : x)))} placeholder={t('recipe.minShortLabel')} keyboardType="numeric" placeholderTextColor={theme.textSecondary} style={[input, { flex: 1, padding: 6, marginBottom: 0, borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]} />
            {/* FR-1.5 per-step photo → POST /recipes/media → steps[].mediaUrl */}
            <Pressable
              onPress={() => void attachStepPhoto(i)}
              disabled={photoBusy === i}
              accessibilityRole="button"
              accessibilityLabel={t('recipe.addStepPhoto')}
              style={{ justifyContent: 'center', paddingHorizontal: 8, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: s.mediaUrl ? theme.aiSoft : theme.surface, opacity: photoBusy === i ? 0.5 : 1 }}
            >
              <Text style={{ fontSize: 18 }}>{s.mediaUrl ? '🖼️' : '📷'}</Text>
            </Pressable>
          </View>
          {s.mediaUrl ? <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>{s.mediaUrl}</Text> : null}
        </View>
      ))}
      <Pressable onPress={() => setSteps([...steps, { text: '', timerMinutes: '' }])} style={{ alignSelf: 'flex-start', paddingVertical: 6 }}>
        <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.addStep')}</Text>
      </Pressable>

      {/* FR-1.7 tags. The library tag filter reads recipe.tags and derives its
          chips from what the loaded page contains, so until a write path
          existed the chip row could never open for a hand-written recipe. */}
      <Text style={[sectionTitle, { color: theme.text }]}>{t('recipe.tags')}</Text>
      <TagInput value={tags} onChange={setTags} suggestions={DIET_TAG_SUGGESTIONS} />

      {dietTags.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('recipe.dietTagsDetected')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {dietTags.map((d) => (
              <View key={d} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: theme.aiSoft }}>
                <Text style={{ color: theme.onAi, fontSize: 12 }}>{d}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {/* FR-1.5 private notes. */}
      <Text style={[sectionTitle, { color: theme.text }]}>{t('recipe.notes')}</Text>
      <TextInput
        value={notes}
        onChangeText={setNotes}
        placeholder={t('recipe.notesPlaceholder')}
        placeholderTextColor={theme.textSecondary}
        multiline
        style={[input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text, minHeight: 64, textAlignVertical: 'top' }]}
      />

      <Pressable onPress={() => void save()} disabled={busy} style={{ padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}>
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.saveRecipe')}</Text>}
      </Pressable>
      <Pressable onPress={() => router.push('/recipe/voice')} style={{ padding: 14, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.ai, backgroundColor: theme.aiSoft }}>
        <Text style={{ color: theme.onAi, fontWeight: '600' }}>{t('recipe.speakInstead')}</Text>
      </Pressable>
      {editId ? (
        <Pressable onPress={() => router.back()} style={{ alignItems: 'center', paddingVertical: 6 }}>
          <Text style={{ color: theme.textSecondary }}>{t('common.cancel')}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

async function SecureStoreDelete(key: string) {
  try {
    const SecureStore = await import('expo-secure-store');
    await SecureStore.deleteItemAsync(key);
  } catch { /* ignore */ }
}

const sectionTitle = { fontSize: 16, fontWeight: '700', marginTop: 10 } as const;
const input = { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 } as const;
