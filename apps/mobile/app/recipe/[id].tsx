import React, { useCallback, useState } from 'react';
import { View, StyleSheet, Alert, Pressable } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, StatusPill, Meta, IconButton } from '@/components/ui';
import { useAudioPlayer } from 'expo-audio';
import { fetchRecipe, addRecipeToPantry, scaleRecipe, predictServings, requestVoicePlayback, resolveApiUrl, deleteRecipe, type RecipeDetail } from '@/lib/endpoints';
import { useEndpoint, useOfflineEndpoint, errorMessage } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import OfflineBanner from '@/components/OfflineBanner';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { useUnits } from '@/lib/useUnits';
import { useLocalizedIngredientName } from '@/lib/ingredientNames';

export default function RecipeDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [servings, setServings] = useState(2);
  const [actionError, setActionError] = useState<string | null>(null);
  const [scaleNotes, setScaleNotes] = useState<string[]>([]);
  const [scaleBatches, setScaleBatches] = useState<number | null>(null);
  // FR-1.6: transcript review + audio playback for voice-created recipes.
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<string | null>(null);
  const load = useCallback(() => fetchRecipe(id), [id]);
  // FR-1.8: a saved recipe stays readable in the kitchen with no signal.
  const { data: recipe, loading, error, retry, stale, cachedAt } = useOfflineEndpoint<RecipeDetail>(`recipe:${id}`, load, [id]);
  const { system, display } = useUnits();

  if (loading) return <Screen><ChoplyTopBar /><LoadingLine label="Loading recipe…" /></Screen>;
  if (error || !recipe || !id) {
    return <Screen><ChoplyTopBar /><LoadError message={error ?? 'Recipe not found'} onRetry={retry} /></Screen>;
  }

  const addToPantry = async () => {
    try {
      setActionError(null);
      await addRecipeToPantry({ recipeId: id, servings });
      Alert.alert('Added to pantry', 'Recipe ingredients were added to your pantry.');
      router.push('/(tabs)/pantry');
    } catch (e) { setActionError(errorMessage(e)); }
  };

  // FR-10.2: unit-aware scaling via the server engine (rounding + pan/time
  // notes); falls back to the local scale when offline.
  const applyScale = async (target: number) => {
    setServings(target);
    try {
      setActionError(null);
      const res = await scaleRecipe(id, target);
      setScaleNotes(res.notes ?? []);
      // FR-10.3 bulk-scale advice: a number of batches, stringified here —
      // never rely on join() coercing a number into the notes list.
      setScaleBatches(res.batches != null ? res.batches : null);
    } catch {
      setScaleNotes([]);
    }
  };

  // FR-1.6: request a signed playback URL for the attached voice note.
  const playVoiceNote = async (noteId: string) => {
    try {
      setPlaybackError(null);
      const vp = await requestVoicePlayback(noteId);
      const url = (vp as { url?: string }).url;
      if (url) setPlaybackUrl(resolveApiUrl(url));
      setPlaybackError(null);
    } catch (e) { setPlaybackError(e instanceof Error ? e.message : 'Playback unavailable'); }
  };

  // FR-10.1: serving prediction ("2 omelets → serves 2").
  const predict = async () => {
    try {
      setActionError(null);
      const res = await predictServings(id);
      const serves = (res as { serves?: number | string }).serves;
      setPrediction(serves != null ? `Serves about ${serves}` : 'Prediction unavailable');
    } catch (e) { setActionError(errorMessage(e)); }
  };

  const scale = servings / (recipe.servings || 2);
  const total = (recipe.prepMinutes || 0) + (recipe.cookMinutes || 0);

  // FR-2.6: hand the discovery chat a seeded prompt about this recipe.
  // /ai/chat/[id] reads `seedAsk` + `contextRecipeId`; the AI tab creates the
  // chat row and forwards them, so we route there with the seed attached.
  const findSimilar = useCallback(() => {
    router.push({
      pathname: '/(tabs)/ai',
      params: { seedAsk: `Find recipes similar to "${recipe.title}"`, contextRecipeId: recipe.id },
    });
  }, [recipe.title, recipe.id]);

  // FR-1.5: delete the recipe (soft delete server-side) then leave the screen.
  const doDelete = useCallback(() => {
    Alert.alert(t('recipe.deleteTitle'), t('recipe.deleteBody', { title: recipe.title }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteRecipe(recipe.id);
            router.replace('/(tabs)/library');
          } catch (e) { Alert.alert(t('recipe.couldNotDelete'), errorMessage(e)); }
        },
      },
    ]);
  }, [recipe.id, recipe.title]);

  return (
    <Screen>
      <ChoplyTopBar />
      {stale ? <View style={{ paddingHorizontal: 16, paddingTop: 8 }}><OfflineBanner cachedAt={cachedAt} onRetry={retry} /></View> : null}

      <View style={styles.heading}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ flex: 1, gap: 12 }}>
            <AppText variant="display">{recipe.title}</AppText>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton name="share" label={t('recipe.shareRecipe')} onPress={() => router.push({ pathname: '/recipe/share', params: { id: recipe.id } })} />
            {/* FR-1.5 — edit an existing recipe (the editor already handles updates). */}
            <IconButton name="sliders-horizontal" label={t('recipe.editRecipe')} onPress={() => router.push({ pathname: '/recipe/edit', params: { id: recipe.id } })} />
            {/* FR-2.6 — discovery: find recipes similar to this one. */}
            <IconButton name="search" label={t('recipe.findSimilar')} onPress={findSimilar} />
          </View>
        </View>
        <View style={styles.metaRow}>
          {recipe.cuisine ? <StatusPill icon="soup" label={recipe.cuisine} tone="neutral" /> : null}
          <Meta tabular>{total ? `${total} min` : 'Time not set'}</Meta>
          <Meta tabular>{servings} servings</Meta>
          {prediction ? <StatusPill icon="users" label={prediction} tone="ai" /> : null}
        </View>
        {recipe.description ? <AppText variant="body" tone="secondary">{recipe.description}</AppText> : null}
        {!prediction ? (
          <Button label="How many does this serve?" variant="quiet" small onPress={predict} />
        ) : null}
      </View>

      <Card>
        <SectionHeader title="Servings" />
        <View style={styles.scalerRow}>
          {[1, 2, 4, 6].map((s) => (
            <Tag key={s} label={`${s}`} selected={servings === s} onPress={() => { void applyScale(s); }} />
          ))}
          <View style={styles.scalerNote}>
            <Meta tabular>Quantities adjust with servings</Meta>
          </View>
        </View>
        {scaleBatches != null ? <Meta tabular>{`Cook in ${scaleBatches} batches`}</Meta> : null}
        {scaleNotes.length > 0 ? (
          <View style={{ gap: 4, marginTop: 8 }}>
            {scaleNotes.map((n, i) => <Meta key={i}>{n}</Meta>)}
          </View>
        ) : null}
      </Card>

      {actionError ? <LoadError message={actionError} onRetry={addToPantry} /> : null}

      <Button
        label="Start Cooking Partner"
        variant="support"
        icon={<Icon name="play" size={18} color={theme.onPrimary} />}
        onPress={() => router.push({ pathname: '/partner/setup', params: { recipeId: recipe.id } })}
      />

      <View style={styles.section}>
        <SectionHeader title="Ingredients" />
        <Card padded={false}>
          {(recipe.ingredients || []).map((ing, i) => {
            const disp = ing.quantity ? display(ing.quantity * scale, ing.unit) : null;
            return (
              <View key={i} style={[styles.ingredientRow, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}>
                <AppText style={[styles.qty, { color: theme.text }]}>
                  {disp ? `${disp.value}${disp.unit ? ` ${disp.unit}` : ''}` : 'to taste'}
                </AppText>
                <LocalizedIngredient id={ing.ingredientId} fallback={ing.name} />
              </View>
            );
          })}
        </Card>
      </View>

      {playbackUrl ? <VoiceNotePlayer url={playbackUrl} /> : null}
      {(recipe.voiceNotes ?? []).length > 0 ? (
        <View style={styles.section}>
          <SectionHeader title="Voice note" />
          <Card padded={false}>
            {(recipe.voiceNotes ?? []).map((vn) => (
              <View key={vn.id} style={[styles.ingredientRow, { gap: 12 }]}>
                <View style={{ flex: 1, gap: 6 }}>
                  <AppText variant="body" style={{ color: theme.text }}>
                    {vn.transcript ? `Transcript: ${vn.transcript}` : 'Transcript pending'}
                  </AppText>
                  {vn.locale ? <Meta>Locale: {vn.locale}</Meta> : null}
                  {playbackError ? <Meta>{playbackError}</Meta> : null}
                </View>
                <Button
                  label={playbackUrl ? 'Playing…' : 'Play'}
                  variant="quiet"
                  small
                  disabled={playbackUrl != null}
                  onPress={() => { void playVoiceNote(vn.id); }}
                />
              </View>
            ))}
          </Card>
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionHeader title="Method" />
        <Card padded={false}>
          {(recipe.steps || []).map((s) => (
            <View key={s.position} style={[styles.stepRow, s.position > 1 && { borderTopWidth: 1, borderTopColor: theme.border }]}>
              <View style={[styles.stepNum, { backgroundColor: theme.ink }]}>
                <AppText variant="captionStrong" style={{ color: theme.onInverseSurface }}>{s.position}</AppText>
              </View>
              <AppText variant="body" style={styles.stepText}>{s.text}</AppText>
            </View>
          ))}
        </Card>
      </View>

      <View style={styles.actions}>
        <Button label="Schedule" variant="ink" onPress={() => router.push('/(tabs)/calendar')} style={styles.action} />
        <Pressable onPress={doDelete} accessibilityRole="button" accessibilityLabel={t('recipe.deleteRecipe')} style={{ alignSelf: 'center', paddingVertical: 12 }}>
          <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('recipe.deleteRecipe')}</AppText>
        </Pressable>
        <Button label="Add to pantry" variant="outline" onPress={addToPantry} style={styles.action} />
      </View>
    </Screen>
  );
}

