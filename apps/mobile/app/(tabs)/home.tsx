import React, { useCallback, useState } from 'react';
import { View, ScrollView, StyleSheet, RefreshControl, Image } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import { Screen, SectionHeader, Meta } from '@/components/ui';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation, gradientDirections, gradients } from '@/lib/theme/surfaces';
import { listRecipes, listCalendar, type RecipeSummary, type CalendarEntry } from '@/lib/endpoints';
import { useEndpoint } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { readPinnedAgents, type PinnedAgent } from '@/lib/homeAgentPins';

const QUICK = [
  { label: 'Voice note', icon: 'mic' as const, route: '/recipe/voice' },
  { label: 'Import link', icon: 'link' as const, route: '/recipe/edit' },
  { label: 'Plan a meal', icon: 'calendar-days' as const, route: '/(tabs)/calendar' },
  { label: 'Ask Choply', icon: 'brain' as const, route: '/(tabs)/ai', ai: true },
];

/** Monday-first week, because a cooking week is a plan and not a calendar page. */
const DAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function HomeScreen() {
  const theme = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  // Agents the cook pinned from the hub ("Add to home page"). Re-read on every
  // focus so a pin made on the hub is here the moment they come back.
  const [homeAgents, setHomeAgents] = useState<PinnedAgent[]>([]);
  useFocusEffect(useCallback(() => { void readPinnedAgents().then(setHomeAgents); }, []));
  const loadData = useCallback(async () => {
    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const [rRes, mRes] = await Promise.all([listRecipes(), listCalendar(today, nextWeek)]);
    return { recipes: (rRes.data || []) as RecipeSummary[], meals: (mRes.data || []) as CalendarEntry[] };
  }, []);
  const { data, loading, error, retry } = useEndpoint(loadData);
  // Same rule as the library: returning from a save shows the new recipe
  // instead of the snapshot taken when the tab first mounted.
  useFocusEffect(useCallback(() => { retry(); }, [retry]));
  const recipes = data?.recipes ?? [];
  const meals = data?.meals ?? [];
  const nextMeal = meals[0];

  const today = new Date();
  const isoToday = today.toISOString().slice(0, 10);
  const date = today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const hero = gradients(theme, theme.mode).hero;

  // The week as data: seven dots, filled where a meal is planned. This is the
  // hero's one signature idea — a monochrome surface cannot sell an image, so
  // it sells the *week*, which is the thing the screen is actually about.
  const mealDays = new Set(meals.map((m) => (m.date ?? '').slice(0, 10)));
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    // Monday-first: JS Sunday is 0, so shift to 0 = Monday.
    d.setDate(today.getDate() - ((today.getDay() + 6) % 7) + i);
    const iso = d.toISOString().slice(0, 10);
    return { iso, day: d.getDate(), initial: DAY_INITIALS[i] ?? '', planned: mealDays.has(iso), isToday: iso === isoToday };
  });
  const plannedCount = week.filter((w) => w.planned).length;

  return (
    <Screen topInset={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => { setRefreshing(true); retry(); setRefreshing(false); }}
          tintColor={theme.primary}
        />
      }
          >
      <ChoplyTopBar showBack={false} />

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label="Loading your recipes…" /> : null}

      {/* ── Hero ──────────────────────────────────────────────────────────
          The one dark surface on the screen, and the only place a filled plate
          is allowed. Lit from the top-left with a single white glow: in a
          monochrome world, "two lights" means two *values*, not two hues. */}
      <Reveal>
        <View style={[styles.heroShell, elevation(2, theme, theme.mode)]}>
          {/* The ink base is painted on the container as well as by the
              gradient: if the gradient fails to paint (or a child lays out past
              it), white hero labels must still land on ink, not on paper. */}
          <View style={[styles.heroClip, { backgroundColor: theme.inverseSurface }]}>
            <LinearGradient colors={hero} {...gradientDirections.diagonal} style={StyleSheet.absoluteFill} />
            <View pointerEvents="none" style={[styles.glow, styles.glowLight]} />

            <View style={styles.heroBody}>
              <AppText style={[typeScale.display, styles.heroTitle, { color: theme.onPrimary }]}>
                What&rsquo;s cooking?
              </AppText>
              <AppText style={[typeScale.body, styles.heroSub, { color: theme.onInverseSurfaceMuted }]}>
                Your recipes, your week, and a partner at the stove.
              </AppText>

              {/* The week widget — the hero's one distinctive element. */}
              <View style={styles.weekStrip}>
                {week.map((d) => (
                  <View key={d.iso} style={styles.weekCell}>
                    <AppText style={[typeScale.caption, styles.weekInitial, { color: theme.onInverseSurface }]}>
                      {d.initial}
                    </AppText>
                    <View
                      style={[
                        styles.weekDot,
                        {
                          backgroundColor: d.planned ? theme.onPrimary : 'transparent',
                          borderColor: d.isToday ? theme.onPrimary : 'rgba(255,255,255,0.28)',
                          borderWidth: d.isToday ? 2 : 1,
                          opacity: d.planned || d.isToday ? 1 : 0.7,
                        },
                      ]}
                    >
                      <AppText
                        style={[
                          typeScale.caption,
                          styles.weekNum,
                          { color: d.planned ? theme.primary : theme.onPrimary },
                        ]}
                      >
                        {d.day}
                      </AppText>
                    </View>
                  </View>
                ))}
              </View>

              <View style={styles.heroFoot}>
                <View style={styles.heroMeta}>
                  <Icon name="clock" size={14} color={theme.onInverseSurfaceMuted} />
                  <AppText style={[typeScale.caption, { color: theme.onInverseSurfaceMuted }]} numberOfLines={1}>
                    {plannedCount === 0
                      ? date
                      : `${plannedCount} ${plannedCount === 1 ? 'meal' : 'meals'} planned${nextMeal?.title ? ` · ${nextMeal.title}` : ''}`}
                  </AppText>
                </View>

                <View style={styles.heroActions}>
                  <Button
                    label="Start cooking"
                    variant="inverse"
                    onPress={() => router.push('/partner/setup')}
                  />
                  <MotionPressable
                    onPress={() => { haptics.selection(); router.push('/(tabs)/calendar'); }}
                    accessibilityRole="button"
                    accessibilityLabel="Plan a meal"
                    style={styles.heroGhost}
                  >
                    <AppText style={[typeScale.captionStrong, { color: theme.onPrimary }]}>Plan a meal</AppText>
                    <Icon name="arrow-right" size={14} color={theme.onPrimary} />
                  </MotionPressable>
                </View>
              </View>
            </View>
          </View>
        </View>
      </Reveal>

      {/* ── Quick actions ─────────────────────────────────────────────────
          One plate with four divided segments, not four identical cards. Four
          equal cards would make the actions look like content; a single rule-
          divided row reads as a tool palette, which is what it is. */}
      <Reveal index={1}>
        <View style={[styles.quickPlate, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}>
          {QUICK.map((q, i) => (
            <React.Fragment key={q.label}>
              {i > 0 ? <View style={[styles.quickRule, { backgroundColor: theme.border }]} /> : null}
              <MotionPressable
                onPress={() => { haptics.selection(); router.push(q.route as never); }}
                accessibilityRole="button"
                accessibilityLabel={q.label}
                style={styles.quick}
              >
                <Icon name={q.icon} size={20} color={q.ai ? theme.ai : theme.text} />
                <AppText style={[typeScale.caption, styles.quickLabel, { color: theme.textSecondary }]} numberOfLines={2}>
                  {q.label}
                </AppText>
              </MotionPressable>
            </React.Fragment>
          ))}
        </View>
      </Reveal>

      {/* ── Your agents ──────────────────────────────────────────────────
          Pinned from the Agent Hub. This row is the "home page" half of that
          prompt; the home-screen half installs the app/shortcut itself. */}
      {homeAgents.length > 0 ? (
        <Reveal index={1}>
          <View style={styles.sectionBlock}>
            <SectionHeader title="Your agents" action="Agent Hub" onAction={() => router.push('/agents')} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
              {homeAgents.map((a) => (
                <MotionPressable
                  key={a.type}
                  onPress={() => { haptics.selection(); router.push(`/agents/${a.type}` as never); }}
                  accessibilityRole="button"
                  accessibilityLabel={a.name}
                  style={[styles.agentChip, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}
                >
                  <View style={[styles.agentGlyph, { backgroundColor: theme.inkSoft }]}>
                    <Icon name="bot" size={16} color={theme.text} />
                  </View>
                  <AppText style={[typeScale.captionStrong, { color: theme.text }]} numberOfLines={1}>{a.name}</AppText>
                </MotionPressable>
              ))}
            </ScrollView>
          </View>
        </Reveal>
      ) : null}

      {/* ── Cooking this week ────────────────────────────────────────── */}
      <Reveal index={2} style={styles.sectionBlock}>
        <SectionHeader title="Cooking this week" action="Calendar" onAction={() => router.push('/(tabs)/calendar')} />
        {meals.length === 0 ? (
          <MotionPressable
            onPress={() => router.push('/(tabs)/calendar')}
            accessibilityRole="button"
            accessibilityLabel="Plan your first meal"
            style={[styles.emptyPlate, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={[styles.emptyGlyph, { backgroundColor: theme.inkSoft }]}>
              <Icon name="calendar-days" size={20} color={theme.text} />
            </View>
            <View style={styles.emptyCopy}>
              <AppText variant="titleMedium">Nothing planned yet</AppText>
              <Meta>Give a recipe a day and it shows up here.</Meta>
            </View>
            <Icon name="plus" size={18} color={theme.textSecondary} />
          </MotionPressable>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.rail}>
            {meals.slice(0, 8).map((m) => {
              const day = new Date(m.date);
              const valid = !Number.isNaN(day.getTime());
              const isToday = valid && day.toISOString().slice(0, 10) === isoToday;
              return (
                <MotionPressable
                  key={m.id}
                  onPress={() => { haptics.selection(); router.push('/(tabs)/calendar'); }}
                  accessibilityRole="button"
                  accessibilityLabel={`${m.title || 'Recipe'} on ${m.date}`}
                  style={[styles.mealCard, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}
                >
                  <View style={styles.mealTop}>
                    {/* Today is the filled disc; every other day is a quiet one. */}
                    <View
                      style={[
                        styles.dayChip,
                        { backgroundColor: isToday ? theme.ink : theme.surfaceMuted },
                      ]}
                    >
                      <AppText style={[typeScale.title, styles.dayNum, { color: isToday ? theme.onInverseSurface : theme.text }]}>
                        {valid ? day.getDate() : m.date.slice(-2)}
                      </AppText>
                      <AppText style={[typeScale.caption, styles.dayDow, { color: isToday ? theme.onInverseSurface : theme.textSecondary }]}>
                        {valid ? day.toLocaleDateString(undefined, { weekday: 'short' }) : ''}
                      </AppText>
                    </View>
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{m.slot}</AppText>
                  </View>
                  <AppText numberOfLines={2} variant="titleMedium" style={styles.mealTitle}>
                    {m.title || 'Planned recipe'}
                  </AppText>
                  <Meta tabular>{m.servings} servings</Meta>
                </MotionPressable>
              );
            })}
          </ScrollView>
        )}
      </Reveal>

      {/* ── Recently saved ──────────────────────────────────────────── */}
      <Reveal index={3} style={styles.sectionBlock}>
        <SectionHeader title="Recently saved" action="All recipes" onAction={() => router.push('/(tabs)/library')} />
        {recipes.length === 0 ? (
          <MotionPressable
            onPress={() => router.push('/recipe/edit')}
            accessibilityRole="button"
            accessibilityLabel="Add your first recipe"
            style={[styles.emptyPlate, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={[styles.emptyGlyph, { backgroundColor: theme.inkSoft }]}>
              <Icon name="book-open" size={20} color={theme.text} />
            </View>
            <View style={styles.emptyCopy}>
              <AppText variant="titleMedium">Your library is empty</AppText>
              <Meta>Import a post, record a voice note, or write your own.</Meta>
            </View>
            <Icon name="plus" size={18} color={theme.textSecondary} />
          </MotionPressable>
        ) : (
          <View style={styles.recipeList}>
            {recipes.slice(0, 4).map((r) => (
              <MotionPressable
                key={r.id}
                onPress={() => { haptics.selection(); router.push(`/recipe/${r.id}`); }}
                accessibilityRole="button"
                accessibilityLabel={r.title}
                style={[styles.recipeRow, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}
              >
                {r.coverUrl ? (
                  <Image source={{ uri: r.coverUrl }} style={styles.thumb} accessibilityIgnoresInvertColors />
                ) : (
                  <View style={[styles.thumb, styles.thumbFallback, { backgroundColor: theme.surfaceMuted }]}>
                    <Icon name="chef-hat" size={22} color={theme.textSecondary} />
                  </View>
                )}
                <View style={styles.recipeMain}>
                  <AppText numberOfLines={2} variant="titleMedium">{r.title}</AppText>
                  <Meta tabular>
                    {[
                      r.cuisine,
                      r.totalMinutes ? `${r.totalMinutes} min` : null,
                      r.servings ? `${r.servings} servings` : null,
                    ].filter(Boolean).join('  ·  ') || 'Recipe'}
                  </Meta>
                </View>
                <Icon name="chevron-right" size={18} color={theme.textSecondary} />
              </MotionPressable>
            ))}
          </View>
        )}
      </Reveal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // Hero
  heroShell: { borderRadius: radius.sheet, backgroundColor: 'transparent' },
  heroClip: { borderRadius: radius.sheet, overflow: 'hidden' },
  glow: { position: 'absolute', borderRadius: radius.pill },
  glowLight: { width: 300, height: 300, right: -110, top: -150, backgroundColor: 'rgba(255,255,255,0.09)' },
  heroBody: { padding: spacing[5], paddingTop: spacing[6], gap: spacing[2], minHeight: 244, justifyContent: 'flex-end' },
  heroTitle: { letterSpacing: -0.6 },
  heroSub: { maxWidth: 290 },

  // The week widget
  weekStrip: { flexDirection: 'row', gap: spacing[1], marginTop: spacing[4] },
  weekCell: { flex: 1, alignItems: 'center', gap: 5 },
  // One opaque white: this used to stack 0.72 alpha with 0.70 opacity and
  // rendered at ~50% effective on the hero's ink.
  weekInitial: { fontSize: 10 },
  weekDot: { width: 30, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  weekNum: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },

  heroFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3], marginTop: spacing[3], flexWrap: 'wrap' },
  heroMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: spacing[4] },
  heroGhost: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 44 },

  // Quick actions — one plate, four divided segments
  quickPlate: {
    flexDirection: 'row', alignItems: 'stretch',
    borderRadius: radius.card, borderWidth: 1, overflow: 'hidden',
  },
  quick: { flex: 1, minHeight: 84, paddingVertical: spacing[3], paddingHorizontal: spacing[2], alignItems: 'center', justifyContent: 'center', gap: spacing[2] },
  quickRule: { width: 1, marginVertical: spacing[3] },
  quickLabel: { textAlign: 'center', fontWeight: '600', lineHeight: 15 },

  // Sections
  sectionBlock: { gap: spacing[3] },
  agentChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[3], minHeight: 44, borderRadius: radius.pill, borderWidth: 1,
  },
  agentGlyph: { width: 26, height: 26, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  rail: { gap: spacing[3], paddingRight: spacing[1], paddingBottom: spacing[1] },
  mealCard: {
    width: 168, minHeight: 136, borderRadius: radius.card, borderWidth: 1,
    padding: spacing[3], gap: spacing[2],
  },
  mealTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  dayChip: {
    width: 46, height: 46, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center',
  },
  dayNum: { fontSize: 20, lineHeight: 22, fontVariant: ['tabular-nums'] },
  dayDow: { fontSize: 10, lineHeight: 12, textTransform: 'uppercase', letterSpacing: 0.6 },
  mealTitle: { flexGrow: 1 },

  // Empty plates
  emptyPlate: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[3], borderRadius: radius.card, borderWidth: 1, minHeight: 76,
  },
  emptyGlyph: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  emptyCopy: { flex: 1, gap: 2 },

  // Recently saved
  recipeList: { gap: spacing[2] },
  recipeRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    padding: spacing[2], borderRadius: radius.card, borderWidth: 1, minHeight: 84,
  },
  thumb: { width: 68, height: 68, borderRadius: radius.control },
  thumbFallback: { alignItems: 'center', justifyContent: 'center' },
  recipeMain: { flex: 1, gap: 3 },
});
