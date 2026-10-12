// Recipe index / list (FR-1.7). Shows the user-owned recipes with cover, last
// cooked, and quick actions. Reachable from Library via the existing route
// group; this file powers the "Recipes" tab in the library plus a list view
// other screens can link to.
import { useCallback, useEffect, useState } from 'react';
import { View, Text, FlatList, RefreshControl, Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { listRecipes, type RecipeSummary } from '@/lib/endpoints';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';

export default function RecipeIndexScreen() {
  const theme = useTheme();
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [q, setQ] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (search = q) => {
    try {
      const res = await listRecipes(undefined, search || undefined);
      setRecipes(res.data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.failedToLoad'));
    }
  }, [q]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 12 }}
      data={recipes}
      keyExtractor={(r) => r.id}
      ListHeaderComponent={
        <View style={{ gap: 10 }}>
          <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text }}>{t('library.recipesTab')}</Text>
          <TextInput
            value={q}
            onChangeText={setQ}
            onSubmitEditing={() => void load(q)}
            placeholder={t('library.searchPlaceholder')}
            placeholderTextColor={theme.textSecondary}
            style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 12, padding: 12, backgroundColor: theme.surface, color: theme.text }}
          />
          {error ? <Text style={{ color: theme.error }}>{error}</Text> : null}
        </View>
      }
      ListEmptyComponent={<EmptyState image={Illustrations.manualCreate} title={t('library.emptyRecipes')} />}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/recipe/${item.id}`)}
          accessibilityRole="button"
          accessibilityLabel={item.title}
          style={{ flexDirection: 'row', gap: 12, padding: 14, borderRadius: 16, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <View style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
            {item.coverUrl ? null : <Text style={{ fontSize: 22 }}>🍲</Text>}
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: theme.text }} numberOfLines={1}>{item.title}</Text>
            <Text style={{ color: theme.textSecondary }} numberOfLines={1}>
              {[item.cuisine, item.totalMinutes ? t('library.minShort', { count: item.totalMinutes }) : null, item.servings ? t('library.servingsShort', { count: item.servings }) : null].filter(Boolean).join(' · ')}
            </Text>
            {item.cookCount > 0 ? <Text style={{ color: theme.textSecondary, fontSize: 12 }}>{t('calendar.cooked')}</Text> : null}
          </View>
        </Pressable>
      )}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />}
    />
  );
}
