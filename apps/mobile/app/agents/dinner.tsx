// Dinner at 8: pick the dishes and the serving time, get one timeline that
// shares your burners and cooker, and be told when to start each step.
import { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import EmptyState from '@/components/EmptyState';
import QuantityStepper from '@/components/QuantityStepper';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import { clock, getDishes, planDinner, type DinnerPlan } from '@/lib/automationsApi';
import { cancelScheduled, scheduleLocalAt } from '@/lib/notifications';
import { spacing } from '@/lib/theme/tokens';

const ALERT_PREFIX = 'dinner-';
const MAX_ALERTS = 40;

export default function DinnerScreen() {
  const [dishes, setDishes] = useState<Array<{ id: string; title: string; steps: number }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [hour, setHour] = useState(20);
  const [quarter, setQuarter] = useState(0);
  const [burners, setBurners] = useState(2);
  const [cookers, setCookers] = useState(1);
  const [plan, setPlan] = useState<DinnerPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [alerts, setAlerts] = useState(0);

  const load = useCallback(async () => {
    try {
      setDishes((await getDishes()).dishes);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const toggle = (id: string) => {
    setPlan(null);
    setChosen((all) => (all.includes(id) ? all.filter((x) => x !== id) : all.length < 5 ? [...all, id] : all));
  };

  const build = async () => {
    setBusy(true);
    setAlerts(0);
    try {
      setPlan(await planDinner({ recipeIds: chosen, serveAt: hour * 60 + quarter * 15, burners, cookers }));
    } catch (e) {
      Alert.alert('Could not make the timeline', e instanceof Error ? e.message : 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  /** One phone alert at the start of each step, today or tomorrow. */
  const alertMe = async () => {
    if (!plan) return;
    for (let i = 0; i < MAX_ALERTS; i++) await cancelScheduled(`${ALERT_PREFIX}${i}`);
    const serve = new Date();
    serve.setHours(0, plan.serveAt, 0, 0);
    if (serve.getTime() <= Date.now()) serve.setDate(serve.getDate() + 1);
    let set = 0;
    for (const [i, event] of plan.events.slice(0, MAX_ALERTS).entries()) {
      const date = new Date(serve.getTime() - (plan.serveAt - event.start) * 60_000);
      const id = await scheduleLocalAt({ identifier: `${ALERT_PREFIX}${i}`, title: event.dishTitle, body: event.text, date });
      if (id) set += 1;
    }
    setAlerts(set);
    if (!set) Alert.alert('No alerts were set', 'Those times have passed, or this device does not allow alerts.');
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.block}>
        <AppText variant="display">Dinner at 8</AppText>
        <Meta>Choose up to five dishes and when you want to eat. Choply works out what to start and when.</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {dishes && dishes.length === 0 ? (
        <EmptyState icon="book-open" title="No saved recipes yet" body="Save the dishes you cook and pick them here." actionLabel="Add a recipe" onAction={() => router.push('/recipe/edit')} />
      ) : null}

      {dishes?.length ? (
        <>
          <SectionHeader title="Dishes" />
          <View style={styles.chips}>
            {dishes.slice(0, 60).map((d) => <Chip key={d.id} label={d.title} selected={chosen.includes(d.id)} onPress={() => toggle(d.id)} />)}
          </View>

          <Card>
            <View style={styles.block}>
              <AppText variant="titleMedium">{`Serve at ${clock(hour * 60 + quarter * 15)}`}</AppText>
              <View style={styles.row}><Meta>Hour</Meta><QuantityStepper value={hour} min={0} max={23} onChange={(v) => { setHour(v); setPlan(null); }} accessibilityLabel="Serving hour" /></View>
              <View style={styles.row}><Meta>Quarter hours</Meta><QuantityStepper value={quarter} min={0} max={3} onChange={(v) => { setQuarter(v); setPlan(null); }} accessibilityLabel="Serving quarter hours" /></View>
              <View style={styles.row}><Meta>Burners</Meta><QuantityStepper value={burners} min={1} max={6} onChange={(v) => { setBurners(v); setPlan(null); }} accessibilityLabel="Burners" /></View>
              <View style={styles.row}><Meta>Pressure cookers</Meta><QuantityStepper value={cookers} min={1} max={4} onChange={(v) => { setCookers(v); setPlan(null); }} accessibilityLabel="Pressure cookers" /></View>
            </View>
          </Card>
          <Button label="Make my timeline" loading={busy} disabled={!chosen.length} onPress={() => void build()} />
        </>
      ) : null}

      {plan ? (
        <>
          {plan.ahead.length ? (
            <Card>
              <View style={styles.block}>
                <AppText variant="titleMedium">Do these well ahead</AppText>
                {plan.ahead.map((a, i) => <Meta key={i}>{`${a.dishTitle}: ${a.text}`}</Meta>)}
              </View>
            </Card>
          ) : null}
          {plan.withoutSteps.length ? <Meta>{`No timed steps for ${plan.withoutSteps.join(', ')}, so they are not in the timeline.`}</Meta> : null}
          <SectionHeader title={plan.events.length ? `Start at ${clock(plan.startAt)}` : 'Nothing to time'} />
          {plan.events.map((e, i) => (
            <Card key={`${e.dishId}-${i}`}>
              <View style={styles.block}>
                <AppText variant="titleMedium">{`${clock(e.start)} · ${e.dishTitle}`}</AppText>
                <AppText variant="body">{e.text}</AppText>
                <Meta>{`${e.minutes} min${e.resource === 'burner' ? ' on a burner' : e.resource === 'cooker' ? ' in the cooker' : ''}`}</Meta>
              </View>
            </Card>
          ))}
          {plan.events.length ? (
            <Button label={alerts ? `${alerts} alerts set` : 'Alert me at each step'} variant="support" onPress={() => void alertMe()} />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
});
