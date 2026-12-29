// One partner: say what you want, see what is waiting or done, and switch on the
// routines that work on their own. Every routine starts switched off.
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import Input from '@/components/Input';
import Toggle from '@/components/Toggle';
import QuantityStepper from '@/components/QuantityStepper';
import { LoadError } from '@/components/LoadError';
import { Meta, SectionHeader } from '@/components/ui';
import ActionCard from './ActionCard';
import {
  askUneats, clock, getAutomations, runRoutine, saveRoutine,
  type AgentCardData, type Routine,
} from '@/lib/automationsApi';
import { ROUTINES } from '@uneats/shared';
import { getWorkspaceIdSnapshot } from '@/lib/client';
import { spacing } from '@/lib/theme/tokens';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function when(r: Routine): string {
  if (r.cadence === 'event') return 'Whenever something changes';
  const time = clock(r.hour * 60);
  return r.cadence === 'weekly' ? `${DAYS[r.weekday ?? 0]} at ${time}` : `Every day at ${time}`;
}

export default function AutomationsSection() {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [cards, setCards] = useState<AgentCardData[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getAutomations();
      setRoutines(res.routines);
      setCards(res.cards);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const change = async (r: Routine, patch: Partial<Pick<Routine, 'enabled' | 'hour' | 'weekday' | 'auto'>>) => {
    const next = { ...r, ...patch };
    setRoutines((all) => all.map((x) => (x.kind === r.kind ? next : x)));
    try {
      await saveRoutine(r.kind, { enabled: next.enabled, hour: next.hour, weekday: next.weekday, auto: next.auto });
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Try again.');
      void load();
    }
  };

  const runNow = async (kind: string) => {
    setBusy(kind);
    try {
      const res = await runRoutine(kind);
      if (!res.card) Alert.alert('Nothing to do', 'There is nothing for this one right now.');
      await load();
    } catch (e) {
      Alert.alert('Could not run', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const ask_ = async (text: string) => {
    setBusy('ask');
    setReply(null);
    try {
      const res = await askUneats(text);
      if (res.routine) {
        const target = routines.find((r) => r.kind === res.routine!.kind);
        if (!target) return;
        const next = { ...target, enabled: true, hour: res.routine.hour, weekday: res.routine.weekday };
        Alert.alert(`Switch on ${res.routine.label}?`, when(next), [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Switch on', onPress: () => { setAsk(''); void change(target, next); } },
        ]);
        return;
      }
      if (res.ask) setReply(res.ask);
      else if (!res.understood) setReply('I did not follow that. Try “plan my week, veg, 30 minutes” or “what should I buy”.');
      else if (!res.card) setReply('Nothing needs doing for that right now.');
      else {
        setAsk('');
        await load();
      }
    } catch (e) {
      setReply(e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const team = Boolean(getWorkspaceIdSnapshot());
  const waiting = cards.filter((c) => c.status === 'pending');
  const recent = cards.filter((c) => c.status === 'approved' || c.status === 'undone').slice(0, 5);
  const replace = (card: AgentCardData) => setCards((all) => all.map((c) => (c.id === card.id ? card : c)));

  return (
    <View style={styles.section}>
      <Card>
        <View style={styles.block}>
          <Input
            label="What should Uneats do?"
            placeholder="Plan my week, veg, 30 min"
            value={ask}
            onChangeText={setAsk}
            onSubmitEditing={() => { if (ask.trim()) void ask_(ask.trim()); }}
          />
          <View style={styles.tools}>
            {['What should I buy', 'I ate out, rework my plan', 'Use what is expiring'].map((example) => (
              <Chip key={example} label={example} selected={false} onPress={() => void ask_(example)} />
            ))}
          </View>
          {reply ? <Meta>{reply}</Meta> : null}
          <Button label="Do it" small inline loading={busy === 'ask'} disabled={!ask.trim()} onPress={() => void ask_(ask.trim())} />
        </View>
      </Card>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}

      {waiting.length ? <SectionHeader title="Waiting for you" /> : null}
      {waiting.map((c) => <ActionCard key={c.id} card={c} onChange={replace} />)}

      {recent.length ? <SectionHeader title="Recently done" /> : null}
      {recent.map((c) => <ActionCard key={c.id} card={c} onChange={replace} />)}

      <SectionHeader title="Cook tools" />
      <View style={styles.tools}>
        <Button label="Cook from pantry" variant="support" small inline onPress={() => router.push('/pantry/cook')} />
        <Button label="Dinner at 8" variant="support" small inline onPress={() => router.push('/agents/dinner')} />
        <Button label="Guests and cook" variant="support" small inline onPress={() => router.push('/agents/helpers')} />
        <Button label="I cooked something" variant="support" small inline onPress={() => router.push('/agents/debrief')} />
        <Button label="Scan a receipt" variant="support" small inline onPress={() => router.push({ pathname: '/pantry/add', params: { receipt: '1' } })} />
      </View>

      <SectionHeader title="Automations" />

      {routines.filter((r) => team || r.kind !== 'kitchen_shift').map((r) => (
        <Card key={r.kind}>
          <View style={styles.block}>
            <View style={styles.row}>
              <View style={styles.copy}>
                <AppText variant="titleMedium">{r.label}</AppText>
                <Meta>{r.description}</Meta>
                <Meta>{r.enabled ? when(r) : 'Off'}</Meta>
              </View>
              <Toggle value={r.enabled} onValueChange={(enabled) => void change(r, { enabled })} accessibilityLabel={r.label} />
            </View>
            <View style={styles.tools}>
              <Button label="Run now" variant="quiet" small inline loading={busy === r.kind} onPress={() => void runNow(r.kind)} />
              {r.cadence !== 'event' ? (
                <Button label={editing === r.kind ? 'Close' : 'Change time'} variant="quiet" small inline onPress={() => setEditing(editing === r.kind ? null : r.kind)} />
              ) : null}
            </View>
            {r.enabled && ROUTINES.find((x) => x.kind === r.kind)?.auto ? (
              <View style={styles.row}>
                <View style={styles.copy}>
                  <Meta>{!r.auto ? 'Asks you before changing anything.' : team ? 'Run now makes changes you can undo. Scheduled runs ask first.' : 'Makes changes itself. You can undo them.'}</Meta>
                </View>
                <Toggle value={r.auto} onValueChange={(auto) => void change(r, { auto })} accessibilityLabel={`${r.label}: act without asking`} />
              </View>
            ) : null}
            {editing === r.kind ? (
              <View style={styles.block}>
                {r.cadence === 'weekly' ? (
                  <View style={styles.tools}>
                    {DAYS.map((d, i) => <Chip key={d} label={d} selected={r.weekday === i} onPress={() => void change(r, { weekday: i })} />)}
                  </View>
                ) : null}
                <Meta>{`Hour: ${clock(r.hour * 60)}`}</Meta>
                <QuantityStepper value={r.hour} min={0} max={23} onChange={(hour) => void change(r, { hour })} accessibilityLabel="Hour of the day" />
              </View>
            ) : null}
          </View>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing[3] },
  block: { gap: spacing[2] },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  copy: { flex: 1, gap: spacing[1] },
});
