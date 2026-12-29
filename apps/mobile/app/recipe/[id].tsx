// Recipe detail — "Paper & Ink".
//
// The photo hero is the one place colour could hide; it does not. The cover
// image carries a bottom-up scrim and the title in Fraunces, exactly as before,
// and everything under it is a ledger: quantity in a quiet chip, name, unit;
// steps numbered in a filled ink disc; meta as icon + label pairs. One filled
// plate on the screen (Start Cooking Partner) — every other control is a paper
// plate with a hairline or a rule.
import { metricHint } from '@uneats/shared';
import React, { useCallback, useState } from 'react';
import { View, StyleSheet, Alert, Pressable, Image } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import PlanMealSheet, { type SlotKey } from '@/components/calendar/PlanMealSheet';
import { isoDay } from '@/lib/calendarView';
import Button from '@/components/Button';
import FolderSheet, { type FolderMode } from '@/components/FolderSheet';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, StatusPill, Meta } from '@/components/ui';
import { useAudioPlayer } from 'expo-audio';
import { fetchRecipe, addRecipeToPantry, scaleRecipe, predictServings, requestVoicePlayback, resolveApiUrl, deleteRecipe, listCollections, type RecipeDetail } from '@/lib/endpoints';
import { isVaultEncrypted, withVaultDecrypted, type VaultReadFailure } from '@/lib/vaultRead';
import { useOfflineEndpoint, errorMessage } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import OfflineBanner from '@/components/OfflineBanner';
import UnitIcon from '@/components/UnitIcon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import { t, translateLiteral } from '@/lib/i18n';
import { useUnits } from '@/lib/useUnits';
import { useLocalizedIngredientName } from '@/lib/ingredientNames';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';

