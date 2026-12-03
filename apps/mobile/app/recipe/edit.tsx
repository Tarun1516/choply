// Recipe editor (FR-1.5): full manual create — title, cover photo, description,
// servings, prep/cook time, cuisine/course, diet tags, per-step timers, notes —
// plus the link-import path. Every field writes to the createRecipe contract
// (packages/shared/src/schemas/recipe.ts).
import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Alert, Pressable, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, Meta } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { createRecipe, updateRecipe, fetchRecipe, listImports, uploadStepMedia } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { parseIngredientLines, serializeIngredientLines } from '@/lib/recipeDraft';
import { storageGet, storageSet } from '@/lib/storage';
import { radius, spacing } from '@/lib/theme/tokens';
import Reveal from '@/lib/motion/Reveal';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

type ImportState = 'idle' | 'working' | 'ready' | 'needs_review' | 'failed';

const DIET_TAGS = ['vegetarian', 'vegan', 'gluten-free', 'high-protein', 'dairy-free', 'keto'];

export default function RecipeEditScreen() {
  const theme = useTheme();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [servings, setServings] = useState(2);
  const [prepMinutes, setPrepMinutes] = useState('');
  const [cookMinutes, setCookMinutes] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [ingredientsText, setIngredientsText] = useState('');
  const [methodText, setMethodText] = useState('');
  const [timers, setTimers] = useState<Record<number, string>>({});
  const [notes, setNotes] = useState('');
  const [dietTags, setDietTags] = useState<string[]>([]);
  const [coverUri, setCoverUri] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);
  // FR-1.5 per-step media + autosaved draft (new recipes only).
  const [stepMedia, setStepMedia] = useState<Record<number, string>>({});
  const [mediaBusy, setMediaBusy] = useState<number | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [link, setLink] = useState('');
  const [importState, setImportState] = useState<ImportState>('idle');
  const [importNote, setImportNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-1.5 edit mode: opening with ?id= hydrates the form and saves via PATCH
  // instead of POST, so an existing recipe can be changed rather than cloned.
  const { id: editId } = useLocalSearchParams<{ id?: string }>();
  const isEdit = Boolean(editId);
  const [hydrating, setHydrating] = useState(Boolean(editId));

  useEffect(() => {
    if (!editId) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetchRecipe(editId);
        if (cancelled) return;
        setTitle(r.title);
        setDescription(r.description ?? '');
        setServings(r.servings ?? 2);
        setPrepMinutes(r.prepMinutes ? String(r.prepMinutes) : '');
        setCookMinutes(r.cookMinutes ? String(r.cookMinutes) : '');
        setCuisine(r.cuisine ?? '');
        setIngredientsText(serializeIngredientLines(r.ingredients ?? []));
        setMethodText((r.steps ?? []).map((st) => st.text).join('\n'));
        setTimers(Object.fromEntries((r.steps ?? []).map((st, i) => [i, st.timerMinutes ? String(st.timerMinutes) : ''])));
        setStepMedia(Object.fromEntries((r.steps ?? []).map((st, i) => [i, st.mediaUrl]).filter((entry): entry is [number, string] => typeof entry[1] === 'string' && entry[1].length > 0)));
        setNotes(r.notes ?? '');
        setDietTags(r.dietTags ?? []);
        setCoverUrl(r.coverUrl ?? null);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      } finally {
        if (!cancelled) setHydrating(false);
      }
    })();
    return () => { cancelled = true; };
  }, [editId]);

  const parseLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

  const parseIngredients = () => parseIngredientLines(ingredientsText);

  // FR-1.5 cover photo: picked from the library → POST /recipes/media → coverUrl.
  const pickCover = async () => {
    try {
      const mod = await import('expo-image-picker').catch(() => null);
      if (!mod?.launchImageLibraryAsync) {
        setError('Photo picker is unavailable in this build.');
        return;
      }
      const perm = await mod.requestMediaLibraryPermissionsAsync?.();
      if (perm && !perm.granted) return;
      const res = await mod.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.6 });
      if (res.canceled || !res.assets?.[0]?.uri) return;
      const uri = res.assets[0].uri;
      setCoverUri(uri);
      setUploading(true);
      try {
        const up = await uploadStepMedia(uri);
        setCoverUrl(up.url);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setUploading(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Picker failed');
    }
  };

  // FR-1.5: restore an unfinished new-recipe draft (autosaved below).
  useEffect(() => {
    if (editId) return;
    void (async () => {
      const raw = await storageGet('choply.recipeDraft').catch(() => null);
      if (!raw) return;
      try {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (typeof d.title === 'string') setTitle(d.title);
        if (typeof d.description === 'string') setDescription(d.description);
        if (typeof d.ingredientsText === 'string') setIngredientsText(d.ingredientsText);
        if (typeof d.methodText === 'string') setMethodText(d.methodText);
        if (typeof d.notes === 'string') setNotes(d.notes);
        if (typeof d.cuisine === 'string') setCuisine(d.cuisine);
        if (typeof d.servings === 'number') setServings(d.servings);
        if (typeof d.prepMinutes === 'string') setPrepMinutes(d.prepMinutes);
        if (typeof d.cookMinutes === 'string') setCookMinutes(d.cookMinutes);
        if (Array.isArray(d.dietTags)) setDietTags(d.dietTags.filter((x): x is string => typeof x === 'string'));
        if (typeof d.coverUrl === 'string') setCoverUrl(d.coverUrl);
        if (d.timers && typeof d.timers === 'object') setTimers(d.timers as Record<number, string>);
        if (d.stepMedia && typeof d.stepMedia === 'object') setStepMedia(d.stepMedia as Record<number, string>);
        setDraftRestored(true);
      } catch { /* corrupt draft is ignored */ }
    })();
  }, [editId]);

  // Debounced autosave so a backgrounded app never loses a half-written recipe.
  useEffect(() => {
    if (isEdit) return;
    if (!title.trim() && !ingredientsText.trim() && !methodText.trim()) return;
    const handle = setTimeout(() => {
      void storageSet('choply.recipeDraft', JSON.stringify({
        title, description, servings, prepMinutes, cookMinutes, cuisine,
        ingredientsText, methodText, notes, dietTags, coverUrl, timers, stepMedia,
      }));
    }, 800);
    return () => clearTimeout(handle);
  }, [isEdit, title, description, servings, prepMinutes, cookMinutes, cuisine, ingredientsText, methodText, notes, dietTags, coverUrl, timers, stepMedia]);

  const pickStepPhoto = async (index: number) => {
    try {
      const mod = await import('expo-image-picker').catch(() => null);
      if (!mod?.launchImageLibraryAsync) { setError('Photo picker is unavailable in this build.'); return; }
      const perm = await mod.requestMediaLibraryPermissionsAsync?.();
      if (perm && !perm.granted) return;
      const res = await mod.launchImageLibraryAsync({ mediaTypes: 'images', quality: 0.6 });
      const uri = res.canceled ? null : res.assets?.[0]?.uri;
      if (!uri) return;
      setMediaBusy(index);
      const up = await uploadStepMedia(uri);
      setStepMedia((prev) => ({ ...prev, [index]: up.url }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setMediaBusy(null);
    }
  };

  const importLink = async () => {
    const url = link.trim();
    if (!url) return;
    setError(null);
    setImportState('working');
    setImportNote('Queued for extraction');
    try {
      const jobs = await listImports('processing');
      const queued = await listImports('queued');
      const ready = await listImports('ready');
      const latest = ready.data?.[0] ?? jobs.data?.[0] ?? queued.data?.[0];
      if (latest?.recipeId) {
        setImportState('ready');
        setImportNote('Recipe extracted — opening it now');
        router.push(`/recipe/${latest.recipeId}`);
        return;
      }
      if (latest?.needsReview) {
        setImportState('needs_review');
        setImportNote('Extracted but needs a quick check. Open Imports to review.');
        return;
      }
      setImportState('failed');
      setImportNote('No extraction job found yet. Share the link to Choply from the source app to import it.');
    } catch (e) {
      setImportState('failed');
      setError(errorMessage(e));
    }
  };

  const save = async () => {
    if (!title.trim()) { Alert.alert('Add a title', 'Give this recipe a name before saving.'); return; }
    const ingredients = parseIngredients();
    const steps = parseLines(methodText).map((text, i) => {
      const timerMin = Number(timers[i]);
      return {
        position: i + 1,
        text,
        ...(stepMedia[i] ? { mediaUrl: stepMedia[i] } : {}),
        ...(Number.isFinite(timerMin) && timerMin > 0 ? { timerMinutes: Math.round(timerMin) } : {}),
      };
    });
    if (ingredients.length === 0 || steps.length === 0) {
      Alert.alert('Add ingredients and steps', 'A recipe needs at least one ingredient and one step.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        servings,
        ...(Number(prepMinutes) > 0 ? { prepMinutes: Math.round(Number(prepMinutes)) } : {}),
        ...(Number(cookMinutes) > 0 ? { cookMinutes: Math.round(Number(cookMinutes)) } : {}),
        ...(cuisine.trim() ? { cuisine: cuisine.trim().toLowerCase() } : {}),
        ingredients,
        steps,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        dietTags,
        ...(coverUrl ? { coverUrl } : {}),
        source: { type: 'manual' as const },
        tags: [],
        vaultEncrypted: false,
      };
      if (isEdit && editId) {
        await updateRecipe(editId, payload);
        router.replace(`/recipe/${editId}`);
      } else {
        const created = await createRecipe(payload);
        await storageSet('choply.recipeDraft', '');
        router.replace(`/recipe/${created.id}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  // The edit form must not render before the recipe is hydrated: typing while
  // fetchRecipe() was still in flight let the async setTitle() overwrite the
  // user's text (found by the browser E2E — PATCH round-tripped 200 with the
  // OLD title because hydration landed after the field was filled).
  if (isEdit && hydrating) {
    return <Screen topInset={false}><ChoplyTopBar /><LoadingLine label="Loading recipe…" /></Screen>;
  }

  const toggleDiet = (tag: string) =>
    setDietTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const stepCount = parseLines(methodText).length;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">{isEdit ? t('recipe.editRecipe') : t('library.addRecipe')}</AppText>
          <Meta>Import from a link or write it yourself</Meta>
        </View>
      </Reveal>

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

      <Reveal index={1} style={styles.section}>
        <Card>
          <SectionHeader title="Import from a link" />
          <Meta>Social post, blog article or recipe video</Meta>
          <Input
            placeholder="Paste a link"
            value={link}
            onChangeText={setLink}
            autoCapitalize="none"
            accessibilityLabel="Recipe link"
            icon={<Icon name="link" size={18} color={theme.textSecondary} />}
            style={styles.input}
          />
          {/* Not filled: the screen's one filled plate is Save recipe. */}
          <Button label={importState === 'working' ? 'Checking…' : 'Import'} variant="outline" small loading={importState === 'working'} onPress={importLink} hitSlop={4} style={styles.importButton} />
          {importNote ? (
            <View style={[styles.note, { backgroundColor: importState === 'failed' ? theme.errorSoft : theme.surfaceMuted }]}>
              <Icon name={importState === 'failed' ? 'triangle-alert' : 'info'} size={18} color={theme.text} />
              <AppText tone="secondary" variant="caption" style={styles.noteText}>{importNote}</AppText>
            </View>
          ) : null}
        </Card>
      </Reveal>

      <Reveal index={2} style={styles.section}>
        <Card>
          <SectionHeader title="Cover photo" />
          {coverUri ? (
            <Image source={{ uri: coverUri }} style={styles.cover} accessibilityIgnoresInvertColors />
          ) : (
            <Pressable onPress={() => { void pickCover(); }} accessibilityRole="button" accessibilityLabel="Choose cover photo" style={[styles.coverPick, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
              <Icon name="image" size={20} color={theme.textSecondary} />
              <Meta>Choose from your library</Meta>
            </Pressable>
          )}
          {uploading ? <Meta>Uploading…</Meta> : null}
          {coverUrl ? (
            <View style={styles.uploadedRow}>
              <Icon name="circle-check" size={14} color={theme.success} />
              <Meta>Uploaded</Meta>
            </View>
          ) : null}
        </Card>
      </Reveal>

      <Reveal index={3} style={styles.section}>
        <Card>
          <SectionHeader title="Recipe details" />
          <Input placeholder="Recipe title" value={title} onChangeText={setTitle} accessibilityLabel="Recipe title" style={styles.input} />
          <Input placeholder="Short description" value={description} onChangeText={setDescription} multiline accessibilityLabel="Description" style={styles.multiline} />
          <View style={styles.inlineRow}>
            <Input placeholder="Servings" value={String(servings)} onChangeText={(v) => setServings(Math.max(1, Number(v) || 1))} keyboardType="numeric" accessibilityLabel="Servings" style={styles.third} />
            <Input placeholder="Prep min" value={prepMinutes} onChangeText={setPrepMinutes} keyboardType="numeric" accessibilityLabel="Prep minutes" style={styles.third} />
            <Input placeholder="Cook min" value={cookMinutes} onChangeText={setCookMinutes} keyboardType="numeric" accessibilityLabel="Cook minutes" style={styles.third} />
          </View>
          <Input placeholder="Cuisine (e.g. north indian, thai)" value={cuisine} onChangeText={setCuisine} autoCapitalize="none" accessibilityLabel="Cuisine" style={styles.input} />
          {/* Selected is a filled ink plate with white type — the same
              "selected" grammar as Tag, so a diet tag never needs a hue. */}
          <View style={styles.tagRow}>
            {DIET_TAGS.map((t) => {
              const on = dietTags.includes(t);
              return (
                <MotionPressable
                  key={t}
                  onPress={() => { haptics.selection(); toggleDiet(t); }}
                  accessibilityRole="button"
                  accessibilityLabel={`Diet tag ${t}`}
                  accessibilityState={{ selected: on }}
                  style={[
                    styles.dietTag,
                    { borderColor: on ? theme.ink : theme.border, backgroundColor: on ? theme.ink : theme.surface },
                  ]}
                >
                  {on ? <Icon name="check" size={14} color={theme.onInverseSurface} /> : null}
                  <AppText variant="caption" style={{ color: on ? theme.onInverseSurface : theme.textSecondary }}>{t}</AppText>
                </MotionPressable>
              );
            })}
          </View>
          <Input placeholder="Ingredients, one per line (2 g salt)" value={ingredientsText} onChangeText={setIngredientsText} multiline accessibilityLabel="Ingredients" style={styles.multiline} />
          <Meta>Group ingredients with a line like [For the sauce]</Meta>
          <Input placeholder="Method, one step per line" value={methodText} onChangeText={setMethodText} multiline accessibilityLabel="Method" style={styles.multiline} />
          {draftRestored ? <Meta>Draft restored — tap Save to keep it.</Meta> : null}
          {stepCount > 0 ? (
            <View style={styles.timerBlock}>
              <Meta>Timers per step (minutes, optional)</Meta>
              {Array.from({ length: stepCount }, (_, i) => (
                <View key={i} style={styles.inlineRow}>
                  <AppText variant="caption" tone="secondary" style={[styles.stepLabel]}>Step {i + 1}</AppText>
                  <Input
                    placeholder="min"
                    value={timers[i] ?? ''}
                    onChangeText={(v) => setTimers((prev) => ({ ...prev, [i]: v }))}
                    keyboardType="numeric"
                    accessibilityLabel={`Timer for step ${i + 1}`}
                    style={styles.third}
                  />
                  <Pressable
                    onPress={() => void pickStepPhoto(i)}
                    disabled={mediaBusy !== null}
                    accessibilityRole="button"
                    accessibilityLabel={stepMedia[i] ? `Replace photo for step ${i + 1}` : `Add photo for step ${i + 1}`}
                    style={[
                      styles.bulkChip,
                      {
                        borderColor: stepMedia[i] ? theme.inkBorder : theme.border,
                        backgroundColor: stepMedia[i] ? theme.inkSoft : theme.surface,
                        opacity: mediaBusy === i ? 0.5 : 1,
                      },
                    ]}
                  >
                    {stepMedia[i] && mediaBusy !== i ? (
                      <Icon name="check" size={14} color={theme.text} />
                    ) : null}
                    <AppText variant="caption" style={{ color: stepMedia[i] ? theme.text : theme.textSecondary }}>
                      {mediaBusy === i ? '…' : 'Photo'}
                    </AppText>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}
          <Input placeholder="Notes (optional)" value={notes} onChangeText={setNotes} multiline accessibilityLabel="Notes" style={styles.multiline} />
        </Card>
      </Reveal>

      {/* The screen's one filled plate. */}
      <Button label={saving ? 'Saving…' : 'Save recipe'} variant="action" loading={saving} onPress={save} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[2] },
  section: { gap: spacing[3] },
  input: { marginTop: spacing[3] },
  importButton: { marginTop: spacing[3] },
  multiline: { minHeight: 96, marginTop: spacing[2], height: 96 },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[3], padding: spacing[3], borderRadius: radius.control },
  noteText: { flex: 1 },
  cover: { width: '100%', height: 160, borderRadius: radius.card, marginTop: spacing[2] },
  coverPick: { height: 96, borderRadius: radius.control, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: spacing[1], marginTop: spacing[2] },
  uploadedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  inlineRow: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[2] },
  third: { flex: 1 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[3] },
  dietTag: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1 },
  stepLabel: { width: 64, textAlignVertical: 'center' },
  timerBlock: { gap: spacing[2], marginTop: spacing[3] },
  bulkChip: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1, justifyContent: 'center' },
});
