// Kitchen agents screen — one place for the agents that do arithmetic on the
// cooks behalf: meal plan, shopping list, swaps, scaling, multi-step plans
// and the scheduled digests.
//
// Design rules this screen keeps:
//   * nothing mutates without an explicit tap (plan steps start pending),
//   * every number the cook sees carries its own arithmetic,
//   * failures stay on screen next to the action that failed.
import { isoDay } from '@/lib/calendarView';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Chip from '@/components/Chip';
import Input from '@/components/Input';
import Toggle from '@/components/Toggle';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { LoadError } from '@/components/LoadError';
import { Meta, Screen, SectionHeader } from '@/components/ui';
import UnitIcon from '@/components/UnitIcon';
import { listRecipes, type RecipeSummary } from '@/lib/endpoints';
import * as kitchen from '@/lib/kitchenAgentsApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';

type TabKey = 'meal' | 'shopping' | 'swaps' | 'scale' | 'plans' | 'schedule';

/** Labels resolve inside the component so a language switch relabels the row
 *  immediately instead of waiting for the next cold boot. */
const TAB_KEYS: Array<{ key: TabKey; labelKey: 'kitchen.tabMealPlan' | 'kitchen.tabShopping' | 'kitchen.tabSwaps' | 'kitchen.tabScale' | 'kitchen.tabPlans' | 'kitchen.tabSchedule' }> = [
  { key: 'meal', labelKey: 'kitchen.tabMealPlan' },
  { key: 'shopping', labelKey: 'kitchen.tabShopping' },
  { key: 'swaps', labelKey: 'kitchen.tabSwaps' },
  { key: 'scale', labelKey: 'kitchen.tabScale' },
  { key: 'plans', labelKey: 'kitchen.tabPlans' },
  { key: 'schedule', labelKey: 'kitchen.tabSchedule' },
];

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** ISO date (YYYY-MM-DD) of the next Monday, which is what a cook means by
 *  "this week" when they open the plan on a Thursday. */
function nextMondayIso(): string {
  const d = new Date();
  const delta = (8 - d.getDay()) % 7 || 7;
  d.setDate(d.getDate() + delta);
  return isoDay(d);
}

function isoToLabel(iso: string): string {
  const d = new Date(iso + 'T00:00:00Z');
  return DAYS[d.getUTCDay()] + ' ' + iso.slice(8, 10);
}