/** FR-9.3 acceptance: an English-authored recipe renders प्याज़ under a Hindi
 *  UI — each ingredient line resolves its canonical id against the synced
 *  ingredient_names table, falling back to the authored name offline. */
function LocalizedIngredient({ id, fallback }: { id?: string | null; fallback: string }) {
  const name = useLocalizedIngredientName({ ingredientId: id, name: fallback });
  return <AppText variant="body" style={styles.ingredientName}>{name}</AppText>;
}

/** Hooks-safe audio playback: expo-audio exposes playback only through the
 *  useAudioPlayer hook, so each requested URL mounts a dedicated player child
 *  that starts playing on mount. */
function VoiceNotePlayer({ url }: { url: string }) {
  const player = useAudioPlayer(url);
  React.useEffect(() => {
    try { player.play(); } catch { /* already playing or released */ }
  }, [player, url]);
  return null;
}

const styles = StyleSheet.create({
  heading: { gap: 12 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  scalerRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  scalerNote: { flexBasis: '100%' },
  section: { gap: 12 },
  ingredientRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 16 },
  qty: { width: 88, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  ingredientName: { flex: 1 },
  stepRow: { flexDirection: 'row', gap: 12, paddingVertical: 14, paddingHorizontal: 16 },
  stepNum: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepText: { flex: 1, paddingTop: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1 },
});