export default function RecipeDetailScreen() {
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [servings, setServings] = useState(2);
  const [actionError, setActionError] = useState<string | null>(null);
  // "Add to calendar": the plan sheet, with this recipe already chosen.
  const [planSlot, setPlanSlot] = useState<SlotKey | null>(null);
  const [booked, setBooked] = useState<string | null>(null);
  const [scaleNotes, setScaleNotes] = useState<string[]>([]);
  const [scaleBatches, setScaleBatches] = useState<number | null>(null);
  // FR-1.6: transcript review + audio playback for voice-created recipes.
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<string | null>(null);
  // Folders: the ones that hold this recipe, and the move/copy sheet.
  const [filing, setFiling] = useState<FolderMode | null>(null);
  const [folderNames, setFolderNames] = useState<string[] | null>(null);
  const [filedNote, setFiledNote] = useState<string | null>(null);
  // Vault read path (docs/10 §2.2): a sealed recipe arrives as ciphertext + the
  // caller's RCK envelope; only the device DEK can turn it into content.
  // Previously every vault recipe rendered as an empty shell — the decrypt
  // helper existed but no screen called it. Failures map to an actionable
  // locked state (recover via phrase) instead of a silent blank recipe.
  const [vaultLock, setVaultLock] = useState<VaultReadFailure | null>(null);
  const load = useCallback(async (): Promise<RecipeDetail> => {
    const raw = await fetchRecipe(id);
    if (!isVaultEncrypted(raw)) {
      setVaultLock(null);
      return raw;
    }
    const [{ api }, secureStore] = await Promise.all([import('@/lib/client'), import('expo-secure-store')]);
    const { recipe: merged, vault } = await withVaultDecrypted(raw, { api, secureStore });
    setVaultLock(vault && !vault.ok ? vault.reason : null);
    return merged;
  }, [id]);
  // FR-1.8: a saved recipe stays readable in the kitchen with no signal.
  const { data: recipe, loading, error, retry, stale, cachedAt } = useOfflineEndpoint<RecipeDetail>(`recipe:${id}`, load, [id]);
  const { display } = useUnits();

  const loadFolders = useCallback(() => {
    listCollections(id).then(
      (r) => setFolderNames(r.data.filter((f) => f.contains).map((f) => f.name)),
      () => setFolderNames(null),
    );
  }, [id]);
  React.useEffect(() => { loadFolders(); }, [loadFolders]);

  // FR-2.6: hand the discovery chat a seeded prompt about this recipe.
  // /ai/chat/[id] reads `seedAsk` + `contextRecipeId`; the AI tab creates the
  // chat row and forwards them, so we route there with the seed attached.
  // Hooks must run before the loading/error returns below: returning early
  // changes the hook count between renders ("Rendered more hooks than during
  // the previous render") and crashed recipe detail on first open.
  const findSimilar = useCallback(() => {
    if (!recipe) return;
    router.push({
      pathname: '/(tabs)/ai',
      params: { seedAsk: `Find recipes similar to "${recipe.title}"`, contextRecipeId: recipe.id },
    });
  }, [recipe]);

  // FR-1.5: delete the recipe (soft delete server-side) then leave the screen.
  const doDelete = useCallback(() => {
    if (!recipe) return;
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
  }, [recipe]);

  if (loading) return <Screen topInset={false}><UneatsTopBar /><LoadingLine label="Loading recipe…" /></Screen>;
  if (error || !recipe || !id) {
    return <Screen topInset={false}><UneatsTopBar /><LoadError message={error ?? 'Recipe not found'} onRetry={retry} /></Screen>;
  }

  const vaultLocked = Boolean((recipe as { vaultEncrypted?: boolean }).vaultEncrypted) && vaultLock !== null;
  const vaultNeedsRecovery = vaultLock === 'no_umk' || vaultLock === 'no_envelope';

  const addToPantry = async () => {
    try {
      setActionError(null);
      await addRecipeToPantry({ recipeId: id, servings });
      Alert.alert(translateLiteral('Added to pantry'), translateLiteral('Recipe ingredients were added to your pantry.'));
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
  const lifts = gradients(theme, theme.mode);

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      {stale ? <View style={styles.bannerWrap}><OfflineBanner cachedAt={cachedAt} onRetry={retry} /></View> : null}

      {/* Vault locked state (docs/10 §2.3): content is sealed on-device and this
          device holds no key material. Show an actionable panel — never a
          silently empty recipe. */}
      {vaultLocked ? (
        <View style={[styles.bannerWrap, { paddingHorizontal: spacing[4] }]}>
          <Card style={{ gap: spacing[2], padding: spacing[4] }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing[2] }}>
              <Icon name="lock" size={18} color={theme.warning} />
              <AppText variant="title">{t('recipe.vaultLockedTitle')}</AppText>
            </View>
            {vaultNeedsRecovery ? (
              <Button
                label={t('recipe.vaultRestoreAction')}
                variant="outline"
                onPress={() => router.push('/(auth)/vault-recover')}
              />
            ) : (
              <AppText variant="caption" style={{ color: theme.textSecondary }}>{t(vaultLock === 'corrupt' ? 'vault.unrecoverableCopy' : 'vault.recoverPhraseHelp')}</AppText>
            )}
          </Card>
        </View>
      ) : null}

      {/* ── Hero: the photo, or a lit ink plate when there is none ──────────
          Full-bleed to the screen edges: a 16pt-inset photo reads as a thumbnail,
          an edge-to-edge one reads as the dish. */}
      <Reveal>
        <View style={[styles.heroShell, elevation(2, theme, theme.mode)]}>
          <View style={styles.heroClip}>
            {recipe.coverUrl ? (
              <Image source={{ uri: recipe.coverUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors />
            ) : (
              <LinearGradient colors={lifts.hero} {...gradientDirections.diagonal} style={StyleSheet.absoluteFill} />
            )}
            {/* The scrim is what makes white type legible over any photo. */}
            <LinearGradient
              colors={lifts.photoScrim}
              {...gradientDirections.toBottom}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.heroBody}>
              {/* The hero says what the recipe IS: its name and its short
                  description, nothing else. Cuisine, total time, servings and
                  freshness are facts about the cook's plan, not the title, and
                  they live in the meta row below the actions. */}
              <AppText style={[typeScale.title, styles.heroTitle, { color: theme.onPhoto }]} numberOfLines={3}>
                {recipe.title}
              </AppText>
              {recipe.description ? (
                <AppText style={[typeScale.caption, { color: theme.onPhoto, opacity: 0.9 }]} numberOfLines={3}>
                  {recipe.description}
                </AppText>
              ) : null}
            </View>
          </View>
        </View>
      </Reveal>

      {/* ── Actions: one row, a glyph over a word, no boxes ────────────────── */}
      <Reveal index={1}>
        <View style={styles.actionRow}>
          <ActionPill icon="share" label={t('recipe.shareRecipe')} onPress={() => { haptics.selection(); router.push({ pathname: '/recipe/share', params: { id: recipe.id } }); }} />
          {/* FR-1.5 — edit an existing recipe (the editor already handles updates). */}
          <ActionPill icon="sliders-horizontal" label={t('recipe.editRecipe')} onPress={() => { haptics.selection(); router.push({ pathname: '/recipe/edit', params: { id: recipe.id } }); }} />
          {/* FR-2.6 — discovery: find recipes similar to this one. */}
          <ActionPill icon="search" label={t('recipe.findSimilar')} onPress={() => { haptics.selection(); findSimilar(); }} />
        </View>
      </Reveal>

      {/* ── Meta: icon + label pairs, the only way state reads without hue ── */}
      <View style={styles.metaRow}>
        {recipe.cuisine ? <MetaPair icon="soup" label={recipe.cuisine} /> : null}
        {total ? <MetaPair icon="clock" label={`${total} min`} /> : null}
        <MetaPair icon="users" label={`${servings} servings`} />
        {prediction ? <StatusPill icon="users" label={prediction} tone="ai" /> : null}
        {recipe.updatedAt ? <MetaPair icon="clock" label={`Updated ${new Date(recipe.updatedAt).toLocaleDateString()}`} /> : null}
      </View>
      {/* FR-10.1 — ask the server how many this actually serves. */}
      {!prediction ? (
        <Button label="How many does this serve?" variant="quiet" small hitSlop={4} onPress={() => { void predict(); }} />
      ) : null}

      {/* ── Folders ──────────────────────────────────────────────────────── */}
      <View style={styles.folders}>
        {folderNames ? (
          <Meta>{folderNames.length ? t('library.inFolders', { names: folderNames.join(', ') }) : t('library.notInFolder')}</Meta>
        ) : null}
        <View style={styles.actions}>
          <Button label={t('library.moveTo')} variant="outline" icon={<Icon name="folder" size={18} color={theme.text} />} onPress={() => setFiling('move')} style={styles.action} />
          <Button label={t('library.copyTo')} variant="outline" icon={<Icon name="folder-plus" size={18} color={theme.text} />} onPress={() => setFiling('copy')} style={styles.action} />
        </View>
        {filedNote ? <Meta>{filedNote}</Meta> : null}
      </View>
      <FolderSheet
        visible={filing !== null}
        recipeIds={[recipe.id]}
        initialMode={filing ?? 'copy'}
        onClose={() => setFiling(null)}
        onDone={(message) => { setFiledNote(message); loadFolders(); }}
      />

      {/* ── Servings scaler ──────────────────────────────────────────────── */}
      <Card level={1}>
        <View style={styles.scalerHead}>
          <AppText style={[typeScale.titleMedium, { color: theme.text }]}>Servings</AppText>
          <Meta tabular>Quantities adjust with servings</Meta>
        </View>
        <View style={styles.scalerRow}>
          {[1, 2, 4, 6].map((s) => (
            <Tag key={s} label={`${s}`} selected={servings === s} onPress={() => { void applyScale(s); }} />
          ))}
        </View>
        {scaleBatches != null ? <Meta tabular>{`Cook in ${scaleBatches} batches`}</Meta> : null}
        {scaleNotes.length > 0 ? (
          <View style={styles.noteList}>
            {scaleNotes.map((n, i) => <Meta key={i}>{n}</Meta>)}
          </View>
        ) : null}
        {/* FR-10.2 / FR-10.3 — the full scaler (quantity maths + pan/time notes
            + batch count for bulk cooks) has its own screen. */}
        <Button
          label={t('recipe.scale')}
          variant="quiet"
          onPress={() => router.push({ pathname: '/recipe/scale', params: { id: recipe.id } })}
          style={{ marginTop: spacing[2] }}
        />
      </Card>

      {actionError ? <LoadError message={actionError} onRetry={addToPantry} /> : null}

      {/* The lead action of the screen — the only filled plate here. */}
      <Button
        label="Start Cooking Partner"
        variant="action"
        icon={<Icon name="play" size={18} color={theme.onPrimary} />}
        onPress={() => router.push({ pathname: '/partner/setup', params: { recipeId: recipe.id } })}
        style={styles.primaryCta}
      />

      <Reveal index={2} style={styles.section}>
        <SectionHeader title="Ingredients" />
        {/* A ledger: the quantity is a quiet chip, the name is the line, the
            unit trails it. tabular-nums keeps the column of figures aligned. */}
        <Card padded={false} level={1}>
          {(recipe.ingredients || []).map((ing, i) => {
            const disp = ing.quantity ? display(ing.quantity * scale, ing.unit) : null;
            return (
              <View
                key={i}
                style={[styles.ledgerRow, i > 0 && { borderTopWidth: 1, borderTopColor: theme.border }]}
              >
                <View style={[styles.qtyChip, { backgroundColor: theme.surfaceMuted }]}>
                  <AppText style={[typeScale.captionStrong, styles.tabular, { color: theme.text }]}>
                    {disp ? `${disp.value}` : '—'}
                  </AppText>
                </View>
                <LocalizedIngredient id={ing.ingredientId} fallback={ing.name} />
                {disp?.unit ? (
                  <View style={styles.ledgerUnit}>
                    <UnitIcon unit={disp.unit} size={16} />
                    <Meta>{disp.unit}</Meta>
                    {metricHint(disp.value as number, disp.unit) ? <Meta>{metricHint(disp.value as number, disp.unit)}</Meta> : null}
                  </View>
                ) : null}
                {!disp ? <Meta>to taste</Meta> : null}
              </View>
            );
          })}
        </Card>
      </Reveal>

      {playbackUrl ? <VoiceNotePlayer url={playbackUrl} /> : null}
      {(recipe.voiceNotes ?? []).length > 0 ? (
        <Reveal index={3} style={styles.section}>
          <SectionHeader title="Voice note" />
          <Card padded={false} level={1}>
            {(recipe.voiceNotes ?? []).map((vn) => (
              <View key={vn.id} style={styles.voiceRow}>
                <View style={styles.voiceCopy}>
                  <AppText style={[typeScale.body, { color: theme.text }]}>
                    {vn.transcript ? `Transcript: ${vn.transcript}` : 'Transcript pending'}
                  </AppText>
                  {vn.locale ? <Meta>Locale: {vn.locale}</Meta> : null}
                  {playbackError ? <Meta>{playbackError}</Meta> : null}
                </View>
                <Button
                  label={playbackUrl ? 'Playing…' : 'Play'}
                  variant="quiet"
                  small
                  hitSlop={4}
                  disabled={playbackUrl != null}
                  onPress={() => { void playVoiceNote(vn.id); }}
                />
              </View>
            ))}
          </Card>
        </Reveal>
      ) : null}

      <Reveal index={4} style={styles.section}>
        <SectionHeader title="Method" />
        {/* The numeral is a filled ink disc: the only ink on the page that is
            not a control, so the eye can count the steps at a glance. */}
        <Card padded={false} level={1}>
          {(recipe.steps || []).map((s) => (
            <View key={s.position} style={[styles.stepRow, s.position > 1 && { borderTopWidth: 1, borderTopColor: theme.border }]}>
              <View style={[styles.stepDisc, { backgroundColor: theme.ink }]}>
                <AppText style={[typeScale.captionStrong, styles.tabular, { color: theme.onInverseSurface }]}>
                  {s.position}
                </AppText>
              </View>
              <AppText style={[typeScale.body, styles.stepText, { color: theme.text }]}>{s.text}</AppText>
            </View>
          ))}
        </Card>
      </Reveal>

      {recipe.notes ? (
        <Reveal index={5} style={styles.section}>
          <SectionHeader title="Notes" />
          <Card level={1}>
            <AppText style={[typeScale.body, { color: theme.text }]}>{recipe.notes}</AppText>
          </Card>
        </Reveal>
      ) : null}

      <View style={styles.actions}>
        <Button label={t('recipe.addToCalendar')} variant="outline" icon={<Icon name="calendar-days" size={18} color={theme.text} />} onPress={() => { setBooked(null); setPlanSlot('dinner'); }} style={styles.action} />
        <Button label="Add to pantry" variant="outline" onPress={addToPantry} style={styles.action} />
      </View>
      {booked ? (
        <Pressable onPress={() => router.push('/(tabs)/calendar')} accessibilityRole="link" style={[styles.booked, { backgroundColor: theme.successSoft, borderColor: theme.success }]}>
          <Icon name="check-circle" size={18} color={theme.successText} />
          <AppText style={[typeScale.caption, { color: theme.successText, flex: 1 }]}>{booked}</AppText>
          <Icon name="chevron-right" size={18} color={theme.successText} />
        </Pressable>
      ) : null}

      <PlanMealSheet
        slot={planSlot}
        date={isoDay(new Date())}
        preset={{ id: recipe.id, title: recipe.title, servings }}
        onClose={() => setPlanSlot(null)}
        onSaved={() => {
          setPlanSlot(null);
          setBooked(t('recipe.addedToCalendar'));
        }}
      />

      {/* Quiet, but the word and the glyph say what it does — never a colour. */}
      <Pressable
        onPress={doDelete}
        accessibilityRole="button"
        accessibilityLabel={t('recipe.deleteRecipe')}
        style={styles.deleteButton}
      >
        <Icon name="circle-minus" size={14} color={theme.error} />
        <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('recipe.deleteRecipe')}</AppText>
      </Pressable>
    </Screen>
  );
}

