// Cooking Partner setup (FR-3.x). The screen forces the dark stage — this is
// the kitchen-at-night surface — so "Paper & Ink" reads inverted: the page is
// black and a selected plate is paper. Selection is a material change plus a
// check glyph, never a tint. One filled plate: Begin session.
import React, { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Tag from '@/components/Tag';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, StatusPill, Meta } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import Toggle from '@/components/Toggle';
import {
  listRecipes, startPartnerSession, fetchMinutesBalance,
  type RecipeSummary,
} from '@/lib/endpoints';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import Reveal from '@/lib/motion/Reveal';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

const DIETARY = ['Less spicy', 'No onion', 'No garlic', 'Vegan', 'Lower salt'];

export default function PartnerSetupScreen() {
  const theme = useTheme();
  const { recipeId } = useLocalSearchParams<{ recipeId?: string }>();
  const [selectedRecipe, setSelectedRecipe] = useState<string | undefined>(recipeId);
  const [servings, setServings] = useState(2);
  const [camera, setCamera] = useState(true);
  const [mic, setMic] = useState(true);
  const [diet, setDiet] = useState<string[]>([]);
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

  const begin = async () => {
    if (!selectedRecipe) {
      setActionError('Choose a recipe first');
      return;
    }
    setStarting(true);
    setActionError(null);
    try {
      const session = await startPartnerSession({
        recipeId: selectedRecipe,
        servings,
        language: 'en',
        camera,
        dietaryTweaks: diet.length ? diet.join(', ') : undefined,
      });
      router.push({ pathname: '/partner/session/[id]', params: { id: session.id, micOn: String(mic) } });
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <Reveal>
        <View style={styles.heading}>
          <AppText variant="display">Cooking Partner setup</AppText>
          <Meta>Set up once, then cook hands-free.</Meta>
        </View>
      </Reveal>

      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}
      {recipesState.error ? <LoadError message={recipesState.error} onRetry={recipesState.retry} /> : null}
      {recipesState.loading ? <LoadingLine label="Loading recipes…" /> : null}

      <Reveal index={1} style={styles.section}>
        <Card>
          <SectionHeader title="Recipe" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.recipeRail}>
            {recipes.map((r) => {
              const on = selectedRecipe === r.id;
              return (
                <MotionPressable
                  key={r.id}
                  onPress={() => { haptics.selection(); setSelectedRecipe(r.id); }}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${r.title}`}
                  accessibilityState={{ selected: on }}
                  style={[
                    styles.recipeChip,
                    on
                      ? { backgroundColor: theme.ink, borderColor: theme.ink }
                      : { backgroundColor: theme.surface, borderColor: theme.border },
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
          {!recipesState.loading && !recipesState.error && recipes.length === 0 ? (
            <Meta>Add a recipe to your library before starting a session.</Meta>
          ) : null}
          <View style={[styles.rule, { backgroundColor: theme.border }]} />
          <SectionHeader title="Servings" />
          <View style={styles.servings}>
            {[1, 2, 4, 6].map((s) => <Tag key={s} label={`${s}`} selected={servings === s} onPress={() => setServings(s)} />)}
          </View>
        </Card>
      </Reveal>

      <Reveal index={2} style={styles.section}>
        <SectionHeader title="Dietary tweaks" />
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
      </Reveal>

      <Reveal index={3}>
        <Card padded={false}>
          <SettingRow icon="video" label="Camera guidance" detail="Choply watches the pan and checks your steps" value={camera} onValueChange={setCamera} />
          <View style={[styles.rule, { backgroundColor: theme.border, marginVertical: 0 }]} />
          <SettingRow icon="mic" label="Microphone" detail="Speak naturally, Choply listens and replies" value={mic} onValueChange={setMic} />
        </Card>
      </Reveal>

      <Reveal index={4}>
        <Card>
          {minutesState.error ? <Meta>Could not load your plan minutes.</Meta> : null}
          {balance ? (
            <View style={styles.minuteRow}>
              <Icon name="clock" size={18} color={theme.textSecondary} />
              <AppText variant="body" style={styles.minuteText}>
                {balance.totalMinutes < 0
                  ? 'Unlimited partner minutes on your plan'
                  : `${balance.remainingMinutes} of ${balance.totalMinutes} minutes left`}
              </AppText>
            </View>
          ) : <LoadingLine label="Checking your plan…" />}
          <StatusPill icon="check" label="Voice subtitles are always on" tone="ai" />
        </Card>
      </Reveal>

      {/* The screen's one filled plate. */}
      <Button label={starting ? 'Starting…' : 'Begin session'} variant="action" loading={starting} onPress={begin} />
    </Screen>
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
  heading: { gap: spacing[2] },
  section: { gap: spacing[3] },
  rule: { height: 1, marginVertical: spacing[4] },
  recipeRail: { gap: spacing[2], paddingRight: spacing[1] },
  recipeChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.control, borderWidth: 1, maxWidth: 200,
  },
  recipeChipText: { maxWidth: 150 },
  servings: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[3] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  settingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], padding: spacing[4], minHeight: 64 },
  settingGlyph: { width: 36, height: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  settingCopy: { flex: 1, gap: spacing[1] },
  minuteRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], marginBottom: spacing[3] },
  minuteText: { flex: 1 },
});
