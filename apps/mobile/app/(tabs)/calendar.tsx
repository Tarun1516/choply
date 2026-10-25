// Calendar (FR-5.1): month / week-plan / day / list views of planned meals.
// List mode is the read view; Plan mode wires the orphaned CalendarPicker
// (date) + MealSlotPicker (week grid) to the real booking/move endpoints:
//   • empty cell + ?recipeId= → bookMeal() (POST /calendar/entries)
//   • occupied cell → select, then Move via PATCH /entries/:id/move
// Without ?recipeId=, empty cells explain how to book (fail-closed, no fake
// bookings). Servings ride along because the create schema requires them.
// Month mode renders the planDate month (Monday-first) with per-day dots;
// Day mode lists the planDate slots with entries and entry links.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Pressable, FlatList, RefreshControl, ScrollView, Alert } from 'react-native';
import { typeScale } from '@choply/config';
import { router, useLocalSearchParams } from 'expo-router';
import { t } from '@/lib/i18n';
import { listCalendar, bookMeal, moveCalendarEntry, buildRrule, startAgentRun, fetchAgentRun, type CalendarEntry, type MoveScope } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import CalendarPicker from '@/components/CalendarPicker';
import MealSlotPicker, { type MealSlot } from '@/components/MealSlotPicker';
import EmptyState from '@/components/EmptyState';
import { Illustrations } from '@/lib/illustrations';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

const SLOT_ICON: Record<string, IconName> = { breakfast: 'croissant', lunch: 'cooking-pot', dinner: 'utensils-crossed', snack: 'cookie' };
const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const MOVE_SCOPES: MoveScope[] = ['this', 'following', 'all'];
type Slot = (typeof SLOTS)[number];

function mondayOf(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday-first
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

function tomorrowIso(): string {
  return new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
}

function monthRange(iso: string): { from: string; to: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  from.setUTCDate(from.getUTCDate() - 7);
  const to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  to.setUTCDate(to.getUTCDate() + 7);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

/** Monday-first 6×7 grid cells for the month containing iso ('' = padding). */
function monthCells(iso: string): string[] {
  const d = new Date(`${iso}T00:00:00Z`);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const cells: string[] = Array(lead).fill('');
  for (let n = 1; n <= days; n++) {
    cells.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), n)).toISOString().slice(0, 10));
  }
  while (cells.length % 7 !== 0) cells.push('');
  return cells;
}

