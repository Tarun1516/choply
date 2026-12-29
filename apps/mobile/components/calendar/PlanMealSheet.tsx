// Planning a meal, in two steps: what and which days, then what time.
//
//   1. pick a recipe, then a start and end date (or tick "Custom dates" and
//      pick any days)
//   2. set the meal, the time and the reminders, and Save
//
// Cancel sits beside the forward action on both steps. Nothing is written until
// Save, and a failure stays in the sheet with the choices intact.
import React, { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { materializeOccurrences } from '@uneats/shared';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import CalendarPicker from '@/components/CalendarPicker';
import EmptyState from '@/components/EmptyState';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import SheetClose from '@/components/SheetClose';
import TimeRangePicker, { SLOT_DEFAULT_FRAME, type TimeFrame } from '@/components/TimeRangePicker';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta } from '@/components/ui';
import { bookMeal, buildRrule, listRecipes, type RecipeSummary } from '@/lib/endpoints';
import { bookingsFor, dayCount, daysInRange, pickRange, toggleDate, type DateRange } from '@/lib/mealPlan';
import { addDays, isoDay, parseDay } from '@/lib/calendarView';
import { mealStart } from '@/lib/reminders';
import ReminderPicker from '@/components/calendar/ReminderPicker';
import { syncMealReminders } from '@/lib/notifications';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import { t } from '@/lib/i18n';

export type SlotKey = 'breakfast' | 'lunch' | 'dinner' | 'snack';

