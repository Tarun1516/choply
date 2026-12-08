// Recipe editor (FR-1.5): full manual create — title, cover photo, description,
// servings, prep/cook time, cuisine/course, diet tags, per-step timers, notes —
// plus the link-import path. Every field writes to the createRecipe contract
// (packages/shared/src/schemas/recipe.ts).
import React, { useEffect, useState } from 'react';
import { View, StyleSheet, Alert, Pressable, Image, Modal, KeyboardAvoidingView, Platform, TextInput } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, Meta, IconButton } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { createRecipe, updateRecipe, fetchRecipe, listImports, uploadStepMedia, createChat, sendChatMessage } from '@/lib/endpoints';
import { readChatStream, type ChatProposal } from '@/lib/chatStream';
import { errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t, translateLiteral, useAppLanguage } from '@/lib/i18n';

import {
  ingredientsFromRows,
  makeIngredientRow,
  parseIngredientLines,
  rowsFromIngredients,
  type IngredientRow,
} from '@/lib/recipeDraft';
import { storageGet, storageSet } from '@/lib/storage';
import { radius, spacing } from '@/lib/theme/tokens';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import Reveal from '@/lib/motion/Reveal';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

type ImportState = 'idle' | 'working' | 'ready' | 'needs_review' | 'failed';

const DIET_TAGS = ['vegetarian', 'vegan', 'gluten-free', 'high-protein', 'dairy-free', 'keto'];

