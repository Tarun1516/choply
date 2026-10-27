// Recipe detail: hero, servings scaler, ingredients, steps, share + partner
// CTA + plan-a-meal booking (FR-5.1) + cooked-it consumption prompt (FR-5.4)
// + serving prediction chip (FR-10.1).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Pressable, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { fetchRecipe, deleteRecipe, scaleRecipe, bookMeal, predictServings, addRecipeToPantry, type RecipeDetail } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { scaleQuantity } from '@choply/shared';
import { typeScale } from '@choply/config';
import { cacheRecipeDetail, getCachedRecipeDetail } from '@/lib/powersync';
import { useUnits } from '@/lib/useUnits';
import { isEntitlementError } from '@/lib/communityApi';
import PaywallSheet from '@/components/PaywallSheet';
import Icon from '@/components/Icon';
import { isVaultEncrypted, withVaultDecrypted, type VaultReadResult } from '@/lib/vaultRead';
import AppText from '@/components/AppText';

const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

export default function RecipeDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [recipe, setRecipe] = useState<RecipeDetail | null>(null);
  const [vault, setVault] = useState<VaultReadResult | null>(null);
  const [targetServings, setTargetServings] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FR-9.4: quantity display follows user_settings.units.
  const { display: displayUnit } = useUnits();
  // Voice-note audio playback (FR-1.6): a real player over the API's minted
  // 15-min playback URL (POST /voice-notes/:id/playback → GET /public/voice).
  // expo-audio is a peer dep — a guarded import keeps Expo Go/offline builds
  // working, and the transcript stays visible even when native audio is absent.
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playErrorId, setPlayErrorId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const fetched = await fetchRecipe(id);
      setRecipe(fetched);
      setError(null);
      // FR-6.3 vault read: a sealed recipe returns NULL plaintext plus the
      // body ciphertext + the caller's wrapped-RCK envelope. Decrypt on-device
      // (the server never holds a key) and merge the plaintext back in — before
      // this, a migrated recipe rendered as an empty ingredient list (P0-7).
      if (isVaultEncrypted(fetched)) {
        const [SecureStore, { api }] = await Promise.all([
          import('expo-secure-store').catch(() => null),
          import('@/lib/client'),
        ]);
        if (!SecureStore) {
          setVault({ ok: false, reason: 'no_umk' });
        } else {
          const { recipe: decrypted, vault: result } = await withVaultDecrypted(
            fetched,
            { api, secureStore: SecureStore },
          );
          setRecipe(decrypted as typeof fetched);
          setVault(result);
        }
      } else {
        setVault(null);
      }
      // FR-1.8: snapshot the plaintext detail so the recipe is viewable
      // offline. Vaulted recipes are deliberately NOT cached — the body is
      // ciphertext and the plaintext would be sitting in SecureStore.
      if (!isVaultEncrypted(fetched)) {
        void cacheRecipeDetail(id, fetched);
      }
    } catch (e) {
      // Offline fallback (FR-1.8): the library list already had one; the
      // detail screen did not, so opening a recipe with no connection was a
      // dead end even though its content had been fetched before.
      const cached = await getCachedRecipeDetail<RecipeDetail>(id);
      if (cached) {
        setRecipe(cached);
        setVault(null);
        setError(t('recipe.offlineCached'));
        return;
      }
      setError(e instanceof Error ? e.message : t('common.loadFailed'));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const scaleFactor = targetServings && recipe?.servings ? targetServings / recipe.servings : null;

  const applyScale = useCallback(async () => {
    if (!recipe || !targetServings || !id) return;
    setBusy(true);
    try {
      // The server returns the RESCALED ingredient rows (not a whole recipe),
      // so merge those onto the recipe we already hold.
      const res = await scaleRecipe(id, targetServings);
      setRecipe({
        ...recipe,
        servings: targetServings,
        ingredients: res.ingredients.map((ing) => ({
          name: ing.name,
          quantity: ing.quantity ?? undefined,
          unit: ing.unit ?? undefined,
          ingredientId: ing.ingredientId ?? undefined,
        })),
      });
      // `batches` is a number from the server (batchingAdvice), so it has to be
      // stringified before it can join `notes` — a bare number in a string[]
      // renders as "3" anyway by accident, but not by contract.
      const batchNote = res.batches != null ? `${t('recipe.scaleBatches', { count: res.batches })}: ${res.batches}` : null;
      Alert.alert(t('recipe.scaledTitle'), [batchNote, ...(res.notes ?? [])].filter(Boolean).join('\n'));
    } catch (e) {
      Alert.alert(t('recipe.scalingFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [recipe, targetServings, id]);

  // FR-8.6 — add the recipe's ingredients to the pantry in one tap. There was
  // no route or client call for this; the pantry could only be filled by hand.
  const [addingToPantry, setAddingToPantry] = useState(false);
  const [paywall, setPaywall] = useState(false);
  const addToPantry = useCallback(async () => {
    if (!id) return;
    setAddingToPantry(true);
    try {
      const res = await addRecipeToPantry({ recipeId: id, servings: targetServings || undefined });
      const lines = [t('pantry.addedCount', { count: res.addedCount })];
      if (res.skippedCount > 0) lines.push(t('pantry.skippedCount', { count: res.skippedCount }));
      if (res.limitReached) lines.push(t('pantry.planLimitReached'));
      Alert.alert(t('pantry.addedToPantry'), lines.join('\n'));
    } catch (e) {
      if (isEntitlementError(e)) setPaywall(true);
      else Alert.alert(t('pantry.couldNotAdd'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setAddingToPantry(false);
    }
  }, [id, targetServings]);

  const remove = useCallback(async () => {
    if (!id) return;
    Alert.alert(t('recipe.deleteConfirmTitle'), t('recipe.deleteConfirmBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteRecipe(id);
            router.back();
          } catch (e) {
            Alert.alert(t('recipe.couldNotDelete'), e instanceof Error ? e.message : t('errors.unknown'));
          }
        },
      },
    ]);
  }, [id]);

  const scaledIngredients = useMemo(() => {
    if (!recipe) return [];
    return recipe.ingredients.map((ing) => {
      const qty = ing.quantity !== undefined && scaleFactor ? scaleQuantity(ing.quantity, ing.unit ?? '', scaleFactor, ing.name) : ing.quantity;
      return { ...ing, displayQty: qty !== undefined ? roundQty(qty) : null };
    });
  }, [recipe, scaleFactor]);

  const speakTranscript = useCallback(async (noteId: string, transcript: string) => {
    try {
      const mod = (await import('expo-speech' as string).catch(() => null)) as {
        speak?: (text: string, opts?: Record<string, unknown>) => void;
        stop?: () => void;
      } | null;
      if (!mod || typeof mod.speak !== 'function') return;
      try { await mod.stop?.(); } catch { /* nothing speaking — fine */ }
      setSpeakingId(noteId);
      mod.speak(transcript.slice(0, 2000), {});
    } catch {
      setSpeakingId(null);
    }
  }, []);

  const stopTranscript = useCallback(async () => {
    try {
      const mod = (await import('expo-speech' as string).catch(() => null)) as {
        stop?: () => void;
      } | null;
      await mod?.stop?.();
    } catch { /* no-op */ }
    setSpeakingId(null);
  }, []);

  // Play the recorded clip: mint a playback token, resolve the absolute URL,
  // stream via expo-audio's player. Falls back to the transcript TTS if the
  // native player or the mint is unavailable (never a dead button).
  const playAudio = useCallback(async (noteId: string, transcript: string | null) => {
    setPlayErrorId(null);
    try {
      const { requestVoicePlayback, resolveApiUrl } = await import('@/lib/endpoints');
      const pb = await requestVoicePlayback(noteId);
      const url = resolveApiUrl(pb.url);
      const mod = (await import('expo-audio' as string).catch(() => null)) as {
        createAudioPlayer?: (uri: string) => {
          play: () => void;
          remove: () => void;
          addListener: (ev: 'statusChange', cb: (s: { playing?: boolean } | boolean) => void) => () => void;
        };
      } | null;
      if (!mod?.createAudioPlayer) {
        // Native player unavailable → speak the transcript instead.
        if (transcript) void speakTranscript(noteId, transcript);
        return;
      }
      const player = mod.createAudioPlayer(url);
      setPlayingId(noteId);
      const unsub = player.addListener('statusChange', (s) => {
        const playing = typeof s === 'boolean' ? s : s?.playing ?? false;
        if (!playing) {
          setPlayingId((cur) => (cur === noteId ? null : cur));
          try { unsub(); player.remove(); } catch { /* ok */ }
        }
      });
      player.play();
    } catch {
      setPlayErrorId(noteId);
      if (transcript) void speakTranscript(noteId, transcript);
    }
  }, [speakTranscript]);

  if (error) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <AppText style={{ color: theme.error }}>{error}</AppText>
        <Pressable onPress={() => void load()} style={pillBtn}>
          <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.retry')}</AppText>
        </Pressable>
        <Pressable onPress={() => router.back()}>
          <AppText style={{ color: theme.textSecondary }}>{t('recipe.backToLibrary')}</AppText>
        </Pressable>
      </View>
    );
  }

  if (!recipe) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 16 }}>
      <Stack.Screen options={{ title: recipe.title }} />
      <View style={{ gap: 4 }}>
        <AppText style={{ ...typeScale.displayL }}>{recipe.title}</AppText>
        <AppText style={{ color: theme.textSecondary }}>
          {[recipe.cuisine, recipe.prepMinutes ? t('recipe.prepShort', { min: recipe.prepMinutes }) : null, recipe.cookMinutes ? t('recipe.cookShort', { min: recipe.cookMinutes }) : null].filter(Boolean).join(' · ')}
        </AppText>
        {/* changes.md §8 — show where an imported name came from so the user
            knows it is the creator's own words (and that their edit sticks). */}
        {recipe.titleSource === 'video' ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {recipe.source?.author ? t('recipe.titleFromVideoBy', { author: recipe.source.author }) : t('recipe.titleFromVideo')}
          </AppText>
        ) : null}
      </View>

      {/* changes.md §7 — per-field import confidence: point at the sections
          worth double-checking instead of hiding a single blob score. */}
      {(() => {
        const fc = recipe.source?.fieldConfidence;
        if (!fc) return null;
        const LOW = 0.8;
        const fields = (['title', 'ingredients', 'steps', 'servings', 'timing'] as const).filter(
          (f) => typeof fc[f] === 'number' && (fc[f] as number) < LOW,
        );
        if (fields.length === 0) return null;
        return (
          <View style={{ padding: 12, borderRadius: 12, backgroundColor: theme.warning, gap: 8 }}>
            <AppText style={{ color: theme.onWarning, ...typeScale.bodyStrong }}>{t('recipe.reviewHint')}</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {fields.map((f) => (
                <View key={f} style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: theme.surface }}>
                  <AppText style={{ color: theme.text, ...typeScale.caption }}>{t(`recipe.reviewField.${f}`)}</AppText>
                </View>
              ))}
            </View>
          </View>
        );
      })()}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <AppText style={{ fontWeight: '600' }}>{t('recipe.servingsLabel')}</AppText>
        {[recipe.servings ?? 1, 2, 4, 6].map((s) => (
          <Pressable
            key={s}
            onPress={() => setTargetServings(s)}
            style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 8 }, (targetServings ?? recipe.servings) === s && { backgroundColor: theme.primary, borderColor: theme.primary }]}
          >
            <AppText style={[{ ...typeScale.bodyStrong, fontVariant: ['tabular-nums'], color: theme.text }, (targetServings ?? recipe.servings) === s && { color: theme.onPrimary }]}>{s}</AppText>
          </Pressable>
        ))}
        {targetServings && targetServings !== recipe.servings ? (
          <Pressable onPress={applyScale} disabled={busy} style={{ backgroundColor: theme.ai, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 }}>
            <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{busy ? '…' : t('common.apply')}</AppText>
          </Pressable>
        ) : null}
      </View>

      <AppText style={sectionTitle}>{t('recipe.ingredients')}</AppText>
      {/* FR-6.3: a sealed recipe that cannot be decrypted on this device must
          say why and offer the fix — never render a silently empty list. */}
      {vault && !vault.ok ? (
        <View style={{ gap: 12, padding: 16, borderRadius: 14, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="lock" size={16} color={theme.warningText} />
            <AppText style={{ color: theme.warningText, fontWeight: '700' }}>{t('recipe.vaultLockedTitle')}</AppText>
          </View>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t(`recipe.vaultReason.${vault.reason}`)}</AppText>
          {vault.reason === 'no_umk' ? (
            <Pressable
              onPress={() => router.push('/(auth)/vault-recover')}
              accessibilityRole="button"
              accessibilityLabel={t('recipe.vaultRestoreAction')}
              style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
            >
              <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.vaultRestoreAction')}</AppText>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {scaledIngredients.map((ing, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
          <AppText style={{ ...typeScale.body, color: theme.textSecondary, width: 70, fontVariant: ['tabular-nums'] }}>
            {/* FR-9.4: render the quantity in the user's unit system. A recipe
                authored in grams used to show grams to everyone. */}
            {(() => {
              const d = displayUnit(ing.quantity, ing.unit);
              const qty = ing.displayQty ?? (d.value ? String(d.value) : '');
              return `${qty}${d.unit ? ` ${d.unit}` : ''}`;
            })()}
          </AppText>
          <AppText style={{ flex: 1 }}>{ing.name}</AppText>
          {/* changes.md §7 — a null quantity is VALID ("add some turmeric"):
              surfaced as a chip to fill in, never a zero and never an import
              failure. */}
          {(ing.quantity === null || ing.quantity === undefined) ? (
            <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1, borderColor: theme.warningText }}>
              <AppText style={{ color: theme.warningText, ...typeScale.caption }}>{t('recipe.needsAmount')}</AppText>
            </View>
          ) : null}
        </View>
      ))}

      <AppText style={sectionTitle}>{t('recipe.steps')}</AppText>
      {recipe.steps.map((s) => (
        <View key={s.position} style={{ flexDirection: 'row', gap: 12, paddingVertical: 8 }}>
          <AppText style={{ ...typeScale.bodyStrong, color: theme.ai, width: 22, fontVariant: ['tabular-nums'] }}>{s.position}</AppText>
          <AppText style={{ flex: 1 }}>{s.text}</AppText>
          {s.timerMinutes ? <AppText style={{ ...typeScale.caption, color: theme.textSecondary, fontVariant: ['tabular-nums'] }}>{t('recipe.minShort', { count: s.timerMinutes })}</AppText> : null}
        </View>
      ))}

      {/* FR-1.6 voice note: real audio playback over the API's minted
          short-lived URL, with the transcript TTS as a guarded fallback. */}
      {recipe.voiceNotes && recipe.voiceNotes.length > 0 ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="mic" size={16} color={theme.text} />
            <AppText style={sectionTitle}>{t('recipe.voiceNote')}</AppText>
          </View>
          {recipe.voiceNotes.map((note) => (
            <View
              key={note.id}
              style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
            >
              <AppText style={{ color: theme.text }}>{note.transcript ?? ''}</AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText style={{ color: playErrorId === note.id ? theme.error : theme.textSecondary, ...typeScale.caption }}>
                  {playErrorId === note.id
                    ? t('recipe.voicePlaybackFailed')
                    : [note.locale, note.createdAt ? new Date(note.createdAt).toLocaleDateString() : null].filter(Boolean).join(' · ')}
                </AppText>
                <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}>
                  {playingId === note.id ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Icon name="play" size={16} color={theme.success} />
                      <AppText style={{ color: theme.success, fontWeight: '600' }}>{t('recipe.voicePlaying')}</AppText>
                    </View>
                  ) : (
                    <Pressable
                      onPress={() => void playAudio(note.id, note.transcript ?? null)}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voicePlay')}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Icon name="play" size={16} color={theme.primary} />
                        <AppText style={{ color: theme.primary, fontWeight: '600' }}>{t('recipe.voicePlay')}</AppText>
                      </View>
                    </Pressable>
                  )}
                  {speakingId === note.id ? (
                    <Pressable
                      onPress={() => void stopTranscript()}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voiceStop')}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Icon name="square" size={16} color={theme.error} />
                        <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('recipe.voiceStop')}</AppText>
                      </View>
                    </Pressable>
                  ) : note.transcript ? (
                    <Pressable
                      onPress={() => void speakTranscript(note.id, note.transcript as string)}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voiceListen')}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Icon name="volume-2" size={16} color={theme.ai} />
                        <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.voiceListen')}</AppText>
                      </View>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={() => router.push({ pathname: '/partner/setup', params: { recipeId: recipe.id } })} style={[pillBtn, { backgroundColor: theme.primary }]}>
          <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.startCookingPartner')}</AppText>
        </Pressable>
        {/* FR-8.6 — one-tap pantry stock from the recipe. */}
        <Pressable
          onPress={() => void addToPantry()}
          disabled={addingToPantry}
          accessibilityRole="button"
          accessibilityLabel={t('pantry.addToPantryFromRecipe')}
          style={[pillBtn, { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.ai, opacity: addingToPantry ? 0.6 : 1 }]}
        >
          <AppText style={{ color: theme.ai, fontWeight: '700' }}>
            {addingToPantry ? t('common.saving') : t('pantry.addToPantryFromRecipe')}
          </AppText>
        </Pressable>
      </View>

      <PaywallSheet visible={paywall} trigger="add_to_pantry" onClose={() => setPaywall(false)} />

      {/* FR-5.1 book onto the meal calendar */}
      <View style={{ gap: 8 }}>
        <AppText style={sectionTitle}>{t('recipe.planAMeal')}</AppText>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {SLOTS.map((slot) => (
            <Pressable
              key={slot}
              onPress={() => {
                const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
                void bookMeal({ recipeId: recipe.id, date: tomorrow, slot })
                  .then(() => {
                    track(ANALYTICS_EVENTS.mealBooked, { slot });
                    Alert.alert(t('recipe.planned'), t('recipe.bookedFor', { slot }));
                  })
                  .catch((e) => Alert.alert(t('recipe.bookingFailed'), e instanceof Error ? e.message : t('errors.unknown')));
              }}
              style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 8 }, { backgroundColor: theme.primarySoft, borderColor: theme.secondary }]}
            >
              <AppText style={{ textTransform: 'capitalize', fontWeight: '600' }}>{slot}</AppText>
            </Pressable>
          ))}
        </View>
      </View>

      {/* FR-10.1 serving prediction chip */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable
          onPress={() =>
            void predictServings(recipe.id)
              .then((r) => Alert.alert(t('recipe.servesAbout'), t('recipe.servesPeople', { serves: r.serves, basis: r.basis })))
              .catch((e) => Alert.alert(t('recipe.predictionFailed'), e instanceof Error ? e.message : t('errors.unknown')))
          }
          style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 16, paddingVertical: 8 }, { alignSelf: 'flex-start' }]}
        >
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.howManyWillThisServe')}</AppText>
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Pressable onPress={() => router.push({ pathname: '/recipe/share', params: { id: recipe.id } })}>
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.shareCookTogether')}</AppText>
        </Pressable>
        {/* FR-2.6 "Find similar" entry point — seeds a discovery chat and
            auto-sends the seed ask with recipe context (no retyping). */}
        <Pressable
          onPress={() => {
            void api.post<{ chatId: string; seedAsk: string; contextRecipeId: string }>(`/ai/recipes/${recipe.id}/find-similar`, {}, `fs-${recipe.id}-${Date.now()}`)
              .then((r) => router.push({ pathname: '/ai/chat/[id]', params: { id: r.chatId, seedAsk: r.seedAsk, contextRecipeId: r.contextRecipeId } }))
              .catch((e) => Alert.alert(t('recipe.couldNotStartSearch'), e instanceof Error ? e.message : t('errors.unknown')));
          }}
        >
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.findSimilar')}</AppText>
        </Pressable>
        <Pressable onPress={() => router.push({ pathname: '/recipe/edit', params: { id: recipe.id } })}>
          <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('common.edit')}</AppText>
        </Pressable>
        <Pressable onPress={remove}>
          <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('common.delete')}</AppText>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function roundQty(q: number): string {
  return Math.abs(q % 1) < 0.05 ? String(Math.round(q)) : q.toFixed(1).replace(/\.0$/, '');
}
const sectionTitle = { ...typeScale.titleM, marginTop: 8 } as const;
const pillBtn = { padding: 16, borderRadius: 12, alignItems: 'center' } as const;