export default function CalendarScreen() {
  const theme = useTheme();
  const { recipeId } = useLocalSearchParams<{ recipeId?: string }>();
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'list' | 'month' | 'day' | 'plan'>('list');
  const [planDate, setPlanDate] = useState<string>(tomorrowIso());
  const [moveId, setMoveId] = useState<string | null>(null);
  const [moveSlot, setMoveSlot] = useState<Slot>('dinner');
  // P2-27: a recurring series can move just this occurrence, this and all
  // following, or the whole series. Only meaningful for a series, so it is
  // reset to 'this' whenever a non-recurring entry is picked.
  const [moveScope, setMoveScope] = useState<MoveScope>('this');
  const [servings, setServings] = useState(2);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      // FR-5.1 month view: fetch the visible month ± a week so dots render
      // without a second round-trip (list/plan ranges stay inside it).
      const { from, to } = monthRange(planDate);
      const res = await listCalendar(from, to);
      setEntries(res.data);
      setError(null);
    } catch (e) {
      // Free-tier 7-day read window (§9.5): fall back to the near-term range
      // instead of an error wall when the month exceeds the window.
      try {
        const from = new Date(Date.now() - 3 * 86400_000).toISOString().slice(0, 10);
        const to = new Date(Date.now() + 10 * 86400_000).toISOString().slice(0, 10);
        const res = await listCalendar(from, to);
        setEntries(res.data);
        setError(null);
      } catch (e2) {
        setError(e2 instanceof Error ? e2.message : t('common.loadFailed'));
      }
    }
  }, [planDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const weekStart = useMemo(() => mondayOf(planDate), [planDate]);

  const { schedule, entryByCell } = useMemo(() => {
    const sched: Record<string, Partial<Record<MealSlot, string | null>>> = {};
    const byCell = new Map<string, CalendarEntry>();
    for (const e of entries) {
      const title = e.title ?? `${t('calendar.recipe')} ${e.recipeId.slice(0, 8)}`;
      sched[e.date] ??= {};
      // First entry wins per cell; the list below still shows every entry.
      if (sched[e.date]![e.slot as MealSlot] == null) {
        sched[e.date]![e.slot as MealSlot] = title;
        byCell.set(`${e.date}~${e.slot}`, e);
      }
    }
    return { schedule: sched, entryByCell: byCell };
  }, [entries]);

  const moveTarget = useMemo(
    () => entries.find((e) => e.id === moveId) ?? null,
    [entries, moveId],
  );

  // FR-5.1 — recurring meals. The server has had an RRULE parser, an
  // occurrence materialiser and a recurring-range read path since M4; the
  // booking form just never sent `recurrence`, so "every Tuesday dinner" was
  // impossible to express and every booking was silently one-off.
  const [repeat, setRepeat] = useState<'none' | 'daily' | 'weekdays' | 'weekly'>('none');

  const recurrenceFor = useCallback((date: string): { rule: string } | undefined => {
    if (repeat === 'none') return undefined;
    if (repeat === 'daily') return { rule: buildRrule({ freq: 'DAILY', interval: 1 }) };
    if (repeat === 'weekdays') return { rule: buildRrule({ freq: 'WEEKLY', byDay: ['MO', 'TU', 'WE', 'TH', 'FR'] }) };
    // weekly on the booked weekday
    const idx = new Date(`${date}T00:00:00`).getDay(); // 0 = Sunday
    const days = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
    return { rule: buildRrule({ freq: 'WEEKLY', byDay: [days[idx]!] }) };
  }, [repeat]);

  const doBook = useCallback(async (date: string, slot: Slot) => {
    if (!recipeId || busy) return;
    setBusy(true);
    try {
      const recurrence = recurrenceFor(date);
      await bookMeal({ recipeId, date, slot, servings, ...(recurrence ? { recurrence } : {}) });
      Alert.alert(t('recipe.planned'), t('recipe.bookedFor', { slot }));
      await load();
    } catch (e) {
      Alert.alert(t('recipe.bookingFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [recipeId, servings, busy, load, recurrenceFor]);

  // The list route mints `${seriesId}~${occurrenceDate}` for a series
  // occurrence, so the composite id is how we know an entry recurs.
  const isSeriesMove = moveId != null && moveId.includes('~');
  const moveOccurrence = isSeriesMove && moveId ? moveId.slice(moveId.indexOf('~') + 1) : undefined;

  const doMove = useCallback(async () => {
    if (!moveId || busy) return;
    setBusy(true);
    try {
      await moveCalendarEntry(moveId, {
        date: planDate,
        slot: moveSlot,
        // A one-off entry is moved outright; scope would be a lie.
        scope: isSeriesMove ? moveScope : 'this',
        occurrenceDate: moveOccurrence,
      });
      Alert.alert(t('calendar.planned'), t('calendar.moved'));
      setMoveId(null);
      await load();
    } catch (e) {
      Alert.alert(t('calendar.moveFailed'), e instanceof Error ? e.message : t('errors.unknown'));
    } finally {
      setBusy(false);
    }
  }, [moveId, planDate, moveSlot, moveScope, isSeriesMove, moveOccurrence, busy, load]);

  const onPickCell = useCallback((date: string, slot: MealSlot) => {
    const existing = entryByCell.get(`${date}~${slot}`);
    if (existing) {
      setMoveId(existing.id);
      setMoveSlot(slot as Slot);
      setPlanDate(date);
      setMoveScope('this');
      return;
    }
    if (recipeId) {
      void doBook(date, slot as Slot);
    } else {
      Alert.alert(t('calendar.planTab'), t('calendar.needRecipe'));
    }
  }, [entryByCell, recipeId, doBook]);

  /**
   * FR-5.1 drag-to-move. A drop only *selects* the target: the existing move
   * sheet is opened pre-filled so the user still confirms, and a recurring
   * series still gets to choose this / following / all. Committing straight
   * from a drag would make an accidental drop silently rewrite a whole series.
   */
  const onDropMove = useCallback(
    (from: { date: string; slot: string }, to: { date: string; slot: string }) => {
      const existing = entryByCell.get(`${from.date}~${from.slot}`);
      if (!existing) return;
      setMoveId(existing.id);
      setMoveScope('this');
      setPlanDate(to.date);
      setMoveSlot(to.slot as Slot);
    },
    [entryByCell],
  );

  const refresh = (
    <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load().finally(() => setRefreshing(false)); }} />
  );

  const modeToggle = (
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
      {(['list', 'month', 'day', 'plan'] as const).map((m) => (
        <Pressable
          key={m}
          onPress={() => setMode(m)}
          accessibilityRole="button"
          accessibilityLabel={m === 'list' ? t('calendar.listTab') : m === 'plan' ? t('calendar.planTab') : m === 'month' ? t('calendar.month') : t('calendar.day')}
          accessibilityState={{ selected: mode === m }}
          style={{
            paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999, borderWidth: 1,
            borderColor: theme.border, backgroundColor: mode === m ? theme.ai : theme.surface,
          }}
        >
          <AppText style={mode === m ? { color: theme.onAi, fontWeight: '700' } : { color: theme.textSecondary, fontWeight: '600' }}>
            {m === 'list' ? t('calendar.listTab') : m === 'plan' ? t('calendar.planTab') : m === 'month' ? t('calendar.month') : t('calendar.day')}
          </AppText>
        </Pressable>
      ))}
    </View>
  );

  // FR-5.1 month + day views share the loaded entries.
  const entriesByDate = useMemo(() => {
    const map = new Map<string, CalendarEntry[]>();
    for (const e of entries) {
      const arr = map.get(e.date) ?? [];
      arr.push(e);
      map.set(e.date, arr);
    }
    return map;
  }, [entries]);
  const dayEntries = useMemo(
    () => [...(entriesByDate.get(planDate) ?? [])].sort((a, b) => SLOTS.indexOf(a.slot as Slot) - SLOTS.indexOf(b.slot as Slot)),
    [entriesByDate, planDate],
  );

  if (mode === 'month' || mode === 'day') {
    const cells = monthCells(planDate);
    const monthLabel = new Date(`${planDate}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const shiftMonth = (delta: number) => {
      const d = new Date(`${planDate}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + delta);
      setPlanDate(d.toISOString().slice(0, 10));
    };
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={refresh}
      >
        <AppText style={{ ...typeScale.titleL,}}>{t('calendar.title')}</AppText>
        {modeToggle}
        {error ? (
          <Pressable onPress={() => void load()}>
            <AppText style={{ color: theme.error }}>{error} — {t('common.tapToRetry')}</AppText>
          </Pressable>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable onPress={() => shiftMonth(-1)} accessibilityRole="button" accessibilityLabel="previous month" style={{ padding: 12 }}>
            <Icon name="chevron-left" size={20} color={theme.text} />
          </Pressable>
          <AppText style={{ ...typeScale.titleM,}}>{monthLabel}</AppText>
          <Pressable onPress={() => shiftMonth(1)} accessibilityRole="button" accessibilityLabel="next month" style={{ padding: 12 }}>
            <Icon name="chevron-right" size={20} color={theme.text} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row' }}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <AppText key={i} style={{ flex: 1, textAlign: 'center', color: theme.textSecondary, fontWeight: '600' }}>{d}</AppText>
          ))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {cells.map((day, i) => {
            const has = day ? (entriesByDate.get(day)?.length ?? 0) : 0;
            const selected = day === planDate;
            return (
              <Pressable
                key={i}
                disabled={!day}
                onPress={() => { setPlanDate(day); setMode('day'); }}
                accessibilityRole="button"
                accessibilityLabel={day || 'empty'}
                style={{
                  width: '14.28%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center',
                  borderRadius: 10, backgroundColor: selected ? theme.ai : 'transparent',
                }}
              >
                {day ? (
                  <>
                    <AppText style={{ fontWeight: selected ? '700' : '400', color: selected ? theme.onAi : theme.text }}>
                      {Number(day.slice(8, 10))}
                    </AppText>
                    {has > 0 ? (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: selected ? theme.onAi : theme.secondary }} />
                        {has > 1 ? <AppText style={{ color: selected ? theme.onAi : theme.secondaryText, ...typeScale.caption }}>{has}</AppText> : null}
                      </View>
                    ) : <AppText style={{ ...typeScale.caption }}> </AppText>}
                  </>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        {mode === 'day' ? (
          <View style={{ gap: 8 }}>
            <AppText style={{ ...typeScale.titleM,}}>{planDate}</AppText>
            {dayEntries.length === 0 ? (
              <AppText style={{ color: theme.textSecondary }}>{t('calendar.empty')}</AppText>
            ) : (
              dayEntries.map((e) => (
                <Pressable
                  key={e.id}
                  onPress={() => router.push(`/calendar/entry/${e.id}`)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
                >
                  <Icon name={SLOT_ICON[e.slot] ?? 'utensils-crossed'} size={22} color={theme.primaryText} />
                  <View style={{ flex: 1 }}>
                    <AppText style={{ fontWeight: '600' }}>{e.title ?? `${t('calendar.recipe')} ${e.recipeId.slice(0, 8)}`}</AppText>
                    <AppText style={{ color: theme.textSecondary }}>{e.slot} · {e.servings} {t('calendar.servings')}</AppText>
                  </View>
                  {e.cookedAt ? <AppText style={{ color: theme.success, fontWeight: '600' }}>{t('calendar.cooked')}</AppText> : null}
                </Pressable>
              ))
            )}
          </View>
        ) : null}
      </ScrollView>
    );
  }

  if (mode === 'plan') {
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        refreshControl={refresh}
      >
        <AppText style={{ ...typeScale.titleL,}}>{t('calendar.title')}</AppText>
        <AppText style={{ color: theme.textSecondary }}>{t('calendar.planHint')}</AppText>
        {modeToggle}
        {error ? (
          <Pressable onPress={() => void load()}>
            <AppText style={{ color: theme.error }}>{error} — {t('common.tapToRetry')}</AppText>
          </Pressable>
        ) : null}

        <CalendarPicker value={planDate} onChange={setPlanDate} />

        {recipeId ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppText style={{ fontWeight: '600' }}>{t('recipe.servingsLabel')}</AppText>
            <Pressable
              onPress={() => setServings((s) => Math.max(1, s - 1))}
              accessibilityRole="button"
              accessibilityLabel="fewer servings"
              style={{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 12, paddingVertical: 8 }}
            >
              <AppText style={{ fontWeight: '700' }}>−</AppText>
            </Pressable>
            <AppText style={{ fontWeight: '700', minWidth: 20, textAlign: 'center' }}>{servings}</AppText>
            <Pressable
              onPress={() => setServings((s) => Math.min(24, s + 1))}
              accessibilityRole="button"
              accessibilityLabel="more servings"
              style={{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, paddingHorizontal: 12, paddingVertical: 8 }}
            >
              <AppText style={{ fontWeight: '700' }}>+</AppText>
            </Pressable>
          </View>
        ) : null}

        {/* FR-5.1 recurrence picker — only meaningful when booking a recipe. */}
        {recipeId ? (
          <View style={{ gap: 8 }}>
            <AppText style={{ fontWeight: '600' }}>{t('calendar.repeatLabel')}</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {([
                { value: 'none', labelKey: 'calendar.repeatNone' },
                { value: 'daily', labelKey: 'calendar.repeatDaily' },
                { value: 'weekdays', labelKey: 'calendar.repeatWeekdays' },
                { value: 'weekly', labelKey: 'calendar.repeatWeekly' },
              ] as const).map((opt) => {
                const selected = repeat === opt.value;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setRepeat(opt.value)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={t(opt.labelKey)}
                    style={{
                      paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1,
                      borderColor: selected ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.primarySoft : theme.surface,
                    }}
                  >
                    <AppText style={{ color: selected ? theme.primary : theme.textSecondary, ...typeScale.bodyStrong }}>
                      {t(opt.labelKey)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            {repeat !== 'none' ? (
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
                {repeat === 'weekly' ? t('calendar.repeatWeeklyHint') : t('calendar.repeatHint')}
              </AppText>
            ) : null}
          </View>
        ) : null}

        <MealSlotPicker schedule={schedule} weekStart={weekStart} onPick={onPickCell} onDropMove={onDropMove} />

        {moveTarget ? (
          <View style={{ gap: 8, padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.ai }}>
            <AppText style={{ fontWeight: '600' }}>
              {t('calendar.movingTitle', { title: moveTarget.title ?? moveTarget.slot })}
            </AppText>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {SLOTS.map((slot) => (
                <Pressable
                  key={slot}
                  onPress={() => setMoveSlot(slot)}
                  accessibilityRole="button"
                  accessibilityLabel={slot}
                  accessibilityState={{ selected: moveSlot === slot }}
                  style={{
                    borderRadius: 999, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8,
                    borderColor: moveSlot === slot ? theme.ai : theme.border,
                    backgroundColor: moveSlot === slot ? theme.ai : theme.surface,
                  }}
                >
                  <AppText style={moveSlot === slot ? { color: theme.onAi, fontWeight: '600', textTransform: 'capitalize' } : { textTransform: 'capitalize', fontWeight: '600' }}>
                    {slot}
                  </AppText>
                </Pressable>
              ))}
            </View>
            <AppText style={{ color: theme.textSecondary }}>{planDate} · {moveSlot}</AppText>
            {/* P2-27: a recurring series can move just this occurrence, this and
                every following one, or the whole series. A one-off entry hides
                this row — scope would have no meaning. */}
            {isSeriesMove ? (
              <View style={{ gap: 8 }}>
                <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('calendar.moveScopeLabel')}</AppText>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  {MOVE_SCOPES.map((sc) => (
                    <Pressable
                      key={sc}
                      onPress={() => setMoveScope(sc)}
                      accessibilityRole="button"
                      accessibilityLabel={t(`calendar.moveScope.${sc}`)}
                      accessibilityState={{ selected: moveScope === sc }}
                      style={{
                        borderRadius: 999, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 8,
                        borderColor: moveScope === sc ? theme.ai : theme.border,
                        backgroundColor: moveScope === sc ? theme.ai : theme.surface,
                      }}
                    >
                      <AppText style={moveScope === sc ? { color: theme.onAi, fontWeight: '600' } : { fontWeight: '600' }}>
                        {t(`calendar.moveScope.${sc}`)}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable
                onPress={() => void doMove()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('calendar.move')}
                style={{ flex: 1, padding: 12, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai, opacity: busy ? 0.6 : 1 }}
              >
                <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{busy ? t('common.saving') : t('calendar.move')}</AppText>
              </Pressable>
              <Pressable
                onPress={() => setMoveId(null)}
                accessibilityRole="button"
                accessibilityLabel={t('common.cancel')}
                style={{ padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
              >
                <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('common.cancel')}</AppText>
              </Pressable>
            </View>
            <Pressable onPress={() => router.push(`/calendar/entry/${moveTarget.id}`)}>
              <AppText style={{ color: theme.ai, fontWeight: '600' }}>{t('calendar.openEntry')}</AppText>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={entries}
      keyExtractor={(e) => e.id}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <AppText style={{ ...typeScale.titleL,}}>{t('calendar.title')}</AppText>
          <AppText style={{ color: theme.textSecondary }}>{t('calendar.subtitle')}</AppText>
          {modeToggle}
          {/* TODO(week-optimize): OptimizeWeekBlock was referenced here before the
              component or its API existed — restore when /calendar/optimize-week
              ships. */}
          {error ? (
            <Pressable onPress={() => void load()}>
              <AppText style={{ color: theme.error }}>{error} — {t('common.tapToRetry')}</AppText>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <EmptyState image={Illustrations.calendarEmpty} title={t('calendar.empty')} />
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/calendar/entry/${item.id}`)}
          accessibilityLabel={`${t('calendar.openEntry')} ${item.title ?? item.slot}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}
        >
          <Icon name={SLOT_ICON[item.slot] ?? 'utensils-crossed'} size={22} color={theme.primaryText} />
          <View style={{ flex: 1 }}>
            <AppText style={{ fontWeight: '600' }}>{item.title ?? `${t('calendar.recipe')} ${item.recipeId.slice(0, 8)}`}</AppText>
            <AppText style={{ color: theme.textSecondary }}>{item.date} · {item.slot} · {item.servings} {t('calendar.servings')}</AppText>
          </View>
          {item.cookedAt ? <AppText style={{ color: theme.success, fontWeight: '600' }}>{t('calendar.cooked')}</AppText> : null}
        </Pressable>
      )}
      refreshControl={refresh}
    />
  );
}

// ── NF8 Budget Meal-Plan Optimizer (new_features.md) ──
// One tap → the meal_plan_optimizer agent plans the week against the pantry
// (expiring items first) and the household's health profiles. Output is a
// PROPOSAL: nothing touches the calendar until the user taps Apply, at which
// point the plan books via the normal bookMeal() endpoint.
interface OptimizerPlan {
  days?: Array<{ date: string; slot: string; recipeId: string; title?: string }>;
  budgetMet?: boolean;
  projectedSpendMinor?: number;
  notes?: string;
}

function OptimizerWeekBlock({ onBooked }: { onBooked: () => void | Promise<void> }) {
  const theme = useTheme();
  const [running, setRunning] = useState(false);
  const [plan, setPlan] = useState<OptimizerPlan | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    try {
      setRunning(true);
      setPlan(null);
      setError(null);
      const { runId } = await startAgentRun('meal_plan_optimizer', {
        text: 'Plan my next 7 days under my usual budget. Use expiring pantry items first and respect my household health profiles.',
      });
      // Poll the bounded tool-loop run (≤90s wall clock server-side).
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const run = await fetchAgentRun(runId);
        if (run.status === 'completed' || run.status === 'failed') {
          if (run.status === 'failed') throw new Error('optimizer run failed');
          const out = (run.output ?? {}) as OptimizerPlan;
          setPlan(out);
          track(ANALYTICS_EVENTS.mealPlanOptimized, { budgetMet: Boolean(out.budgetMet) });
          return;
        }
      }
      throw new Error('timeout');
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setError(msg.includes('402') || msg.toLowerCase().includes('plan') ? 'plan' : msg || 'optimizer failed');
    } finally {
      setRunning(false);
    }
  };

  const apply = async () => {
    if (!plan?.days?.length) return;
    try {
      for (const d of plan.days) {
        if (!d.recipeId || !d.date) continue;
        await bookMeal({ recipeId: d.recipeId, date: d.date, slot: (SLOTS.includes(d.slot as MealSlot) ? d.slot : 'dinner') as Slot, servings: 2 });
      }
      setPlan(null);
      await onBooked();
    } catch {
      Alert.alert(t('common.error'), 'Could not book the plan');
    }
  };

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPress={() => void run()}
        disabled={running}
        accessibilityRole="button"
        accessibilityLabel={t('nf.optimizeWeek')}
        style={{ padding: 12, borderRadius: 12, backgroundColor: theme.aiSoft, borderWidth: 1, borderColor: theme.ai, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}
      >
        <AppText style={{ color: theme.ai, fontWeight: '600' }}>{running ? t('nf.optimizeRunning') : t('nf.optimizeWeek')}</AppText>
      </Pressable>
      {error === 'plan' ? (
        <Pressable onPress={() => router.push('/settings/billing')} accessibilityRole="button">
          <AppText style={{ color: theme.textSecondary }}>{t('nf.optimizeWeek')} · Pro</AppText>
        </Pressable>
      ) : error ? (
        <AppText style={{ color: theme.error }}>{error}</AppText>
      ) : null}
      {plan ? (
        <View style={{ padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border, gap: 8 }}>
          <AppText style={{ color: plan.budgetMet ? theme.success : theme.warningText, fontWeight: '600' }}>
            {plan.budgetMet ? t('nf.optimizeBudgetMet') : t('nf.optimizeBudgetMiss')}
            {plan.projectedSpendMinor != null ? ` · ₹${(plan.projectedSpendMinor / 100).toLocaleString('en-IN')}` : ''}
          </AppText>
          {(plan.days ?? []).slice(0, 10).map((d, i) => (
            <AppText key={`${d.date}-${d.slot}-${i}`} style={{ color: theme.text }}>
              {d.date} · {d.slot} — {d.title ?? d.recipeId.slice(0, 8)}
            </AppText>
          ))}
          <Pressable onPress={() => void apply()} accessibilityRole="button" style={{ padding: 12, borderRadius: 10, backgroundColor: theme.primary, alignItems: 'center', minHeight: 44, justifyContent: 'center' }}>
            <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('nf.optimizeApply')}</AppText>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
