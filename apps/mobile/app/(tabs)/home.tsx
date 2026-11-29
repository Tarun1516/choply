import React, { useCallback, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, IconButton, StatusPill, Meta } from '@/components/ui';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import { radius } from '@/lib/theme/tokens';
import { listRecipes, listCalendar, type RecipeSummary, type CalendarEntry } from '@/lib/endpoints';
import { useEndpoint } from '@/lib/useEndpoint';
import { LoadError, LoadingLine } from '@/components/LoadError';

const QUICK = [
  { label: 'Voice note', icon: 'mic' as const, route: '/recipe/voice' },
  { label: 'Import link', icon: 'link' as const, route: '/recipe/edit' },
  { label: 'Plan a meal', icon: 'calendar-days' as const, route: '/(tabs)/calendar' },
  { label: 'Ask Choply', icon: 'brain' as const, route: '/(tabs)/ai' },
  { label: 'Agents', icon: 'bot' as const, route: '/agents' },
  { label: 'Inbox', icon: 'bell' as const, route: '/inbox' },
];

export default function HomeScreen() {
  const theme = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const loadData = useCallback(async () => {
    const today = new Date().toISOString().slice(0, 10);
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const [rRes, mRes] = await Promise.all([listRecipes(), listCalendar(today, nextWeek)]);
    return { recipes: (rRes.data || []) as RecipeSummary[], meals: (mRes.data || []) as CalendarEntry[] };
  }, []);
  const { data, loading, error, retry } = useEndpoint(loadData);
  const recipes = data?.recipes ?? [];
  const meals = data?.meals ?? [];

  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <Screen
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); retry(); setRefreshing(false); }} tintColor={theme.primary} />}
    >
      <ChoplyTopBar showBack={false} />

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label="Loading your recipes…" /> : null}

      <View style={styles.intro}>
        <Meta>{date}</Meta>
        <AppText variant="display" style={styles.headline}>Good to see you</AppText>
        <AppText variant="body" tone="secondary" style={styles.introBody}>
          Your recipes, your week, and a partner at the stove.
        </AppText>
      </View>

      {/* The one warm moment: a solid saffron action plate, no gradient. */}
      <Pressable
        onPress={() => router.push('/partner/setup')}
        accessibilityRole="button"
        accessibilityLabel="Start Cooking Partner"
        style={({ pressed }) => [styles.hero, { backgroundColor: pressed ? theme.secondaryPressed : theme.secondary }]}
      >
        <View style={styles.heroTop}>
          <View style={[styles.heroGlyph, { backgroundColor: 'rgba(255,255,255,0.18)' }]}>
            <Icon name="chef-hat" size={22} color={theme.onSecondary} />
          </View>
          <View style={styles.heroCopy}>
            <AppText style={[typeScale.titleMedium, { color: theme.onSecondary }]}>Start Cooking Partner</AppText>
            <AppText style={[typeScale.caption, { color: theme.onPrimary, opacity: 0.85 }]}>
              Voice, vision, timers and step-by-step guidance
            </AppText>
          </View>
          <Icon name="chevron-right" size={20} color={theme.onSecondary} />
        </View>
      </Pressable>

      <View style={styles.quickRow}>
        {QUICK.map((q) => (
          <Pressable
            key={q.label}
            onPress={() => router.push(q.route as never)}
            accessibilityRole="button"
            accessibilityLabel={q.label}
            style={({ pressed }) => [styles.quick, { backgroundColor: theme.surface, borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}
          >
            <View style={[styles.quickGlyph, { backgroundColor: theme.inkSoft }]}>
              <Icon name={q.icon} size={18} color={theme.primary} />
            </View>
            <AppText style={[typeScale.captionStrong, { color: theme.text }]}>{q.label}</AppText>
          </Pressable>
        ))}
      </View>

      <View style={styles.sectionBlock}>
        <SectionHeader title="Cooking this week" action="Calendar" onAction={() => router.push('/(tabs)/calendar')} />
        {meals.length === 0 ? (
          <Card>
            <View style={styles.emptyRow}>
              <Icon name="calendar-days" size={22} color={theme.textSecondary} />
              <View style={styles.emptyCopy}>
                <AppText variant="titleMedium">Nothing planned yet</AppText>
                <Meta>Pick a recipe and give it a day on the calendar.</Meta>
              </View>
            </View>
          </Card>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.mealRail}>
            {meals.slice(0, 6).map((m) => (
              <Pressable
                key={m.id}
                onPress={() => router.push('/(tabs)/calendar')}
                accessibilityRole="button"
                accessibilityLabel={`${m.title || 'Recipe'} on ${m.date}`}
                style={[styles.mealCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
              >
                <View style={styles.mealTop}>
                  <StatusPill icon="clock" label={m.slot} tone="warn" />
                  <Meta tabular>{m.date.slice(5)}</Meta>
                </View>
                <AppText numberOfLines={2} variant="titleMedium" style={styles.mealTitle}>
                  {m.title || 'Planned recipe'}
                </AppText>
                <Meta tabular>{m.servings} servings</Meta>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>

      <View style={styles.sectionBlock}>
        <SectionHeader title="Recently saved" action="All recipes" onAction={() => router.push('/(tabs)/library')} />
        {recipes.length === 0 ? (
          <Card>
            <View style={styles.emptyRow}>
              <Icon name="book-open" size={22} color={theme.textSecondary} />
              <View style={styles.emptyCopy}>
                <AppText variant="titleMedium">Your library is empty</AppText>
                <Meta>Import a social post, record a voice note, or write your own.</Meta>
              </View>
              <IconButton name="plus" label="Add recipe" onPress={() => router.push('/recipe/edit')} tone="ink" />
            </View>
          </Card>
        ) : (
          <View style={styles.recipeList}>
            {recipes.slice(0, 5).map((r) => (
              <Pressable
                key={r.id}
                onPress={() => router.push(`/recipe/${r.id}`)}
                accessibilityRole="button"
                accessibilityLabel={r.title}
                style={({ pressed }) => [styles.recipeRow, { borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}
              >
                <View style={styles.recipeMain}>
                  <AppText numberOfLines={2} variant="titleMedium">{r.title}</AppText>
                  <Meta tabular>
                    {[r.cuisine, r.totalMinutes ? `${r.totalMinutes} min` : null, r.servings ? `${r.servings} servings` : null].filter(Boolean).join('  ·  ') || 'Recipe'}
                  </Meta>
                </View>
                <Icon name="chevron-right" size={18} color={theme.textSecondary} />
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  intro: { gap: 8 },
  headline: { marginTop: 4 },
  introBody: { marginTop: 4 },
  hero: { borderRadius: radius.card, padding: 20, minHeight: 96, justifyContent: 'center' },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroGlyph: { width: 44, height: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1, gap: 4 },
  quickRow: { flexDirection: 'row', gap: 8 },
  quick: { flex: 1, minHeight: 84, borderRadius: radius.card, borderWidth: 1, padding: 12, alignItems: 'flex-start', gap: 8 },
  quickGlyph: { width: 32, height: 32, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  sectionBlock: { gap: 12 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  emptyCopy: { flex: 1, gap: 4 },
  mealRail: { gap: 12, paddingRight: 4 },
  mealCard: { width: 176, minHeight: 116, borderRadius: radius.card, borderWidth: 1, padding: 14, gap: 8 },
  mealTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  mealTitle: { flexGrow: 1 },
  recipeList: { gap: 8 },
  recipeRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1 },
  recipeMain: { flex: 1, gap: 4 },
});