export default function RecipeEditScreen() {
  const theme = useTheme();
  const locale = useAppLanguage();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [servings, setServings] = useState(2);
  const [prepMinutes, setPrepMinutes] = useState('');
  const [cookMinutes, setCookMinutes] = useState('');
  const [cuisine, setCuisine] = useState('');
  // Ingredients are a LIST, not a paragraph: one row per ingredient, with
  // the name and the amount in their own fields. The old single textarea
  // made "2 g salt" indistinguishable from "salt" once it was saved.
  const [ingredients, setIngredients] = useState<IngredientRow[]>([makeIngredientRow()]);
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
  // The AI sheet: paste a recipe, Choply writes the ingredient list.
  const [aiOpen, setAiOpen] = useState(false);
  const [aiText, setAiText] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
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
        const rows = rowsFromIngredients(r.ingredients ?? []);
        setIngredients(rows.length ? rows : [makeIngredientRow()]);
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

  const parseIngredients = () => ingredientsFromRows(ingredients);

  // ── Ingredient rows ──────────────────────────────────────────────────────
  const updateIngredient = (id: string, patch: Partial<IngredientRow>) => {
    setIngredients((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addIngredient = () => {
    haptics.selection();
    setIngredients((prev) => [...prev, makeIngredientRow()]);
  };

  const removeIngredient = (id: string) => {
    setIngredients((prev) => {
      const next = prev.filter((row) => row.id !== id);
      return next.length ? next : [makeIngredientRow()];
    });
  };

  /**
   * The AI ingredient sheet.
   *
   * The cook pastes a recipe (from a chat, a website, a photo of a cookbook)
   * and the agent transcribes it into the ingredient rows — name and amount
   * kept apart, exactly as written. The server runs the extraction with a
   * no-invention prompt, so a quantity is never guessed.
   */
  const extractWithAi = async () => {
    const text = aiText.trim();
    if (!text || aiBusy) return;
    setAiBusy(true);
    setAiError(null);
    try {
      const chat = await createChat('Recipe ingredient extraction');
      const res = await sendChatMessage(
        chat.id,
        `EXTRACT_RECIPE: Extract this recipe into ingredients and steps.\n\n${text}`,
      );
      const captured: { proposal: ChatProposal | null } = { proposal: null };
      const result = await readChatStream(res, {
        onProposal: (proposal) => { captured.proposal = proposal; },
      });
      if (result.error) throw new Error(result.error);
      const draft = captured.proposal?.recipe;
      const list = draft?.ingredients ?? [];
      if (!list.length) {
        setAiError(translateLiteral('Choply could not turn that into a recipe. Paste the ingredients as plain lines instead.'));
        return;
      }
      const rows = list.map((ing) =>
        makeIngredientRow({
          name: ing.name ?? '',
          quantity: ing.quantity != null ? String(ing.quantity) : '',
          unit: ing.unit ?? '',
        }),
      );
      setIngredients(rows);
      if (draft?.title && !title.trim()) setTitle(draft.title);
      if (draft?.steps?.length && !methodText.trim()) {
        setMethodText(draft.steps.map((step) => step.text).join('\n'));
      }
      if (draft?.servings) setServings(draft.servings);
      setAiText('');
      setAiOpen(false);
      haptics.impact();
    } catch (e) {
      setAiError(errorMessage(e));
    } finally {
      setAiBusy(false);
    }
  };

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
        if (Array.isArray(d.ingredients)) {
          const rows = (d.ingredients as Array<{ name?: string; quantity?: string; unit?: string }>)
            .filter((row) => row && typeof row.name === 'string')
            .map((row) => makeIngredientRow({ name: row.name ?? '', quantity: row.quantity ?? '', unit: row.unit ?? '' }));
          if (rows.length) setIngredients(rows);
        } else if (typeof d.ingredientsText === 'string') {
          // A draft written by an older build kept the ingredients as one
          // paragraph — migrate it into rows rather than losing it.
          const legacy = parseIngredientLines(d.ingredientsText).map((line) => makeIngredientRow({ name: line.name }));
          if (legacy.length) setIngredients(legacy);
        }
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
    if (!title.trim() && !ingredients.some((row) => row.name.trim()) && !methodText.trim()) return;
    const handle = setTimeout(() => {
      void storageSet('choply.recipeDraft', JSON.stringify({
        title, description, servings, prepMinutes, cookMinutes, cuisine,
        ingredients: ingredients.map((row) => ({ name: row.name, quantity: row.quantity, unit: row.unit })),
        methodText, notes, dietTags, coverUrl, timers, stepMedia,
      }));
    }, 800);
    return () => clearTimeout(handle);
  }, [isEdit, title, description, servings, prepMinutes, cookMinutes, cuisine, ingredients, methodText, notes, dietTags, coverUrl, timers, stepMedia]);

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
    if (!title.trim()) { Alert.alert(translateLiteral('Add a title'), translateLiteral('Give this recipe a name before saving.')); return; }
    const ingredientsPayload = parseIngredients();
    const steps = parseLines(methodText).map((text, i) => {
      const timerMin = Number(timers[i]);
      return {
        position: i + 1,
        text,
        ...(stepMedia[i] ? { mediaUrl: stepMedia[i] } : {}),
        ...(Number.isFinite(timerMin) && timerMin > 0 ? { timerMinutes: Math.round(timerMin) } : {}),
      };
    });
    if (ingredientsPayload.length === 0 || steps.length === 0) {
      Alert.alert(translateLiteral('Add ingredients and steps'), translateLiteral('A recipe needs at least one ingredient and one step.'));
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
        ingredients: ingredientsPayload,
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
    <View style={styles.root}>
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
          {coverUri || coverUrl ? (
            <>
              <Image
                source={{ uri: coverUri ?? coverUrl ?? undefined }}
                style={styles.cover}
                accessibilityIgnoresInvertColors
                accessibilityLabel="Recipe cover photo"
              />
              <Button
                label="Choose cover photo"
                variant="outline"
                small
                inline
                hitSlop={4}
                onPress={() => { void pickCover(); }}
                style={styles.coverReplace}
              />
            </>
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
          {/* Ingredients — one row per ingredient. The name and the amount are
              separate fields, and the "+" row keeps adding without leaving
              the screen. */}
          <SectionHeader title="Ingredients" />
          <View style={styles.ingredientList}>
            {ingredients.map((row) => (
              <View key={row.id} style={styles.ingredientRow}>
                <Input
                  placeholder="Ingredient name"
                  value={row.name}
                  onChangeText={(v) => updateIngredient(row.id, { name: v })}
                  accessibilityLabel="Ingredient name"
                  style={styles.ingredientName}
                />
                <Input
                  placeholder="Qty"
                  value={row.quantity}
                  onChangeText={(v) => updateIngredient(row.id, { quantity: v })}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Quantity (e.g. 2, 1/2)"
                  style={styles.ingredientQty}
                />
                <Input
                  placeholder="Unit"
                  value={row.unit}
                  onChangeText={(v) => updateIngredient(row.id, { unit: v })}
                  accessibilityLabel="Unit (g, cup, tbsp)"
                  style={styles.ingredientUnit}
                />
                <IconButton
                  name="x"
                  label="Remove ingredient"
                  onPress={() => removeIngredient(row.id)}
                />
              </View>
            ))}
          </View>
          <Button
            label="+ Add ingredient"
            variant="outline"
            small
            inline
            hitSlop={4}
            onPress={addIngredient}
            icon={<Icon name="plus" size={14} color={theme.textSecondary} />}
            style={styles.addIngredient}
          />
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

    {/* The AI button: small, bottom right, out of the way of the form. It
        opens a sheet where the cook pastes a recipe and Choply writes the
        ingredient list for them. */}
    {(
      <MotionPressable
        onPress={() => { haptics.impact(); setAiOpen(true); setAiError(null); }}
        accessibilityRole="button"
        accessibilityLabel="Extract with Choply"
        style={[
          styles.aiFab,
          { backgroundColor: theme.ai, shadowColor: theme.shadow },
          elevation(3, theme, theme.mode),
        ]}
      >
        <Icon name="sparkles" size={22} color={theme.onAi} />
      </MotionPressable>
    )}

    <Modal
      visible={aiOpen}
      transparent
      animationType="slide"
      onRequestClose={() => setAiOpen(false)}
    >
      <KeyboardAvoidingView
        style={styles.modalRoot}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.modalScrim} onPress={() => setAiOpen(false)} accessibilityLabel="Close" />
        <View style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.sheetHead}>
            <View style={[styles.sheetGlyph, { backgroundColor: theme.aiSoft }]}>
              <Icon name="sparkles" size={18} color={theme.ai} />
            </View>
            <View style={styles.sheetCopy}>
              <AppText variant="titleMedium">{translateLiteral('Paste your recipe here')}</AppText>
              <Meta>{translateLiteral('Paste the recipe text — Choply reads the ingredients and quantities for you.')}</Meta>
            </View>
          </View>
          <TextInput
            value={aiText}
            onChangeText={setAiText}
            multiline
            placeholder={translateLiteral('Paste your recipe here')}
            placeholderTextColor={theme.textSecondary}
            accessibilityLabel={translateLiteral('Paste your recipe here')}
            style={[
              styles.pasteField,
              { borderColor: theme.border, backgroundColor: theme.surfaceMuted, color: theme.text },
              locale === 'ta' ? { fontFamily: fontFamily.tamil } : null,
            ]}
          />
          {aiError ? (
            <View style={[styles.aiError, { backgroundColor: theme.errorSoft }]}>
              <Icon name="triangle-alert" size={16} color={theme.error} />
              <AppText variant="caption" style={styles.aiErrorText}>{aiError}</AppText>
            </View>
          ) : null}
          <View style={styles.sheetActions}>
            <Button label="Cancel" variant="quiet" small hitSlop={4} onPress={() => setAiOpen(false)} />
            <Button
              label={aiBusy ? translateLiteral('Choply is reading your recipe…') : translateLiteral('Extract with Choply')}
              variant="ai"
              small
              loading={aiBusy}
              disabled={aiBusy || !aiText.trim()}
              onPress={() => void extractWithAi()}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  heading: { gap: spacing[2] },
  section: { gap: spacing[3] },
  input: { marginTop: spacing[3] },
  importButton: { marginTop: spacing[3] },
  multiline: { minHeight: 96, marginTop: spacing[2], height: 96 },
  note: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginTop: spacing[3], padding: spacing[3], borderRadius: radius.control },
  noteText: { flex: 1 },
  cover: { width: '100%', height: 160, borderRadius: radius.card, marginTop: spacing[2] },
  coverReplace: { marginTop: spacing[2], alignSelf: 'flex-start' },
  coverPick: { height: 96, borderRadius: radius.control, borderWidth: 1, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: spacing[1], marginTop: spacing[2] },
  uploadedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  // One ingredient = one row: the name takes the room, the amount and the
  // unit sit next to it, and the remove control ends the row.
  ingredientList: { gap: spacing[2], marginTop: spacing[3] },
  ingredientRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  ingredientName: { flex: 1.6 },
  ingredientQty: { flex: 0.8 },
  ingredientUnit: { flex: 0.8 },
  addIngredient: { marginTop: spacing[3], alignSelf: 'flex-start' },
  aiFab: {
    position: 'absolute', right: spacing[5], bottom: 104,
    width: 52, height: 52, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  modalScrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(20, 10, 8, 0.48)' },
  sheet: { padding: spacing[5], gap: spacing[3], borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1 },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  sheetGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  sheetCopy: { flex: 1, gap: spacing[1] },
  pasteField: {
    minHeight: 160, borderRadius: radius.control, borderWidth: 1,
    padding: spacing[3], textAlignVertical: 'top', ...typeScale.body,
  },
  aiError: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[2], padding: spacing[3], borderRadius: radius.control },
  aiErrorText: { flex: 1 },
  sheetActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: spacing[3] },
  inlineRow: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[2] },
  third: { flex: 1 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[3] },
  dietTag: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1 },
  stepLabel: { width: 64, textAlignVertical: 'center' },
  timerBlock: { gap: spacing[2], marginTop: spacing[3] },
  bulkChip: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1, justifyContent: 'center' },
});
