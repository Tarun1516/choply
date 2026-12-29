// After a cook: which dish, how it went and what to change. Choply logs it,
// takes the stock and keeps the lesson; all of it can be undone.
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import EmptyState from '@/components/EmptyState';
import Input from '@/components/Input';
import QuantityStepper from '@/components/QuantityStepper';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen } from '@/components/ui';
import ActionCard from '@/components/automations/ActionCard';
import { getDishes, sendDebrief, type AgentCardData } from '@/lib/automationsApi';
import { spacing } from '@/lib/theme/tokens';

type Dish = { id: string; title: string; servings: number | null };

export default function DebriefScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId?: string }>();
  const [dishes, setDishes] = useState<Dish[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(recipeId ?? null);
  const [search, setSearch] = useState('');
  const [rating, setRating] = useState<number | null>(null);
  const [servings, setServings] = useState<number | null>(null);
  const [changed, setChanged] = useState('');
  const [card, setCard] = useState<AgentCardData | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => getDishes()
    .then((r) => { setDishes(r.dishes); setError(null); })
    .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'));
  useEffect(() => { void load(); }, []);

  const dish = dishes?.find((d) => d.id === picked);
  const shown = (dishes ?? []).filter((d) => d.title.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 12);
  const eaten = servings ?? Math.round(dish?.servings ?? 2);

  const send = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const res = await sendDebrief({ recipeId: picked, servings: eaten, ...(rating ? { rating } : {}), ...(changed.trim() ? { changed: changed.trim() } : {}) });
      setCard(res.card);
    } catch (e) {
      Alert.alert('That did not work', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <AppText variant="display">How did it go?</AppText>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {dishes && dishes.length === 0 ? <EmptyState icon="chef-hat" title="No recipes yet" body="Save a recipe and you can log cooking it here." /> : null}

      {card ? <ActionCard card={card} onChange={setCard} /> : null}

      {!card && dishes && dishes.length > 0 ? (
        <Card>
          <View style={styles.block}>
            {dish ? (
              <>
                <AppText variant="titleMedium">{dish.title}</AppText>
                <Button label="Change dish" variant="quiet" small inline onPress={() => setPicked(null)} />
              </>
            ) : (
              <>
                <Input label="Which dish?" placeholder="Search your recipes" value={search} onChangeText={setSearch} />
                <View style={styles.wrap}>
                  {shown.map((d) => <Chip key={d.id} label={d.title} selected={false} onPress={() => setPicked(d.id)} />)}
                </View>
              </>
            )}
            <Meta>Rating</Meta>
            <View style={styles.wrap}>
              {[1, 2, 3, 4, 5].map((n) => <Chip key={n} label={String(n)} selected={rating === n} onPress={() => setRating(rating === n ? null : n)} />)}
            </View>
            <View style={styles.row}>
              <Meta>Servings eaten</Meta>
              <QuantityStepper value={eaten} min={1} max={60} onChange={setServings} accessibilityLabel="Servings eaten" />
            </View>
            <Input label="What would you change next time?" placeholder="Half the chilli" value={changed} onChangeText={setChanged} multiline />
            <Button label="Save" loading={busy} disabled={!dish} onPress={() => void send()} />
          </View>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing[3] },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
});