/** One icon over one word in the action row under the hero. */
function ActionPill({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.actionPill}
    >
      <Icon name={icon} size={18} color={theme.text} />
      <AppText style={[typeScale.caption, styles.actionPillText, { color: theme.textSecondary }]} numberOfLines={1}>
        {label}
      </AppText>
    </MotionPressable>
  );
}

/** A fact as a glyph plus a word — the monochrome substitute for a tint. */
function MetaPair({
  icon,
  label,
  tabular = false,
}: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  tabular?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.metaPair}>
      <Icon name={icon} size={14} color={theme.textSecondary} />
      <Meta tabular={tabular}>{label}</Meta>
    </View>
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
  bannerWrap: { paddingHorizontal: spacing[4], paddingTop: spacing[2] },
  heroShell: { marginHorizontal: -spacing[4], borderRadius: radius.sheet },
  heroClip: { borderRadius: radius.sheet, overflow: 'hidden' },
  heroBody: { padding: spacing[5], paddingTop: 40, gap: spacing[2], minHeight: 232, justifyContent: 'flex-end' },
  heroTitle: { fontSize: 27, lineHeight: 32 },
  tabular: { fontVariant: ['tabular-nums'] },
  actionRow: { flexDirection: 'row', gap: spacing[2] },
  actionPill: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: 5,
    paddingVertical: spacing[2], minHeight: 56,
  },
  actionPillText: { fontSize: 11, fontWeight: '600' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[3] },
  metaPair: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  scalerHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing[2] },
  scalerRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing[2], marginTop: spacing[3] },
  noteList: { gap: spacing[1], marginTop: spacing[2] },
  primaryCta: { width: '100%' },
  section: { gap: spacing[3] },
  ledgerUnit: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  ledgerRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[3], paddingHorizontal: spacing[4], minHeight: 52,
  },
  qtyChip: {
    minWidth: 56, paddingHorizontal: spacing[2], paddingVertical: 4,
    borderRadius: radius.control, alignItems: 'center',
  },
  ingredientName: { flex: 1 },
  voiceRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingVertical: spacing[3], paddingHorizontal: spacing[4], minHeight: 52,
  },
  voiceCopy: { flex: 1, gap: spacing[2] },
  stepRow: { flexDirection: 'row', gap: spacing[3], paddingVertical: spacing[4], paddingHorizontal: spacing[4] },
  stepDisc: { width: 32, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  stepText: { flex: 1, paddingTop: 4 },
  booked: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 48,
    paddingHorizontal: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  actions: { flexDirection: 'row', gap: spacing[2] },
  folders: { gap: spacing[2] },
  action: { flex: 1 },
  deleteButton: {
    alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingVertical: spacing[3], minHeight: 44, justifyContent: 'center',
  },
});
