// Cook From Pantry: which saved dishes the shelf can make, soonest-to-spoil
// first. Quantities and allergies are worked out on the server, not guessed.
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import EmptyState from '@/components/EmptyState';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen, StatusPill } from '@/components/ui';
import ActionCard from '@/components/automations/ActionCard';
import { getPantryDishes, runRoutine, type AgentCardData, type PantryDish } from '@/lib/automationsApi';
import { spacing } from '@/lib/theme/tokens';

export default function CookFromPantryScreen() {
  const [data, setData] = useState<{ pantryCount: number; recipeCount: number; dishes: PantryDish[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cards, setCards] = useState<Record<string, AgentCardData>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getPantryDishes());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const plan = async (recipeId: string) => {
    setBusy(recipeId);
    try {
      const { card } = await runRoutine('cook_from_pantry', { recipeId });
      if (card) setCards((all) => ({ ...all, [recipeId]: card }));
    } catch (e) {
      Alert.alert('Could not plan that', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <View style={styles.header}>
        <AppText variant="display">Cook from pantry</AppText>
        <Meta>Dishes from your saved recipes that use what you already have. Food that expires soon comes first.</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!data && !error ? <SkeletonList rows={3} /> : null}

      {data && data.pantryCount === 0 ? (
        <EmptyState icon="basket" title="Your pantry is empty" body="Add what you have and Uneats will suggest dishes." actionLabel="Add to pantry" onAction={() => router.push('/pantry/add')} />
      ) : data && data.recipeCount === 0 ? (
        <EmptyState icon="book-open" title="No saved recipes yet" body="Save a few dishes and they will be matched against your pantry." actionLabel="Add a recipe" onAction={() => router.push('/recipe/edit')} />
      ) : data && data.dishes.length === 0 ? (
        <EmptyState icon="chef-hat" title="No match yet" body="None of your saved recipes use what is in the pantry right now." />
      ) : null}

      {data?.dishes.map((dish) => (
        <View key={dish.recipeId} style={styles.header}>
          <Card>
            <View style={styles.body}>
              <AppText variant="titleMedium">{dish.title}</AppText>
              <StatusPill
                icon={dish.missing.length ? 'basket' : 'circle-check'}
                label={dish.missing.length ? `${dish.missing.length} missing` : 'You have everything'}
                tone={dish.missing.length ? 'missing' : 'ok'}
              />
              <Meta>{`Uses: ${dish.have.join(', ')}`}</Meta>
              {dish.missing.length ? <Meta>{`Still needed: ${dish.missing.join(', ')}`}</Meta> : null}
              {dish.usesExpiring.length ? <Meta>{`Expiring soon: ${dish.usesExpiring.join(', ')}`}</Meta> : null}
              <View style={styles.actions}>
                <Button label="Cook it tonight" small inline loading={busy === dish.recipeId} onPress={() => void plan(dish.recipeId)} />
                <Button label="See recipe" variant="quiet" small inline onPress={() => router.push(`/recipe/${dish.recipeId}`)} />
              </View>
            </View>
          </Card>
          {cards[dish.recipeId] ? (
            <ActionCard card={cards[dish.recipeId]!} onChange={(card) => setCards((all) => ({ ...all, [dish.recipeId]: card }))} />
          ) : null}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing[2] },
  body: { gap: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