export default function KitchenAgentsScreen() {
  const theme = useTheme();
  const [tab, setTab] = useState<TabKey>('meal');
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadRecipes = useCallback(async () => {
    try {
      const res = await listRecipes(undefined, undefined, {});
      setRecipes(res.data.slice(0, 40));
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, []);

  useEffect(() => {
    void loadRecipes();
  }, [loadRecipes]);

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <AppText variant="title" style={{ marginBottom: spacing[1] }}>{t('kitchen.title')}</AppText>
      <AppText variant="body" style={{ color: theme.textSecondary, marginBottom: spacing[3] }}>
        {t('kitchen.subtitle')}
      </AppText>

      <View style={styles.tabRow}>
        {TAB_KEYS.map((item) => (
          <Chip
            key={item.key}
            label={t(item.labelKey)}
            selected={tab === item.key}
            onPress={() => setTab(item.key)}
          />
        ))}
      </View>

      {error ? <LoadError message={error} onRetry={() => { setError(null); void loadRecipes(); }} /> : null}

      {tab === 'meal' ? <MealPlanPanel recipes={recipes} onError={setError} /> : null}
      {tab === 'shopping' ? <ShoppingPanel recipes={recipes} onError={setError} /> : null}
      {tab === 'swaps' ? <SwapsPanel onError={setError} /> : null}
      {tab === 'scale' ? <ScalePanel recipes={recipes} onError={setError} /> : null}
      {tab === 'plans' ? <PlansPanel onError={setError} /> : null}
      {tab === 'schedule' ? <SchedulePanel onError={setError} /> : null}
    </Screen>
  );
}

// ── 11. Meal-plan agent ─────────────────────────────────────────────────

function MealPlanPanel({ recipes, onError }: { recipes: RecipeSummary[]; onError: (m: string) => void }) {
  const theme = useTheme();
  const [weekStart, setWeekStart] = useState<string>(nextMondayIso());
  const [budget, setBudget] = useState('45');
  const [servings, setServings] = useState('2');
  const [plan, setPlan] = useState<kitchen.MealPlanResult | null>(null);
  const [busy, setBusy] = useState(false);

  const build = useCallback(async () => {
    setBusy(true);
    try {
      const res = await kitchen.mealPlanAgent({
        weekStart,
        prepTimeBudgetMin: Number(budget) || 45,
        householdServings: Number(servings) || 2,
      });
      setPlan(res);
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [weekStart, budget, servings, onError]);

  const addWeek = useCallback(async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const res = await kitchen.applyMealPlan({ weekStart: plan.weekStart, days: plan.days });
      Alert.alert(t('kitchen.tabMealPlan'), t('kitchen.addedWeek', { count: String(res.created) }));
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [plan, onError]);

  return (
    <View style={{ gap: spacing[3] }}>
      <Card>
        <Input label={t('kitchen.weekStart')} value={weekStart} onChangeText={setWeekStart} placeholder="2026-01-05" />
        <Input label={t('kitchen.prepBudget')} value={budget} onChangeText={setBudget} keyboardType="number-pad" />
        <Input label={t('kitchen.servings')} value={servings} onChangeText={setServings} keyboardType="number-pad" />
        <Button label={busy ? t('kitchen.generating') : t('kitchen.generate')} onPress={build} loading={busy} />
        {recipes.length === 0 ? <Meta>{t('library.empty')}</Meta> : null}
      </Card>

      {plan ? (
        <Card>
          <SectionHeader title={t('kitchen.tabMealPlan')} />
          <Meta>{t('kitchen.totalPrep', { minutes: String(plan.totalPrepMinutes) })}</Meta>
          {plan.days.map((day) => (
            <View key={day.day} style={[styles.row, { borderColor: theme.border }]}>
              <AppText variant="caption" style={{ color: theme.textSecondary, width: 56 }}>
                {isoToLabel(day.date)}
              </AppText>
              <View style={{ flex: 1 }}>
                <AppText variant="body">{day.title}</AppText>
                {day.leftoverOf ? (
                  <Meta>{t('kitchen.leftoverDay', { day: day.leftoverOf })}</Meta>
                ) : (
                  <Meta>{String(day.prepMinutes)} min, {String(day.servings)} {t('calendar.servings')}</Meta>
                )}
              </View>
            </View>
          ))}
          {plan.withinBudget ? null : (
            <AppText variant="caption" style={{ color: theme.warning }}>{t('kitchen.overBudget')}</AppText>
          )}
          <Button label={t('kitchen.addWeek')} onPress={addWeek} loading={busy} style={{ marginTop: spacing[3] }} />
        </Card>
      ) : null}
    </View>
  );
}

// ── 10. Shopping-list agent ─────────────────────────────────────────────

function ShoppingPanel({ recipes, onError }: { recipes: RecipeSummary[]; onError: (m: string) => void }) {
  const theme = useTheme();
  const [selected, setSelected] = useState<string[]>([]);
  const [plan, setPlan] = useState<kitchen.ShoppingPlanResult | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const build = useCallback(async () => {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      setPlan(await kitchen.shoppingPlanAgent({ recipeIds: selected, createCart: true }));
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [selected, onError]);

  return (
    <View style={{ gap: spacing[3] }}>
      <Card>
        <SectionHeader title={t('kitchen.scaleRecipe')} />
        <View style={styles.chipWrap}>
          {recipes.slice(0, 12).map((r) => (
            <Chip key={r.id} label={r.title} selected={selected.includes(r.id)} onPress={() => toggle(r.id)} />
          ))}
        </View>
        <Button label={t('kitchen.createCart')} onPress={build} loading={busy} disabled={selected.length === 0} />
      </Card>

      {plan ? (
        <Card>
          <Meta>{plan.totalItems > 0 ? t('kitchen.shoppingItems', { count: String(plan.totalItems) }) : t('kitchen.shoppingEmpty')}</Meta>
          {plan.coveredByPantry > 0 ? <Meta>{t('kitchen.coveredByPantry', { count: String(plan.coveredByPantry) })}</Meta> : null}
          {plan.aisles.map((group) => (
            <View key={group.aisle} style={{ marginTop: spacing[3] }}>
              <AppText variant="captionStrong" style={{ color: theme.textSecondary }}>{group.aisle}</AppText>
              {group.items.map((item) => (
                <View key={item.aisle + item.name} style={styles.row}>
                  <AppText variant="body" style={{ flex: 1 }}>{item.name}</AppText>
                  <UnitIcon unit={item.unit} size={14} />
                  <AppText variant="caption" style={{ color: theme.textSecondary }}>
                    {String(item.quantity)} {item.unit}
                  </AppText>
                </View>
              ))}
            </View>
          ))}
          {plan.cartId ? (
            <Button
              label={t('kitchen.openCart')}
              onPress={() => router.push('/shopping/cart/' + plan.cartId)}
              style={{ marginTop: spacing[3] }}
            />
          ) : null}
        </Card>
      ) : (
        <EmptyState image={Illustrations.shoppingAgent} title={t('kitchen.tabShopping')} body={t('kitchen.shoppingEmpty')} />
      )}
    </View>
  );
}

// ── 12. Substitution agent ──────────────────────────────────────────────

function SwapsPanel({ onError }: { onError: (m: string) => void }) {
  const theme = useTheme();
  const [ingredient, setIngredient] = useState('');
  const [swaps, setSwaps] = useState<kitchen.Substitute[] | null>(null);
  const [busy, setBusy] = useState(false);

  const find = useCallback(async () => {
    if (!ingredient.trim()) return;
    setBusy(true);
    try {
      const res = await kitchen.substitutionAgent({ ingredient: ingredient.trim() });
      setSwaps(res.swaps);
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [ingredient, onError]);

  return (
    <View style={{ gap: spacing[3] }}>
      <Card>
        <Input
          label={t('kitchen.swapsIngredient')}
          value={ingredient}
          onChangeText={setIngredient}
          placeholder="ghee"
          returnKeyType="search"
          onSubmitEditing={find}
        />
        <Button label={t('kitchen.swapsFind')} onPress={find} loading={busy} />
      </Card>
      {swaps && swaps.length === 0 ? <Meta>{t('kitchen.swapsNone')}</Meta> : null}
      {(swaps ?? []).map((s) => (
        <Card key={s.name + s.ratio}>
          <AppText variant="body">{s.name}</AppText>
          <Meta>{t('kitchen.swapRatio')}: {s.ratio}</Meta>
          <AppText variant="caption" style={{ color: theme.textSecondary, marginTop: spacing[1] }}>
            {s.tasteImpact}
          </AppText>
        </Card>
      ))}
    </View>
  );
}

// ── 13. Scale / convert agent ───────────────────────────────────────────

function ScalePanel({ recipes, onError }: { recipes: RecipeSummary[]; onError: (m: string) => void }) {
  const theme = useTheme();
  const [recipeId, setRecipeId] = useState<string | null>(null);
  const [target, setTarget] = useState('4');
  const [result, setResult] = useState<kitchen.ScaledRecipeResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (!recipeId) return;
    setBusy(true);
    try {
      setResult(await kitchen.scaleAgent({ recipeId, targetServings: Number(target) || 2 }));
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [recipeId, target, onError]);

  return (
    <View style={{ gap: spacing[3] }}>
      <Card>
        <SectionHeader title={t('kitchen.scaleRecipe')} />
        <View style={styles.chipWrap}>
          {recipes.slice(0, 12).map((r) => (
            <Chip key={r.id} label={r.title} selected={recipeId === r.id} onPress={() => setRecipeId(r.id)} />
          ))}
        </View>
        <Input label={t('kitchen.scaleTo')} value={target} onChangeText={setTarget} keyboardType="number-pad" />
        <Button label={t('kitchen.scaleGo')} onPress={run} loading={busy} disabled={!recipeId} />
      </Card>
      {result ? (
        <Card>
          <AppText variant="body">{result.title}</AppText>
          <Meta>{String(result.fromServings)} → {String(result.toServings)} {t('calendar.servings')} (×{String(result.factor)})</Meta>
          <Meta>{t('kitchen.scaleNote')}</Meta>
          {result.lines.map((line) => (
            <View key={line.name + line.math} style={[styles.row, { borderColor: theme.border }]}>
              <AppText variant="body" style={{ flex: 1 }}>{line.name}</AppText>
              <AppText variant="caption" style={{ color: theme.textSecondary }}>{line.math}</AppText>
            </View>
          ))}
          {result.notes.map((n) => (
            <AppText key={n} variant="caption" style={{ color: theme.warning }}>{n}</AppText>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

// ── 15. Multi-step plans with approval gates ────────────────────────────

function PlansPanel({ onError }: { onError: (m: string) => void }) {
  const theme = useTheme();
  const [goal, setGoal] = useState('');
  const [plan, setPlan] = useState<kitchen.PlanResult | null>(null);
  const [busy, setBusy] = useState(false);

  const propose = useCallback(async () => {
    if (!goal.trim()) return;
    setBusy(true);
    try {
      setPlan(await kitchen.proposePlan({ goal: goal.trim() }));
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [goal, onError]);

  const decide = useCallback(async (stepId: string, approve: boolean) => {
    if (!plan) return;
    try {
      const res = await kitchen.decidePlanStep(plan.planId, stepId, approve);
      setPlan({ ...plan, steps: res.steps });
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    }
  }, [plan, onError]);

  const apply = useCallback(async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const res = await kitchen.applyPlan(plan.planId);
      setPlan({ ...plan, steps: res.steps });
      Alert.alert(t('kitchen.tabPlans'), t('kitchen.plansApplied', { count: String(res.applied) }));
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [plan, onError]);

  const approved = (plan?.steps ?? []).some((s) => s.status === 'approved');

  return (
    <View style={{ gap: spacing[3] }}>
      <Card>
        <Input
          label={t('kitchen.plansGoal')}
          value={goal}
          onChangeText={setGoal}
          placeholder="Plan three quick dinners and order the missing items"
          multiline
        />
        <Button label={t('kitchen.plansPropose')} onPress={propose} loading={busy} />
      </Card>
      {plan ? (
        <Card>
          <Meta>{t('kitchen.plansPending')}, {String(plan.steps.length)}</Meta>
          {plan.steps.map((step) => (
            <View key={step.id} style={[styles.row, { borderColor: theme.border, flexDirection: 'column', alignItems: 'stretch', gap: spacing[1] }]}>
              <AppText variant="body">{step.title}</AppText>
              <Meta>{step.detail}</Meta>
              <AppText variant="caption" style={{ color: step.status === 'applied' ? theme.success : theme.textSecondary }}>
                {step.status}
              </AppText>
              {step.status === 'pending' ? (
                <View style={{ flexDirection: 'row', gap: spacing[2] }}>
                  <Button label={t('kitchen.plansApprove')} small inline onPress={() => decide(step.id, true)} />
                  <Button label={t('kitchen.plansReject')} small inline variant="quiet" onPress={() => decide(step.id, false)} />
                </View>
              ) : null}
            </View>
          ))}
          <Button
            label={t('kitchen.plansApply')}
            onPress={approved ? apply : () => Alert.alert(t('kitchen.tabPlans'), t('kitchen.plansNothingApproved'))}
            loading={busy}
            style={{ marginTop: spacing[3] }}
          />
        </Card>
      ) : null}
    </View>
  );
}

// ── 16. Scheduled agents ────────────────────────────────────────────────

function SchedulePanel({ onError }: { onError: (m: string) => void }) {
  const theme = useTheme();
  const [schedule, setSchedule] = useState<kitchen.AgentSchedule | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    kitchen.fetchSchedule().then(setSchedule).catch((e: unknown) => {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    });
  }, [onError]);

  const save = useCallback(async (next: kitchen.AgentSchedule) => {
    setSchedule(next);
    setBusy(true);
    try {
      await kitchen.saveSchedule(next);
    } catch (e) {
      onError(e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [onError]);

  if (!schedule) return <EmptyState title={t('kitchen.tabSchedule')} />;

  const rows: Array<{ key: 'weeklyDigest' | 'expiryAlerts' | 'priceWatch'; captionStrong: string }> = [
    { key: 'weeklyDigest', captionStrong: t('kitchen.scheduleDigest') },
    { key: 'expiryAlerts', captionStrong: t('kitchen.scheduleExpiry') },
    { key: 'priceWatch', captionStrong: t('kitchen.schedulePrice') },
  ];

  return (
    <Card>
      {rows.map((row) => (
        <View key={row.key} style={[styles.row, { borderColor: theme.border }]}>
          <AppText variant="body" style={{ flex: 1 }}>{row.captionStrong}</AppText>
          <Toggle
            value={schedule[row.key]}
            onValueChange={(value) => save({ ...schedule, [row.key]: value })}
            accessibilityLabel={row.captionStrong}
          />
        </View>
      ))}
      <AppText variant="captionStrong" style={{ color: theme.textSecondary, marginTop: spacing[3] }}>
        {t('kitchen.scheduleDay')}
      </AppText>
      <View style={styles.chipWrap}>
        {DAYS.map((captionStrong, index) => (
          <Chip
            key={captionStrong}
            label={captionStrong}
            selected={schedule.digestWeekday === index}
            onPress={() => save({ ...schedule, digestWeekday: index })}
            disabled={busy}
          />
        ))}
      </View>
      {schedule.lastRunAt ? <Meta>{t('kitchen.scheduleSaved')}, {schedule.lastRunAt.slice(0, 10)}</Meta> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginBottom: spacing[3],
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginVertical: spacing[2],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingVertical: spacing[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.control,
  },
});