const SLOT_KEYS: SlotKey[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const DOW = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
type Dow = (typeof DOW)[number];

/** The next days a booking lands on, which is what reminders are set for. */
function mealDays(first: string, rule: string | undefined): string[] {
  if (!rule) return [first];
  const today = isoDay(new Date());
  const from = first > today ? first : today;
  try {
    return materializeOccurrences(rule, first, from, isoDay(addDays(parseDay(from), 60)));
  } catch {
    return [first];
  }
}

const shortDate = (iso: string) => parseDay(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export default function PlanMealSheet({ slot, date, preset, onClose, onSaved }: {
  /** The slot whose "+" was pressed; null keeps the sheet closed. */
  slot: SlotKey | null;
  /** The day the calendar is showing. */
  date: string;
  /** Opened from a recipe: it is already the choice, so no list is shown. */
  preset?: Pick<RecipeSummary, 'id' | 'title' | 'servings'> | null;
  onClose: () => void;
  /** Called with the first day saved, so the calendar can show it. */
  onSaved: (firstDate: string) => void;
}) {
  const theme = useTheme();
  const [step, setStep] = useState<'dates' | 'time'>('dates');
  const [query, setQuery] = useState('');
  const [recipe, setRecipe] = useState<Pick<RecipeSummary, 'id' | 'title' | 'servings'> | null>(null);
  const [custom, setCustom] = useState(false);
  const [range, setRange] = useState<DateRange>({ start: date, end: date });
  const [dates, setDates] = useState<string[]>([date]);
  const [meal, setMeal] = useState<SlotKey>(slot ?? 'dinner');
  const [frame, setFrame] = useState<TimeFrame | null>(null);
  const [repeatOn, setRepeatOn] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'weekly' | 'daily'>('weekly');
  const [repeatDays, setRepeatDays] = useState<Dow[]>([]);
  const [repeatCount, setRepeatCount] = useState('4');
  const [reminders, setReminders] = useState<number[]>([15]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(() => listRecipes(undefined, query.trim() || undefined), [query]);
  const { data, loading, error, retry } = useEndpoint(load, [query]);
  const recipes = (data?.data ?? []) as RecipeSummary[];

  // Every opening starts clean, on the day and slot the cook pressed "+" for.
  useEffect(() => {
    if (!slot) return;
    setStep('dates');
    setQuery('');
    setRecipe(preset ?? null);
    setCustom(false);
    setRange({ start: date, end: date });
    setDates([date]);
    setMeal(slot);
    setFrame(null);
    setRepeatOn(false);
    setReminders([15]);
    setSaveError(null);
    retry();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset per opening, keyed by the preset's id
  }, [slot, date, retry, preset?.id]);

  const chosenDays = custom ? dates : daysInRange(range);
  const activeFrame = frame ?? SLOT_DEFAULT_FRAME[meal];
  // Repeating by weekday only makes sense from a single starting day.
  const canRepeat = !custom && chosenDays.length === 1;

  const save = async () => {
    if (!recipe || saving) return;
    setSaving(true);
    setSaveError(null);
    const repeatRule = canRepeat && repeatOn
      ? repeatMode === 'daily'
        ? buildRrule({ freq: 'DAILY', count: Number(repeatCount) || 4 })
        : repeatDays.length
          ? buildRrule({ freq: 'WEEKLY', byDay: repeatDays, count: Number(repeatCount) || 4 })
          : undefined
      : undefined;
    const saved: string[] = [];
    const failed: string[] = [];
    let reason = '';
    for (const booking of bookingsFor(custom, range, dates)) {
      const rule = booking.until ? buildRrule({ freq: 'DAILY', until: booking.until }) : repeatRule;
      const meals = mealDays(booking.date, rule).map((day) => mealStart(day, activeFrame.start));
      try {
        const entry = await bookMeal({
          recipeId: recipe.id,
          date: booking.date,
          slot: meal,
          servings: recipe.servings ?? 2,
          startMinute: activeFrame.start,
          endMinute: activeFrame.end,
          ...(rule ? { recurrence: { rule } } : {}),
          remindAt: meals
            .flatMap((meal) => reminders.map((m) => new Date(meal.getTime() - m * 60_000)))
            .filter((at) => at.getTime() > Date.now())
            .sort((a, b) => a.getTime() - b.getTime())
            .slice(0, 32)
            .map((at) => at.toISOString()),
        });
        saved.push(booking.date);
        // Scheduled on the device so they fire with the app closed.
        void syncMealReminders({
          entryId: entry.id,
          recipeTitle: recipe.title,
          slotLabel: t(`calendar.${meal}` as Parameters<typeof t>[0]),
          mealDates: meals,
          offsetMinutes: reminders,
        }).catch(() => undefined);
      } catch (e) {
        failed.push(booking.date);
        reason = errorMessage(e);
      }
    }
    setSaving(false);
    if (failed.length) {
      // Leave only the days still to save, so trying again cannot book twice.
      if (custom) setDates(failed);
      setSaveError(saved.length ? `${t('calendar.partlySaved', { count: saved.length })} ${reason}` : reason);
      return;
    }
    haptics.impact();
    onSaved(saved[0] ?? range.start);
  };

  const chip = (on: boolean) => [
    styles.chip,
    on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
  ];
  const chipText = (on: boolean) => [typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }];

  const checkRow = (label: string, on: boolean, toggle: () => void) => (
    <Pressable
      onPress={() => { haptics.selection(); toggle(); }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      style={styles.checkRow}
    >
      <View style={[styles.checkbox, on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { borderColor: theme.inkBorder }]}>
        {on ? <Icon name="check" size={14} color={theme.onInverseSurface} /> : null}
      </View>
      <AppText style={{ color: theme.text }}>{label}</AppText>
    </Pressable>
  );

  return (
    <Modal visible={slot !== null} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel={t('common.close')}>
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
            <View style={styles.head}>
              {step === 'time' ? (
                <Pressable onPress={() => setStep('dates')} accessibilityRole="button" accessibilityLabel={t('common.back')} hitSlop={8}>
                  <Icon name="chevron-left" size={24} color={theme.text} />
                </Pressable>
              ) : null}
              <View style={{ flex: 1, gap: spacing[1] }}>
                <AppText variant="title">{step === 'dates' ? t('calendar.planTitle') : t('calendar.timeTitle')}</AppText>
                {step === 'time' && recipe ? <Meta numberOfLines={1}>{recipe.title}</Meta> : null}
              </View>
              <SheetClose onClose={onClose} />
            </View>

            <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
              {step === 'dates' ? (
                <>
                  {preset ? (
                    <View style={[styles.recipeRow, { borderColor: theme.ink, backgroundColor: theme.surfaceMuted }]}>
                      <AppText variant="titleMedium" numberOfLines={1} style={{ flex: 1 }}>{preset.title}</AppText>
                      <Icon name="circle-check" size={20} color={theme.text} />
                    </View>
                  ) : (
                  <>
                  <Input
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('library.searchPlaceholder')}
                    accessibilityLabel={t('library.searchPlaceholder')}
                    icon={<Icon name="search" size={18} color={theme.textSecondary} />}
                  />
                  {error ? <LoadError message={error} onRetry={retry} /> : null}
                  {loading && recipes.length === 0 ? <SkeletonList rows={2} /> : null}
                  <ScrollView style={styles.recipeList} nestedScrollEnabled>
                    {recipes.map((r) => {
                      const on = recipe?.id === r.id;
                      return (
                        <MotionPressable
                          key={r.id}
                          onPress={() => { haptics.selection(); setRecipe(r); }}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: on }}
                          accessibilityLabel={r.title}
                          style={[styles.recipeRow, { borderColor: on ? theme.ink : theme.border, backgroundColor: on ? theme.surfaceMuted : theme.surface }]}
                        >
                          <AppText variant="titleMedium" numberOfLines={1} style={{ flex: 1 }}>{r.title}</AppText>
                          {on ? <Icon name="circle-check" size={20} color={theme.text} /> : null}
                        </MotionPressable>
                      );
                    })}
                  </ScrollView>
                  {!loading && !error && recipes.length === 0 ? (
                    <EmptyState
                      icon="book-open"
                      title={query.trim() ? t('library.noMatch') : t('calendar.noRecipesYet')}
                      actionLabel={t('library.addRecipe')}
                      onAction={() => { onClose(); router.push('/recipe/edit'); }}
                    />
                  ) : (
                    // The list is newest first; a dish not in it yet starts here.
                    <Button
                      label={t('recipe.newRecipe')}
                      variant="quiet"
                      small
                      icon={<Icon name="plus" size={18} color={theme.text} />}
                      onPress={() => { onClose(); router.push('/recipe/edit'); }}
                    />
                  )}
                  </>
                  )}

                  {checkRow(t('calendar.customDates'), custom, () => setCustom((v) => !v))}
                  <Meta>{custom ? t('calendar.customDatesHint') : t('calendar.rangeHint')}</Meta>
                  {custom ? null : (
                    // The two ends of the range, so every tap visibly lands.
                    <View style={styles.ends}>
                      {([[t('calendar.startDate'), range.start], [t('calendar.endDate'), range.end]] as Array<[string, string | null]>).map(([label, day], i) => {
                        const next = range.end === null ? i === 1 : i === 0;
                        return (
                          <View
                            key={label}
                            accessible
                            accessibilityLabel={`${label}: ${day ? shortDate(day) : t('calendar.tapADate')}`}
                            style={[styles.end, { borderColor: next ? theme.ink : theme.border }]}
                          >
                            <Meta>{label}</Meta>
                            <AppText variant="captionStrong" tone={day ? undefined : 'secondary'}>
                              {day ? `${shortDate(day)} ${parseDay(day).getFullYear()}` : t('calendar.tapADate')}
                            </AppText>
                          </View>
                        );
                      })}
                    </View>
                  )}
                  <CalendarPicker
                    selected={custom ? dates : [range.start, range.end ?? range.start]}
                    range={custom ? undefined : range}
                    onChange={(iso) => {
                      haptics.selection();
                      if (custom) setDates((prev) => toggleDate(prev, iso));
                      else setRange((prev) => pickRange(prev, iso));
                    }}
                    initialMonth={date}
                  />
                  <AppText variant="captionStrong">
                    {t('calendar.datesSelected', { count: custom ? dates.length : dayCount(range) })}
                  </AppText>
                </>
              ) : (
                <>
                  <View style={styles.chipRow}>
                    {SLOT_KEYS.map((key) => (
                      <MotionPressable
                        key={key}
                        onPress={() => { haptics.selection(); setMeal(key); setFrame(null); }}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: meal === key }}
                        style={chip(meal === key)}
                      >
                        <AppText style={chipText(meal === key)}>{t(`calendar.${key}` as Parameters<typeof t>[0])}</AppText>
                      </MotionPressable>
                    ))}
                  </View>

                  <TimeRangePicker value={activeFrame} onChange={setFrame} />

                  {canRepeat ? (
                    <>
                      {checkRow(t('calendar.repeatWeekly'), repeatOn, () => setRepeatOn((v) => !v))}
                      {repeatOn ? (
                        <View style={styles.block}>
                          <View style={styles.chipRow}>
                            {(['weekly', 'daily'] as const).map((m) => (
                              <MotionPressable
                                key={m}
                                onPress={() => { haptics.selection(); setRepeatMode(m); }}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: repeatMode === m }}
                                style={chip(repeatMode === m)}
                              >
                                <AppText style={chipText(repeatMode === m)}>
                                  {m === 'weekly' ? t('calendar.repeatWeekly') : t('calendar.repeatDaily')}
                                </AppText>
                              </MotionPressable>
                            ))}
                          </View>
                          {repeatMode === 'weekly' ? (
                            <View style={styles.chipRow}>
                              {DOW.map((d) => {
                                const on = repeatDays.includes(d);
                                return (
                                  <MotionPressable
                                    key={d}
                                    onPress={() => { haptics.selection(); setRepeatDays((prev) => (on ? prev.filter((x) => x !== d) : [...prev, d])); }}
                                    accessibilityRole="checkbox"
                                    accessibilityState={{ checked: on }}
                                    style={chip(on)}
                                  >
                                    <AppText style={chipText(on)}>{t(`calendar.dow.${d}` as Parameters<typeof t>[0])}</AppText>
                                  </MotionPressable>
                                );
                              })}
                            </View>
                          ) : null}
                          <View style={styles.repeatTimes}>
                            <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('calendar.repeatTimes')}</AppText>
                            <Input value={repeatCount} onChangeText={setRepeatCount} keyboardType="number-pad" accessibilityLabel={t('calendar.repeatTimes')} style={styles.countInput} />
                          </View>
                        </View>
                      ) : null}
                    </>
                  ) : null}

                  <View style={styles.block}>
                    <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('calendar.remindTitle')}</AppText>
                    <ReminderPicker value={reminders} onChange={setReminders} />
                  </View>
                </>
              )}
            </ScrollView>

            {saveError ? <AppText style={[typeScale.caption, { color: theme.error }]}>{saveError}</AppText> : null}

            <View style={styles.actions}>
              <Button label={t('common.cancel')} variant="outline" onPress={onClose} style={styles.flex} />
              {step === 'dates' ? (
                <Button
                  label={t('common.next')}
                  variant="action"
                  disabled={!recipe || chosenDays.length === 0}
                  onPress={() => setStep('time')}
                  style={styles.flex}
                />
              ) : (
                <Button label={t('common.save')} variant="action" loading={saving} disabled={saving} onPress={() => void save()} style={styles.flex} />
              )}
            </View>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3], maxHeight: '88%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { gap: spacing[3] },
  recipeList: { maxHeight: 176 },
  recipeRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[3], minHeight: 48,
    borderRadius: radius.control, borderWidth: 1, marginBottom: spacing[2],
  },
  ends: { flexDirection: 'row', gap: spacing[2] },
  end: { flex: 1, gap: 2, padding: spacing[2], borderRadius: radius.control, borderWidth: 1 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: 0, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  block: { gap: spacing[3] },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: { paddingHorizontal: spacing[3], minHeight: 36, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  repeatTimes: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  countInput: { width: 72 },
  actions: { flexDirection: 'row', gap: spacing[3] },
});
