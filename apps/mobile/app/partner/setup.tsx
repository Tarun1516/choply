// Cooking Partner setup (FR-3.x) — the pre-cook briefing.
//
// A cook lands here from the dock's "Start session" with one decision to make:
// which recipe, and how closely the partner should watch. Everything else is a
// setting they can leave alone.
//
// Visual direction (a refinement of "Paper & Ink", not a replacement): the
// screen is a *briefing sheet*. The chosen recipe is the headline of a dark,
// lit hero plate — the one dark surface, the same material language as the home
// hero — and it carries the session's real numbers (servings, watching mode,
// minutes left). Below it, three ruled groups with visible labels, and one
// filled action pinned where the thumb rests.
//
// The previous version stacked four identical white cards and hid the recipe
// rail inside the first one; nothing told you what the session would cost or
// what it would feel like. This one answers both before you begin.
import React, { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, Image } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import Tag from '@/components/Tag';
import EmptyState from '@/components/EmptyState';
import { LoadError, LoadingLine } from '@/components/LoadError';
import Toggle from '@/components/Toggle';
import { Meta, Screen, SectionHeader, StatusPill } from '@/components/ui';
import {
  listRecipes, startPartnerSession, fetchMinutesBalance, fetchRecipe,
  type RecipeSummary,
} from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import { SUPPORTED_LANGUAGES } from '@/lib/i18n';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { t } from '@/lib/i18n';
import { isVaultEncrypted, readVaultRecipe } from '@/lib/vaultRead';
import { Illustrations } from '@/lib/illustrations';

/** The language list for the partner voice, in the product's picker order.
 *  Free-tier voice only covers EN + HI; the server enforces that, and the
 *  screen surfaces it rather than letting the choice fail at Begin. */
const VOICE_LANGUAGES = SUPPORTED_LANGUAGES;

const DIETARY = ['Less spicy', 'No onion', 'No garlic', 'Vegan', 'Lower salt'] as const;

type FrameMode = 'phase_auto' | 'continuous' | 'ondemand';

const WATCH_MODES: Array<{ id: FrameMode; labelKey: string; bodyKey: string; icon: 'video' | 'clock' | 'hourglass' }> = [
  { id: 'phase_auto', labelKey: 'partner.modeBalanced', bodyKey: 'partner.modeBalancedDesc', icon: 'clock' },
  { id: 'continuous', labelKey: 'partner.modeWatch', bodyKey: 'partner.modeWatchDesc', icon: 'video' },
  { id: 'ondemand', labelKey: 'partner.modeSave', bodyKey: 'partner.modeSaveDesc', icon: 'hourglass' },
];

