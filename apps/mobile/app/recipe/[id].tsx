// Recipe detail: hero, servings scaler, ingredients, steps, share + partner
// CTA + plan-a-meal booking (FR-5.1) + cooked-it consumption prompt (FR-5.4)
// + serving prediction chip (FR-10.1).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, Pressable, ScrollView, ActivityIndicator, Alert } from 'react-native';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { fetchRecipe, deleteRecipe, scaleRecipe, bookMeal, predictServings, addRecipeToPantry, type RecipeDetail } from '@/lib/endpoints';
import { api } from '@/lib/client';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { scaleQuantity } from '@choply/shared';
import { cacheRecipeDetail, getCachedRecipeDetail } from '@/lib/powersync';
import { useUnits } from '@/lib/useUnits';
import { isEntitlementError } from '@/lib/communityApi';
import PaywallSheet from '@/components/PaywallSheet';
import { isVaultEncrypted, withVaultDecrypted, type VaultReadResult } from '@/lib/vaultRead';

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
        <Text style={{ color: theme.error }}>{error}</Text>
        <Pressable onPress={() => void load()} style={pillBtn}>
          <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('common.retry')}</Text>
        </Pressable>
        <Pressable onPress={() => router.back()}>
          <Text style={{ color: theme.textSecondary }}>{t('recipe.backToLibrary')}</Text>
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
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Stack.Screen options={{ title: recipe.title }} />
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 26, fontWeight: '700' }}>{recipe.title}</Text>
        <Text style={{ color: theme.textSecondary }}>
          {[recipe.cuisine, recipe.prepMinutes ? t('recipe.prepShort', { min: recipe.prepMinutes }) : null, recipe.cookMinutes ? t('recipe.cookShort', { min: recipe.cookMinutes }) : null].filter(Boolean).join(' · ')}
        </Text>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontWeight: '600' }}>{t('recipe.servingsLabel')}</Text>
        {[recipe.servings ?? 1, 2, 4, 6].map((s) => (
          <Pressable
            key={s}
            onPress={() => setTargetServings(s)}
            style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 8 }, (targetServings ?? recipe.servings) === s && { backgroundColor: theme.primary, borderColor: theme.primary }]}
          >
            <Text style={(targetServings ?? recipe.servings) === s ? { color: theme.onPrimary, fontWeight: '600' } : {}}>{s}</Text>
          </Pressable>
        ))}
        {targetServings && targetServings !== recipe.servings ? (
          <Pressable onPress={applyScale} disabled={busy} style={{ backgroundColor: theme.ai, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8 }}>
            <Text style={{ color: theme.onPrimary, fontWeight: '600' }}>{busy ? '…' : t('common.apply')}</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={sectionTitle}>{t('recipe.ingredients')}</Text>
      {/* FR-6.3: a sealed recipe that cannot be decrypted on this device must
          say why and offer the fix — never render a silently empty list. */}
      {vault && !vault.ok ? (
        <View style={{ gap: 10, padding: 14, borderRadius: 14, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <Text style={{ color: theme.warning, fontWeight: '700' }}>🔒 {t('recipe.vaultLockedTitle')}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t(`recipe.vaultReason.${vault.reason}`)}</Text>
          {vault.reason === 'no_umk' ? (
            <Pressable
              onPress={() => router.push('/(auth)/vault-recover')}
              accessibilityRole="button"
              accessibilityLabel={t('recipe.vaultRestoreAction')}
              style={{ padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
            >
              <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.vaultRestoreAction')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {scaledIngredients.map((ing, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, paddingVertical: 4 }}>
          <Text style={{ color: theme.textSecondary, width: 70 }}>
            {/* FR-9.4: render the quantity in the user's unit system. A recipe
                authored in grams used to show grams to everyone. */}
            {(() => {
              const d = displayUnit(ing.quantity, ing.unit);
              const qty = ing.displayQty ?? (d.value ? String(d.value) : '');
              return `${qty}${d.unit ? ` ${d.unit}` : ''}`;
            })()}
          </Text>
          <Text style={{ flex: 1 }}>{ing.name}</Text>
        </View>
      ))}

      <Text style={sectionTitle}>{t('recipe.steps')}</Text>
      {recipe.steps.map((s) => (
        <View key={s.position} style={{ flexDirection: 'row', gap: 10, paddingVertical: 6 }}>
          <Text style={{ color: theme.ai, fontWeight: '700', width: 22 }}>{s.position}</Text>
          <Text style={{ flex: 1 }}>{s.text}</Text>
          {s.timerMinutes ? <Text style={{ color: theme.textSecondary }}>{t('recipe.minShort', { count: s.timerMinutes })}</Text> : null}
        </View>
      ))}

      {/* FR-1.6 voice note: real audio playback over the API's minted
          short-lived URL, with the transcript TTS as a guarded fallback. */}
      {recipe.voiceNotes && recipe.voiceNotes.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={sectionTitle}>🎙️ {t('recipe.voiceNote')}</Text>
          {recipe.voiceNotes.map((note) => (
            <View
              key={note.id}
              style={{ gap: 6, padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
            >
              <Text style={{ color: theme.text }}>{note.transcript ?? ''}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={{ color: playErrorId === note.id ? theme.error : theme.textSecondary, fontSize: 12 }}>
                  {playErrorId === note.id
                    ? t('recipe.voicePlaybackFailed')
                    : [note.locale, note.createdAt ? new Date(note.createdAt).toLocaleDateString() : null].filter(Boolean).join(' · ')}
                </Text>
                <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
                  {playingId === note.id ? (
                    <Text style={{ color: theme.success, fontWeight: '600' }}>▶ {t('recipe.voicePlaying')}</Text>
                  ) : (
                    <Pressable
                      onPress={() => void playAudio(note.id, note.transcript ?? null)}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voicePlay')}
                    >
                      <Text style={{ color: theme.primary, fontWeight: '600' }}>▶ {t('recipe.voicePlay')}</Text>
                    </Pressable>
                  )}
                  {speakingId === note.id ? (
                    <Pressable
                      onPress={() => void stopTranscript()}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voiceStop')}
                    >
                      <Text style={{ color: theme.error, fontWeight: '600' }}>⏹ {t('recipe.voiceStop')}</Text>
                    </Pressable>
                  ) : note.transcript ? (
                    <Pressable
                      onPress={() => void speakTranscript(note.id, note.transcript as string)}
                      accessibilityRole="button"
                      accessibilityLabel={t('recipe.voiceListen')}
                    >
                      <Text style={{ color: theme.ai, fontWeight: '600' }}>🔊 {t('recipe.voiceListen')}</Text>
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
          <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('recipe.startCookingPartner')}</Text>
        </Pressable>
        {/* FR-8.6 — one-tap pantry stock from the recipe. */}
        <Pressable
          onPress={() => void addToPantry()}
          disabled={addingToPantry}
          accessibilityRole="button"
          accessibilityLabel={t('pantry.addToPantryFromRecipe')}
          style={[pillBtn, { backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.ai, opacity: addingToPantry ? 0.6 : 1 }]}
        >
          <Text style={{ color: theme.ai, fontWeight: '700' }}>
            {addingToPantry ? t('common.saving') : t('pantry.addToPantryFromRecipe')}
          </Text>
        </Pressable>
      </View>

      <PaywallSheet visible={paywall} trigger="add_to_pantry" onClose={() => setPaywall(false)} />

      {/* FR-5.1 book onto the meal calendar */}
      <View style={{ gap: 8 }}>
        <Text style={sectionTitle}>{t('recipe.planAMeal')}</Text>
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
              style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 8 }, { backgroundColor: theme.primarySoft, borderColor: theme.secondary }]}
            >
              <Text style={{ textTransform: 'capitalize', fontWeight: '600' }}>{slot}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* FR-10.1 serving prediction chip */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Pressable
          onPress={() =>
            void predictServings(recipe.id)
              .then((r) => Alert.alert(t('recipe.servesAbout'), t('recipe.servesPeople', { serves: r.serves, basis: r.basis })))
              .catch((e) => Alert.alert(t('recipe.predictionFailed'), e instanceof Error ? e.message : t('errors.unknown')))
          }
          style={[{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 14, paddingVertical: 8 }, { alignSelf: 'flex-start' }]}
        >
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.howManyWillThisServe')}</Text>
        </Pressable>
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Pressable onPress={() => router.push({ pathname: '/recipe/share', params: { id: recipe.id } })}>
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.shareCookTogether')}</Text>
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
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('recipe.findSimilar')}</Text>
        </Pressable>
        <Pressable onPress={() => router.push({ pathname: '/recipe/edit', params: { id: recipe.id } })}>
          <Text style={{ color: theme.ai, fontWeight: '600' }}>{t('common.edit')}</Text>
        </Pressable>
        <Pressable onPress={remove}>
          <Text style={{ color: theme.error, fontWeight: '600' }}>{t('common.delete')}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function roundQty(q: number): string {
  return Math.abs(q % 1) < 0.05 ? String(Math.round(q)) : q.toFixed(1).replace(/\.0$/, '');
}
const sectionTitle = { fontSize: 16, fontWeight: '700', marginTop: 8 } as const;
const pillBtn = { padding: 14, borderRadius: 12, alignItems: 'center' } as const;