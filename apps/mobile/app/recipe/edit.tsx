// Recipe editor (FR-1.5): full manual create — title, cover photo, description,
// servings, prep/cook time, cuisine/course, diet tags, per-step timers, notes —
// plus the link-import path. Every field writes to the createRecipe contract
// (packages/shared/src/schemas/recipe.ts).
import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Alert, ScrollView, Pressable, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, Meta } from '@/components/ui';
import { LoadError } from '@/components/LoadError';
import { createRecipe, updateRecipe, fetchRecipe, listImports, uploadStepMedia } from '@/lib/endpoints';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { radius, spacing } from '@/lib/theme/tokens';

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
        setIngredientsText((r.ingredients ?? []).map((i) => [i.name, i.quantity != null ? `${i.quantity}${i.unit ? ` ${i.unit}` : ''}` : null].filter(Boolean).join(' — ')).join('\n'));
        setMethodText((r.steps ?? []).map((st) => st.text).join('\n'));
        setTimers(Object.fromEntries((r.steps ?? []).map((st, i) => [i, st.timerMinutes ? String(st.timerMinutes) : ''])));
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
    const ingredients = parseLines(ingredientsText).map((name) => ({ name }));
    const steps = parseLines(methodText).map((text, i) => {
      const timerMin = Number(timers[i]);
      return {
        position: i + 1,
        text,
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
        router.replace(`/recipe/${created.id}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const toggleDiet = (tag: string) =>
    setDietTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  const stepCount = parseLines(methodText).length;

  return (
    <Screen>
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">{isEdit ? t('recipe.editRecipe') : t('library.addRecipe')}</AppText>
        <Meta>Import from a link or write it yourself</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={() => setError(null)} /> : null}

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
        <Button label={importState === 'working' ? 'Checking…' : 'Import'} variant="ink" small loading={importState === 'working'} onPress={importLink} />
        {importNote ? (
          <View style={[styles.note, { backgroundColor: importState === 'failed' ? theme.errorSoft : theme.surfaceMuted }]}>
            <Icon name={importState === 'failed' ? 'triangle-alert' : 'info'} size={16} color={importState === 'failed' ? theme.error : theme.textSecondary} />
            <AppText tone="secondary" variant="caption">{importNote}</AppText>
          </View>
        ) : null}
      </Card>

      <Card>
        <SectionHeader title="Cover photo" />
        {coverUri ? (
          <Image source={{ uri: coverUri }} style={styles.cover} accessibilityIgnoresInvertColors />
        ) : (
          <Pressable onPress={() => { void pickCover(); }} accessibilityRole="button" accessibilityLabel="Choose cover photo" style={[styles.coverPick, { borderColor: theme.border }]}>
            <Icon name="image" size={22} color={theme.textSecondary} />
            <Meta>Choose from your library</Meta>
          </Pressable>
        )}
        {uploading ? <Meta>Uploading…</Meta> : null}
        {coverUrl ? <Meta>Uploaded ✓</Meta> : null}
      </Card>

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
        <View style={styles.tagRow}>
          {DIET_TAGS.map((t) => (
            <Pressable
              key={t}
              onPress={() => toggleDiet(t)}
              accessibilityRole="button"
              accessibilityLabel={`Diet tag ${t}`}
              accessibilityState={{ selected: dietTags.includes(t) }}
              style={[styles.dietTag, { borderColor: dietTags.includes(t) ? theme.primary : theme.border, backgroundColor: dietTags.includes(t) ? theme.primarySoft : theme.surface }]}
            >
              <AppText variant="caption" style={{ color: dietTags.includes(t) ? theme.primary : theme.textSecondary }}>{t}</AppText>
            </Pressable>
          ))}
        </View>
        <Input placeholder="Ingredients, one per line (2 g salt)" value={ingredientsText} onChangeText={setIngredientsText} multiline accessibilityLabel="Ingredients" style={styles.multiline} />
        <Input placeholder="Method, one step per line" value={methodText} onChangeText={setMethodText} multiline accessibilityLabel="Method" style={styles.multiline} />
        {stepCount > 0 ? (
          <View style={{ gap: 8, marginTop: 8 }}>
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
              </View>
            ))}
          </View>
        ) : null}
        <Input placeholder="Notes (optional)" value={notes} onChangeText={setNotes} multiline accessibilityLabel="Notes" style={styles.multiline} />
      </Card>

      <Button label={saving ? 'Saving…' : 'Save recipe'} variant="action" loading={saving} onPress={save} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  input: { marginTop: 12 },
  multiline: { minHeight: 96, marginTop: 8, height: 96 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, padding: 10, borderRadius: radius.sm },
  cover: { width: '100%', height: 160, borderRadius: radius.card, marginTop: 8 },
  coverPick: { height: 96, borderRadius: radius.card, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 8 },
  inlineRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  third: { flex: 1 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  dietTag: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  stepLabel: { width: 64, textAlignVertical: 'center' },
});