export default function PartnerSetupScreen() {
  const theme = useTheme();
  const { recipeId } = useLocalSearchParams<{ recipeId?: string }>();
  const [selectedRecipe, setSelectedRecipe] = useState<string | undefined>(recipeId);
  const [servings, setServings] = useState(2);
  const [camera, setCamera] = useState(true);
  const [mic, setMic] = useState(true);
  const [language, setLanguage] = useState('en');
  const [diet, setDiet] = useState<string[]>([]);
  const [mode, setMode] = useState<FrameMode>('phase_auto');
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const setTransientMode = theme.setTransientMode;
  React.useEffect(() => {
    setTransientMode('dark');
    return () => setTransientMode(null);
  }, [setTransientMode]);

  const loadRecipes = useCallback(() => listRecipes(), []);
  const loadMinutes = useCallback(() => fetchMinutesBalance(), []);
  const recipesState = useEndpoint(loadRecipes);
  const minutesState = useEndpoint(loadMinutes);
  const recipes = (recipesState.data?.data ?? []) as RecipeSummary[];
  const balance = minutesState.data;

  // Default the selection to the first recipe once the list arrives, so the
  // hero is never empty and Begin is never dead on arrival.
  React.useEffect(() => {
    if (!selectedRecipe && recipes.length > 0) setSelectedRecipe(recipes[0]!.id);
  }, [recipes, selectedRecipe]);

  const recipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipe) ?? null,
    [recipes, selectedRecipe],
  );

  const minutesLine = useMemo(() => {
    if (!balance) return null;
    if (balance.totalMinutes < 0) return t('partner.unlimitedPartnerTime');
    return t('partner.minutesLeft', { remaining: String(balance.remainingMinutes), total: String(balance.totalMinutes) });
  }, [balance]);

  const begin = async () => {
    if (!selectedRecipe) {
      setActionError(t('partner.missingRecipeTitle'));
      return;
    }
    setStarting(true);
    setActionError(null);
    try {
      // Vault recipes (docs/10 §2.9): the server cannot read sealed content,
      // so decrypt on-device and send the compiled per-run payload. Without
      // this the session would compile an empty task list from the wiped rows.
      let clientRecipe: Parameters<typeof startPartnerSession>[0]['clientRecipe'];
      const recipeDetail = await fetchRecipe(selectedRecipe);
      if (isVaultEncrypted(recipeDetail)) {
        const [{ api }, secureStore] = await Promise.all([import('@/lib/client'), import('expo-secure-store')]);
        const vault = await readVaultRecipe(recipeDetail, { api, secureStore });
        if (!vault.ok) throw new Error(t('recipe.vaultLockedTitle'));
        const b = vault.body;
        clientRecipe = {
          title: vault.title ?? recipeDetail.title,
          servings,
          ingredients: (b.ingredients ?? []).map((i) => ({
            name: i.name,
            quantity: i.quantity ?? undefined,
            unit: i.unit ?? undefined,
            group: i.group ?? undefined,
          })),
          steps: (b.steps ?? []).map((st) => ({
            position: st.position ?? 1,
            text: st.text,
            timerMinutes: st.timerMinutes ?? undefined,
          })),
        };
      }
      const session = await startPartnerSession({
        recipeId: selectedRecipe,
        servings,
        language,
        camera,
        frameMode: mode,
        dietaryTweaks: diet.length ? diet.join(', ') : undefined,
        ...(clientRecipe ? { clientRecipe } : {}),
      });
      router.push({ pathname: '/partner/session/[id]', params: { id: session.id, micOn: String(mic) } });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  const theme_hero = gradients(theme, theme.mode).hero;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />

      <Reveal>
        <View style={styles.heading}>
          <Image
            source={Illustrations.partnerStart}
            style={styles.heroArt}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <AppText variant="display">{t('partner.setup')}</AppText>
          <Meta>{t('partner.setupSubtitle')}</Meta>
        </View>
      </Reveal>

      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}
      {recipesState.error ? <LoadError message={recipesState.error} onRetry={recipesState.retry} /> : null}
      {recipesState.loading ? <LoadingLine label={t('partner.loadingRecipes')} /> : null}

      {/* ── The briefing hero: what you are cooking, and what it costs. ── */}
      {recipe ? (
        <Reveal index={1}>
          <View style={[styles.hero, elevation(2, theme, theme.mode)]}>
            <LinearGradient
              colors={theme_hero}
              {...gradientDirections.toBottom}
              style={StyleSheet.absoluteFill}
            />
            {recipe.coverUrl ? (
              <Image source={{ uri: recipe.coverUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
            ) : null}
            {/* Photo scrim: the hero text must clear 4.5:1 over any photo. */}
            <LinearGradient
              colors={gradients(theme, theme.mode).photoScrim}
              {...gradientDirections.toBottom}
              style={StyleSheet.absoluteFill}
            />
            <View style={styles.heroBody}>
              <StatusPill icon="flame" label={t('partner.cookingPartner')} tone="bad" />
              <AppText style={[typeScale.title, { color: theme.onPhoto }]} numberOfLines={3}>
                {recipe.title}
              </AppText>
              <View style={styles.heroFacts}>
                <HeroFact icon="users" value={`${servings} ${t('partner.servingsUnit')}`} />
                <HeroFact icon="clock" value={WATCH_MODES.find((m) => m.id === mode)?.labelKey ? t(WATCH_MODES.find((m) => m.id === mode)!.labelKey as never) : 'Balanced'} />
                {minutesLine ? <HeroFact icon="hourglass" value={minutesLine} /> : null}
              </View>
            </View>
          </View>
        </Reveal>
      ) : null}

      {/* ── 1. Recipe ── */}
      <Reveal index={2} style={styles.section}>
        <SectionHeader title={t('partner.recipe')} />
        {recipes.length === 0 && !recipesState.loading ? (
          <EmptyState icon="book-open" title={t('partner.addRecipeFirst')} />
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
            {recipes.map((r) => {
              const on = selectedRecipe === r.id;
              return (
                <MotionPressable
                  key={r.id}
                  onPress={() => { haptics.selection(); setSelectedRecipe(r.id); }}
                  accessibilityRole="button"
                  accessibilityLabel={r.title}
                  accessibilityState={{ selected: on }}
                  style={[
                    styles.recipeChip,
                    on
                      ? { backgroundColor: theme.ink, borderColor: theme.ink }
                      : { backgroundColor: theme.surface, borderColor: theme.border },
                    on ? elevation(1, theme, theme.mode) : null,
                  ]}
                >
                  <Icon name={on ? 'check' : 'chef-hat'} size={14} color={on ? theme.onInverseSurface : theme.textSecondary} />
                  <AppText
                    variant="captionStrong"
                    numberOfLines={1}
                    style={[styles.recipeChipText, { color: on ? theme.onInverseSurface : theme.text }]}
                  >
                    {r.title}
                  </AppText>
                </MotionPressable>
              );
            })}
          </ScrollView>
        )}
      </Reveal>

      {/* ── 2. How closely should it watch? ── */}
      <Reveal index={3} style={styles.section}>
        <SectionHeader title={t('partner.modeSheetTitle')} />
        <View style={styles.modeList}>
          {WATCH_MODES.map((m) => {
            const on = mode === m.id;
            return (
              <MotionPressable
                key={m.id}
                onPress={() => { haptics.selection(); setMode(m.id); }}
                accessibilityRole="radio"
                accessibilityLabel={t(m.labelKey as never)}
                accessibilityState={{ selected: on }}
                style={[
                  styles.modeRow,
                  {
                    backgroundColor: on ? theme.surfaceMuted : theme.surface,
                    borderColor: on ? theme.ink : theme.border,
                    borderWidth: on ? 1.5 : 1,
                  },
                ]}
              >
                <View style={[styles.modeGlyph, { backgroundColor: on ? theme.ink : theme.surfaceMuted }]}>
                  <Icon name={m.icon} size={18} color={on ? theme.onInverseSurface : theme.textSecondary} />
                </View>
                <View style={styles.modeCopy}>
                  <AppText variant="titleMedium">{t(m.labelKey as never)}</AppText>
                  <Meta>{t(m.bodyKey as never)}</Meta>
                </View>
                <Icon
                  name={on ? 'check-circle' : 'circle'}
                  size={20}
                  color={on ? theme.ink : theme.border}
                />
              </MotionPressable>
            );
          })}
        </View>
      </Reveal>

      {/* ── 3. The cook's settings ── */}
      <Reveal index={4} style={styles.section}>
        <SectionHeader title={t('partner.servings')} />
        <View style={styles.servings}>
          {[1, 2, 4, 6].map((s) => (
            <Tag key={s} label={`${s}`} selected={servings === s} onPress={() => setServings(s)} />
          ))}
        </View>

        <SectionHeader title={t('partner.dietaryTweaks')} />
        <View style={styles.chips}>
          {DIETARY.map((d) => (
            <Tag
              key={d}
              label={d}
              selected={diet.includes(d)}
              onPress={() => setDiet((prev) => prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d])}
            />
          ))}
        </View>

        <SectionHeader title={t('partner.language')} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
          {VOICE_LANGUAGES.map((l) => (
            <Tag
              key={l.code}
              label={l.nativeLabel}
              selected={language === l.code}
              onPress={() => setLanguage(l.code)}
            />
          ))}
        </ScrollView>
      </Reveal>

      {/* ── 4. Camera and mic ── */}
      <Reveal index={5}>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <SettingRow
            icon="video"
            label={t('partner.cameraSeePot')}
            detail={camera ? t('partner.cameraOn') : t('partner.cameraOff')}
            value={camera}
            onValueChange={setCamera}
          />
          <View style={[styles.rule, { backgroundColor: theme.border }]} />
          <SettingRow
            icon="mic"
            label={t('partner.partnerMic')}
            detail={t('partner.cameraBody')}
            value={mic}
            onValueChange={setMic}
          />
        </View>
      </Reveal>

      {balance ? (
        <Reveal index={6}>
          <View style={[styles.minuteStrip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Icon name="hourglass" size={18} color={theme.textSecondary} />
            <AppText variant="body" style={styles.minuteText}>{minutesLine ?? ''}</AppText>
          </View>
        </Reveal>
      ) : minutesState.loading ? (
        <LoadingLine label={t('partner.checkingPlan')} />
      ) : null}

      <Reveal index={7}>
        <Button
          label={starting ? t('partner.starting') : t('partner.beginSession')}
          variant="action"
          loading={starting}
          disabled={starting || !selectedRecipe}
          onPress={() => void begin()}
          style={styles.stretch}
        />
      </Reveal>
    </Screen>
  );
}

function HeroFact({ icon, value }: { icon: React.ComponentProps<typeof Icon>['name']; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.heroFact}>
      <Icon name={icon} size={14} color={theme.onPhoto} />
      <AppText style={[typeScale.captionStrong, { color: theme.onPhoto }]} numberOfLines={1}>{value}</AppText>
    </View>
  );
}

function SettingRow({ icon, label, detail, value, onValueChange }: {
  icon: 'video' | 'mic'; label: string; detail: string; value: boolean; onValueChange: (v: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.settingRow}>
      <View style={[styles.settingGlyph, { backgroundColor: theme.surfaceMuted }]}>
        <Icon name={icon} size={18} color={theme.textSecondary} />
      </View>
      <View style={styles.settingCopy}>
        <AppText variant="titleMedium">{label}</AppText>
        <Meta>{detail}</Meta>
      </View>
      <Toggle value={value} onValueChange={onValueChange} accessibilityLabel={label} />
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  // The art is drawn on true transparency with indigo outlines, so it reads on
  // both the light page and this screen's transient dark stage.
  heroArt: { width: 180, height: 120, marginBottom: spacing[2] },
  section: { gap: spacing[3] },
  hero: {
    minHeight: 220, borderRadius: radius.card, overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  heroBody: { padding: spacing[4], gap: spacing[2] },
  heroFacts: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3], marginTop: spacing[1] },
  heroFact: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
  rail: { gap: spacing[2], paddingRight: spacing[1] },
  recipeChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1, maxWidth: 200,
  },
  recipeChipText: { maxWidth: 150 },
  modeList: { gap: spacing[2] },
  modeRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, minHeight: 72,
  },
  modeGlyph: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  modeCopy: { flex: 1, gap: 2 },
  servings: { flexDirection: 'row', gap: spacing[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  card: { borderRadius: radius.card, borderWidth: 1, overflow: 'hidden' },
  rule: { height: StyleSheet.hairlineWidth },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4], minHeight: 64 },
  settingGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  settingCopy: { flex: 1, gap: 2 },
  minuteStrip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.control, borderWidth: 1,
  },
  minuteText: { flex: 1 },
  stretch: { alignSelf: 'stretch' },
});