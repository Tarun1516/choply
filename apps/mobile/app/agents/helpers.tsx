// Host Helper and the Cook's Note: a menu and shopping list for guests, a
// message for whoever cooks, and their reply turned into a list.
import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import DateField from '@/components/DateField';
import Input from '@/components/Input';
import QuantityStepper from '@/components/QuantityStepper';
import { Meta, Screen } from '@/components/ui';
import ActionCard from '@/components/automations/ActionCard';
import { runRoutine, sendCookReply, type AgentCardData } from '@/lib/automationsApi';
import { isoDay } from '@/lib/calendarView';
import { spacing } from '@/lib/theme/tokens';

type Slot = 'host' | 'note' | 'reply';

export default function HelpersScreen() {
  const [date, setDate] = useState(isoDay(new Date()));
  const [guests, setGuests] = useState(6);
  const [vegetarians, setVegetarians] = useState(0);
  const [reply, setReply] = useState('');
  const [cards, setCards] = useState<Partial<Record<Slot, AgentCardData>>>({});
  const [busy, setBusy] = useState<Slot | null>(null);

  const make = async (slot: Slot, work: () => Promise<{ card: AgentCardData | null }>, nothing: string) => {
    setBusy(slot);
    try {
      const { card } = await work();
      if (card) setCards((all) => ({ ...all, [slot]: card }));
      else Alert.alert('Nothing to show', nothing);
    } catch (e) {
      Alert.alert('That did not work', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const shown = (slot: Slot) => cards[slot]
    ? <ActionCard card={cards[slot]!} onChange={(card) => setCards((all) => ({ ...all, [slot]: card }))} />
    : null;

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <AppText variant="display">Guests and cook</AppText>

      <Card>
        <View style={styles.block}>
          <AppText variant="titleMedium">Guests coming</AppText>
          <DateField label="Date" value={date} onChange={setDate} />
          <View style={styles.row}><Meta>Guests</Meta><QuantityStepper value={guests} min={1} max={60} onChange={setGuests} accessibilityLabel="Guests" /></View>
          <View style={styles.row}><Meta>Of them vegetarian</Meta><QuantityStepper value={Math.min(vegetarians, guests)} min={0} max={guests} onChange={setVegetarians} accessibilityLabel="Vegetarian guests" /></View>
          <Button
            label="Plan the menu" loading={busy === 'host'}
            onPress={() => void make('host', () => runRoutine('host_helper', { date, guests, vegetarians: Math.min(vegetarians, guests) }), 'Save a few recipes first and they will be offered here.')}
          />
        </View>
      </Card>
      {shown('host')}

      <Card>
        <View style={styles.block}>
          <AppText variant="titleMedium">Note for your cook</AppText>
          <Meta>Today’s planned dishes, how many to cook for, and what to avoid.</Meta>
          <Button
            label="Write today’s note" variant="support" loading={busy === 'note'}
            onPress={() => void make('note', () => runRoutine('cooks_note'), 'Nothing is planned for today on your calendar.')}
          />
        </View>
      </Card>
      {shown('note')}

      <Card>
        <View style={styles.block}>
          <Input label="What your cook replied" placeholder="No tomatoes, need curd" value={reply} onChangeText={setReply} multiline />
          <Button
            label="Turn into a list" variant="outline" disabled={!reply.trim()} loading={busy === 'reply'}
            onPress={() => void make('reply', () => sendCookReply(reply.trim()), 'No missing items were found in that message.')}
          />
        </View>
      </Card>
      {shown('reply')}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
});
