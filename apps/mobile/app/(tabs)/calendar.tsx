// Meal calendar (FR-5.1) — month / week / day modes, a paged anchor, drag-to-move
// booked meals, and FR-5.1 recurrence inside the booking sheet.
//
// Presentation — "Paper & Ink". The calendar is the one screen where the data
// *is* the design, so it is drawn as a calendar and not as a table of text:
//
//   • today          a filled ink disc behind the date number
//   • a day with meals a small ink dot under the number (or "+N" for overflow)
//   • the selected day an ink ring around the number, in every view mode
//
// Value does all the work — disc, ring, dot and rule — so the grid reads at a
// glance without a single hue. Below the grid, each meal slot is its own
// level-1 plate; the plan actions are quiet 44pt icon buttons, and the only
// filled plate on the screen belongs to the booking sheet's primary action.
import React, { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, RefreshControl, Modal, Image } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import SegmentedControl from '@/components/SegmentedControl';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import Input from '@/components/Input';
import EmptyState from '@/components/EmptyState';
import { Screen, Meta, StatusPill, IconButton } from '@/components/ui';
import SheetClose from '@/components/SheetClose';
import { LoadError } from '@/components/LoadError';
import CalendarPicker from '@/components/CalendarPicker';
import TimeRangePicker, { SLOT_DEFAULT_FRAME, clockLabel, type TimeFrame } from '@/components/TimeRangePicker';
import { SkeletonList } from '@/components/Skeleton';
import { listCalendar, listRecipes, bookMeal, buildRrule, moveCalendarEntry, type CalendarEntry, type RecipeSummary } from '@/lib/endpoints';
import {
  dayTimeline, groupByDay, hourLabels, isoDay, monthGrid, parseDay, stepAnchor, viewRange, viewTitle, weekDays,
  type CalendarViewMode, type DayCell,
} from '@/lib/calendarView';
import { syncMealReminders } from '@/lib/notifications';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { elevation } from '@/lib/theme/surfaces';
import MotionPressable from '@/lib/motion/MotionPressable';
import Reveal from '@/lib/motion/Reveal';
import { haptics } from '@/lib/haptics';
import { Illustrations } from '@/lib/illustrations';

type SlotKey = 'breakfast' | 'lunch' | 'dinner' | 'snack';
const SLOTS: Array<{ key: SlotKey; label: string; icon: 'croissant' | 'cooking-pot' | 'utensils-crossed' | 'cookie' }> = [
  { key: 'breakfast', label: 'Breakfast', icon: 'croissant' },
  { key: 'lunch', label: 'Lunch', icon: 'cooking-pot' },
  { key: 'dinner', label: 'Dinner', icon: 'utensils-crossed' },
  { key: 'snack', label: 'Snack', icon: 'cookie' },
];
const DOW = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
type Dow = (typeof DOW)[number];

export default function CalendarScreen() {
  const theme = useTheme();
  const today = useMemo(() => new Date(), []);
  // FR-5.1 view modes: month grid / week strip / single day.
  const [mode, setMode] = useState<CalendarViewMode>('week');
  const [anchor, setAnchor] = useState<Date>(today);
  const [selectedIso, setSelectedIso] = useState<string>(isoDay(today));
  const [refreshing, setRefreshing] = useState(false);
  const [bookingSlot, setBookingSlot] = useState<SlotKey | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // FR-5.1 drag-move: long-press an entry to "pick it up", tap a day to drop it.
  const [dragging, setDragging] = useState<CalendarEntry | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);

  const range = useMemo(() => viewRange(anchor, mode), [anchor, mode]);

  const load = useCallback(async () => {
    const res = await listCalendar(range.from, range.to);
    return (res.data || []) as CalendarEntry[];
  }, [range.from, range.to]);
  const { data: entries, loading, error, retry } = useEndpoint(load);

  const byDay = useMemo(() => groupByDay(entries ?? []), [entries]);
  const cells: DayCell[] = useMemo(
    () => (mode === 'month' ? monthGrid(anchor, today) : mode === 'week' ? weekDays(anchor, today) : weekDays(parseDay(selectedIso), today).filter((c) => c.iso === selectedIso)),
    [mode, anchor, selectedIso, today],
  );
  const activeIso = mode === 'week' ? selectedIso : mode === 'day' ? selectedIso : selectedIso;
  const activeDay = useMemo(() => parseDay(activeIso), [activeIso]);
  /** The quiet metric under the day heading: how much is actually planned. */
  const plannedCount = useMemo(
    () => (entries ?? []).filter((e: CalendarEntry) => e.date.slice(0, 10) === activeIso).length,
    [entries, activeIso],
  );
  /** Day view's hour grid: the active day's meals bucketed by slot hour. */
  const timeline = useMemo(
    () => dayTimeline((entries ?? []).filter((e: CalendarEntry) => e.date.slice(0, 10) === activeIso)),
    [entries, activeIso],
  );

  /** FR-5.1 — drop a long-pressed meal onto the tapped day (keeps its slot). */
  const dropOn = useCallback(async (targetIso: string) => {
    if (!dragging) return;
    const entry = dragging;
    setDragging(null);
    if (entry.date.slice(0, 10) === targetIso) return;
    setMovingId(entry.id);
    try {
      await moveCalendarEntry(entry.id, {
        date: targetIso,
        slot: entry.slot.toLowerCase() as SlotKey,
        scope: 'this',
      });
      retry();
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setMovingId(null);
    }
  }, [dragging, retry]);

  const pickDay = useCallback((iso: string) => {
    if (dragging) { void dropOn(iso); return; }
    setSelectedIso(iso);
    if (mode === 'month') setMode('day');
    if (mode === 'week') return;
    setAnchor(parseDay(iso));
  }, [dragging, dropOn, mode]);

  return (
    <Screen topInset={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }}
          tintColor={theme.primary}
        />
      }
          >
      <ChoplyTopBar showBack={false} />

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      <Reveal>
        <View style={styles.titleRow}>
          <View style={styles.titleCopy}>
            <AppText variant="display">{t('calendar.title')}</AppText>
            <Meta tabular>{t('calendar.subtitle')}</Meta>
          </View>
        </View>
      </Reveal>

      {/* FR-5.1 — month / week / day segmented control + pager. */}
      <Reveal index={1}>
        <View style={styles.viewBar}>
          <SegmentedControl
            options={(['month', 'week', 'day'] as const).map((m) => ({
              value: m,
              label: t(`calendar.${m}` as Parameters<typeof t>[0]),
            }))}
            value={mode}
            onChange={setMode}
            accessibilityLabel={t('calendar.title')}
          />
          <View style={styles.pager}>
            <Pressable
              onPress={() => { const next = stepAnchor(anchor, mode, -1); setAnchor(next); }}
              accessibilityRole="button"
              accessibilityLabel={t('calendar.previous')}
              hitSlop={8}
              style={styles.pagerButton}
            >
              <Icon name="chevron-left" size={18} color={theme.textSecondary} />
            </Pressable>
            <AppText variant="titleMedium" numberOfLines={1} style={styles.pagerTitle}>{viewTitle(anchor, mode)}</AppText>
            <Pressable
              onPress={() => { const next = stepAnchor(anchor, mode, 1); setAnchor(next); }}
              accessibilityRole="button"
              accessibilityLabel={t('calendar.next')}
              hitSlop={8}
              style={styles.pagerButton}
            >
              <Icon name="chevron-right" size={18} color={theme.textSecondary} />
            </Pressable>
          </View>
        </View>
      </Reveal>

      {dragging ? (
        <Reveal>
          <View style={[styles.dragHint, { backgroundColor: theme.inkSoft, borderColor: theme.inkBorder }]}>
            <Icon name="arrow-up-right" size={18} color={theme.text} />
            <AppText variant="caption" style={[styles.dragCopy, { color: theme.text }]}>
              {t('calendar.dragHint', { title: dragging.title || t('calendar.recipe') })}
            </AppText>
            <Pressable onPress={() => setDragging(null)} hitSlop={8} style={styles.dragCancel} accessibilityRole="button" accessibilityLabel={t('common.cancel')}>
              <AppText variant="captionStrong" style={{ color: theme.text }}>{t('common.cancel')}</AppText>
            </Pressable>
          </View>
        </Reveal>
      ) : null}

      {loading ? <SkeletonList rows={2} /> : null}

      <Reveal index={2}>
        {mode === 'month' ? (
          <Card level={1} padded={false}>
            <View style={styles.monthPad}>
              {/* Weekday rule: the grid says what it is before it draws numbers. */}
              <View style={styles.dowRow}>
                {DOW.map((d) => (
                  <View key={d} style={styles.dowCell}>
                    <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={1}>
                      {t(`calendar.dow.${d}` as Parameters<typeof t>[0])}
                    </AppText>
                  </View>
                ))}
              </View>
              <View style={[styles.monthRule, { backgroundColor: theme.border }]} />
              <View style={styles.monthGrid}>
                {cells.map((c) => {
                  const dayEntries = byDay.get(c.iso) ?? [];
                  const isSel = c.iso === activeIso;
                  return (
                    <MotionPressable
                      key={c.iso}
                      onPress={() => pickDay(c.iso)}
                      accessibilityRole="button"
                      accessibilityLabel={`${c.iso}${dayEntries.length ? `, ${dayEntries.length} meals` : ''}`}
                      accessibilityState={{ selected: isSel }}
                      style={styles.monthCell}
                    >
                      <View
                        style={[
                          styles.dateDisc,
                          { borderColor: isSel ? theme.ink : 'transparent' },
                          c.isToday && { backgroundColor: theme.ink, borderColor: theme.ink },
                        ]}
                      >
                        <AppText
                          tabular
                          style={[
                            typeScale.captionStrong,
                            // Days outside the focused month recede by *value*, not by
                            // transparency: dimming the whole cell drops the number under
                            // the 4.5:1 floor, and these dates are still tappable.
                            { color: c.isToday ? theme.onInverseSurface : c.outside ? theme.textSecondary : theme.text },
                          ]}
                        >
                          {c.date}
                        </AppText>
                      </View>
                      <View style={styles.dotRow}>
                        {dayEntries.slice(0, 2).map((e) => (
                          <View key={e.id} style={[styles.dot, { backgroundColor: c.outside ? theme.textSecondary : theme.ink }]} />
                        ))}
                        {dayEntries.length > 2 ? (
                          <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>+{dayEntries.length - 2}</AppText>
                        ) : null}
                      </View>
                    </MotionPressable>
                  );
                })}
              </View>
            </View>
          </Card>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
            {cells.map((c) => {
              const isSel = c.iso === activeIso;
              return (
                <MotionPressable
                  key={c.iso}
                  onPress={() => pickDay(c.iso)}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.iso}`}
                  accessibilityState={{ selected: isSel }}
                  style={[
                    styles.day,
                    {
                      backgroundColor: theme.surface,
                      borderColor: isSel ? theme.ink : theme.border,
                      borderWidth: isSel ? 1.5 : 1,
                    },
                    isSel ? null : elevation(1, theme, theme.mode),
                  ]}
                >
                  <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={1}>
                    {parseDay(c.iso).toLocaleDateString(undefined, { weekday: 'short' })}
                  </AppText>
                  <View
                    style={[
                      styles.dayDisc,
                      c.isToday && { backgroundColor: theme.ink },
                    ]}
                  >
                    <AppText
                      tabular
                      style={[typeScale.titleMedium, { color: c.isToday ? theme.onInverseSurface : theme.text }]}
                    >
                      {c.date}
                    </AppText>
                  </View>
                  <View style={styles.dotRow}>
                    {(byDay.get(c.iso)?.length ?? 0) > 0 ? (
                      <View style={[styles.dot, { backgroundColor: theme.ink }]} />
                    ) : null}
                  </View>
                </MotionPressable>
              );
            })}
          </ScrollView>
        )}
      </Reveal>

      <Reveal index={3}>
        <View style={styles.dayHead}>
          <View style={styles.titleCopy}>
            <AppText variant="title">
              {activeIso === isoDay(today) ? t('calendar.cookToday') : viewTitle(activeDay, 'day')}
            </AppText>
            <Meta tabular>
              {plannedCount === 0 ? t('calendar.empty') : `${plannedCount} ${t('calendar.planned').toLowerCase()}`}
            </Meta>
          </View>
        </View>
        {plannedCount === 0 ? (
          <Image
            source={Illustrations.mealCalendar}
            style={styles.emptyArt}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        ) : null}
      </Reveal>

      {mode === 'day' ? (
        // FR-5.1 day view: the whole day as an hour grid (00:00–23:00), with
        // each planned meal sitting on its slot's hour. Meals come from the
        // same `entries` list the slot cards below use, so nothing here can
        // disagree with them.
        <Reveal index={3}>
          <Card level={1} padded={false} style={styles.timelineCard}>
            {hourLabels().map((label, hour) => {
              const items = timeline.filter((it) => it.hour === hour);
              return (
                <View key={label} style={[styles.hourRow, hour > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border }]}>
                  <AppText tabular style={[typeScale.caption, styles.hourLabel, { color: theme.textSecondary }]}>{label}</AppText>
                  <View style={styles.hourBody}>
                    {items.map(({ entry }) => (
                      <MotionPressable
                        key={entry.id}
                        onPress={() => { haptics.selection(); router.push(`/calendar/entry/${entry.id}`); }}
                        accessibilityRole="button"
                        accessibilityLabel={`${entry.title || t('calendar.planned')} ${entry.slot}`}
                        style={[styles.timelineEntry, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
                      >
                        <View style={[styles.slotGlyphSmall, { backgroundColor: theme.inkSoft }]}>
                          <Icon name={SLOTS.find((s) => s.key === entry.slot.toLowerCase())?.icon ?? 'cooking-pot'} size={14} color={theme.text} />
                        </View>
                        <AppText variant="captionStrong" numberOfLines={1} style={{ flex: 1, color: theme.text }}>
                          {entry.title || t('calendar.planned')}
                        </AppText>
                        {entry.startMinute != null && entry.endMinute != null ? (
                          <Meta tabular>{`${clockLabel(entry.startMinute)}–${clockLabel(entry.endMinute)}`}</Meta>
                        ) : (
                          <Meta>{`${entry.servings} ${t('calendar.servings')}`}</Meta>
                        )}
                      </MotionPressable>
                    ))}
                  </View>
                </View>
              );
            })}
          </Card>
        </Reveal>
      ) : null}

      {SLOTS.map((slot, si) => {
        const slotEntries = (entries ?? []).filter((e: CalendarEntry) =>
          e.slot.toLowerCase() === slot.key && e.date.slice(0, 10) === activeIso,
        );
        return (
          <Reveal key={slot.key} index={4 + si}>
            <Card level={1} padded={false} style={styles.slotCard}>
              <View style={styles.slotHead}>
                <View style={styles.slotTitle}>
                  <View style={[styles.slotGlyph, { backgroundColor: theme.surfaceMuted }]}>
                    <Icon name={slot.icon} size={18} color={theme.text} />
                  </View>
                  <AppText variant="titleMedium">{slot.label}</AppText>
                </View>
                <IconButton
                  name="plus"
                  size={18}
                  label={`Plan ${slot.label}`}
                  onPress={() => { setActionError(null); setBookingSlot(slot.key); }}
                />
              </View>
              {slotEntries.length ? slotEntries.map((e, i) => (
                <MotionPressable
                  key={e.id}
                  onPress={() => { haptics.selection(); router.push(`/calendar/entry/${e.id}`); }}
                  onLongPress={() => { haptics.impact(); setDragging(e); }}
                  delayLongPress={350}
                  accessibilityRole="button"
                  accessibilityLabel={`${e.title || t('calendar.planned')} — ${t('calendar.openEntry')}`}
                  accessibilityHint={t('calendar.longPressHint')}
                  style={[
                    styles.entry,
                    i > 0 && { borderTopWidth: 1, borderTopColor: theme.border },
                    movingId === e.id && styles.moving,
                  ]}
                >
                  <View style={styles.entryCopy}>
                    <AppText variant="bodyLarge" numberOfLines={2}>{e.title || t('calendar.planned')}</AppText>
                    <View style={styles.entryMeta}>
                      <Meta tabular>{`${e.servings} ${t('calendar.servings')}`}</Meta>
                      {(e.inventoryFlags ?? []).slice(0, 3).map((f, i2) => (
                        <StatusPill
                          key={i2}
                          icon={f.kind === 'expired' ? 'octagon-alert' : f.kind === 'missing' || f.kind === 'insufficient' ? 'circle-minus' : 'triangle-alert'}
                          label={`${f.ingredientName}: ${f.kind}`}
                          tone={f.kind === 'expired' ? 'bad' : 'warn'}
                        />
                      ))}
                    </View>
                  </View>
                  <Icon name="chevron-right" size={18} color={theme.textSecondary} />
                </MotionPressable>
              )) : (
                <View style={styles.slotEmpty}>
                  <Meta>{t('calendar.empty')}</Meta>
                </View>
              )}
            </Card>
          </Reveal>
        );
      })}

      <BookingSheet
        slot={bookingSlot}
        date={activeIso}
        onClose={() => setBookingSlot(null)}
        onBooked={() => { setBookingSlot(null); retry(); }}
        onError={(m) => { setBookingSlot(null); setActionError(m); }}
      />
    </Screen>
  );
}

function BookingSheet({ slot, date, onClose, onBooked, onError }: {
  slot: SlotKey | null;
  date: string;
  onClose: () => void;
  onBooked: () => void;
  onError: (m: string) => void;
}) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const load = useCallback(() => listRecipes(undefined, query.trim() || undefined), [query]);
  const { data, loading, error, retry } = useEndpoint(load, [query]);
  const recipes = (data?.data ?? []) as RecipeSummary[];
  const [saving, setSaving] = useState<string | null>(null);
  // FR-5.1 recurrence, cal.com-style: how the series repeats you pick by spec
  // (weekly on chosen days, or every day), and how many occurrences it has.
  const [repeatOn, setRepeatOn] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'weekly' | 'daily'>('weekly');
  const [repeatDays, setRepeatDays] = useState<Dow[]>([]);
  const [repeatCount, setRepeatCount] = useState('4');
  // The time frame the meal occupies, and how many days it lands on.
  // `spanDays` is the one-tap answer ("2 days", "7 days"); `customEnd` opens a
  // date picker for anything else, and both become the same RRULE (DAILY with
  // COUNT or UNTIL), so the server expands them exactly like any repeat.
  const [frame, setFrame] = useState<TimeFrame | null>(null);
  const [spanDays, setSpanDays] = useState<1 | 2 | 7 | 'custom'>(1);
  const [customEnd, setCustomEnd] = useState<string | null>(null);
  const activeFrame = frame ?? (slot ? SLOT_DEFAULT_FRAME[slot] : { start: 19 * 60, end: 20 * 60 });
  // FR-5.2 reminder: minutes BEFORE the meal; 480 is the morning-of preset the
  // server seeds by default. `reminderSet` tracks the choice, including none.
  const [reminderOffsets, setReminderOffsets] = useState<number[]>([60]);
  const REMINDER_CHOICES: Array<{ minutes: number; label: string }> = [
    { minutes: 30, label: t('calendar.remind30') },
    { minutes: 60, label: t('calendar.remind60') },
    { minutes: 120, label: t('calendar.remind120') },
    { minutes: 480, label: t('calendar.remindMorning') },
  ];
  const toggleReminder = (minutes: number) => {
    haptics.selection();
    setReminderOffsets((prev) => (prev.includes(minutes) ? prev.filter((m) => m !== minutes) : [...prev, minutes].sort((a, b) => a - b)));
  };

  const choose = async (recipe: RecipeSummary) => {
    if (!slot || saving) return;
    setSaving(recipe.id);
    try {
      // Multi-day and repeat are the same contract: an RRULE. A span of N
      // days is DAILY for N occurrences; a custom span is DAILY until its end
      // date. The explicit repeat editor still wins when it is switched on.
      const spanRule = spanDays === 1
        ? undefined
        : spanDays === 'custom' && customEnd
          ? buildRrule({ freq: 'DAILY', until: customEnd })
          : buildRrule({ freq: 'DAILY', count: spanDays === 'custom' ? 2 : spanDays });
      const recurrence = repeatOn
        ? repeatMode === 'daily'
          ? { rule: buildRrule({ freq: 'DAILY', count: Number(repeatCount) || 4 }) }
          : repeatDays.length > 0
            ? { rule: buildRrule({ freq: 'WEEKLY', byDay: repeatDays, count: Number(repeatCount) || 4 }) }
            : undefined
        : spanRule ? { rule: spanRule } : undefined;
      const entry = await bookMeal({
        recipeId: recipe.id,
        date,
        slot,
        servings: recipe.servings ?? 2,
        startMinute: activeFrame.start,
        endMinute: activeFrame.end,
        ...(recurrence ? { recurrence } : {}),
      });
      // FR-5.2: schedule the chosen reminders on-device so they fire even when
      // the app is killed. Empty selection removes the server's default presets.
      const booked = (entry as { id?: string }).id;
      if (booked) {
        const [y, m, d] = date.split('-').map(Number);
        void syncMealReminders({
          entryId: booked,
          recipeTitle: recipe.title,
          slotLabel: slot,
          mealDate: new Date(y!, (m ?? 1) - 1, d ?? 1, 12, 0),
          offsetMinutes: reminderOffsets,
        }).catch(() => undefined);
      }
      onBooked();
    } catch (e) { onError(errorMessage(e)); }
    finally { setSaving(null); }
  };

  return (
    <Modal visible={slot !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.backdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel="Close booking sheet">
        <Pressable
          style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(3, theme, theme.mode)]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <View style={styles.sheetHead}>
            <View style={styles.sheetHeadCopy}>
              <AppText variant="title">Plan {slot}</AppText>
              <Meta tabular>{date}</Meta>
            </View>
            <SheetClose onClose={onClose} />
          </View>

          {/* Everything above the recipe list scrolls as one block: the time
              frame, the day span and the repeat editor can exceed a small
              phone's 80% sheet, and a control you cannot reach is a control
              that does not exist. The list and Cancel stay pinned so the
              primary path (pick a recipe) is always visible. */}
          <ScrollView style={styles.optionsScroll} showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: spacing[3] }}>

          {/* The time frame this meal occupies. Default is the slot's usual
              mealtime; the cook can pick a preset or step it to any window. */}
          <View style={styles.repeatBlock}>
            <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>When</AppText>
            <TimeRangePicker value={activeFrame} onChange={setFrame} />
          </View>

          {/* How many days it lands on: 2 days, a week, or a custom end date.
              These are quick answers for the same RRULE the repeat editor
              below builds by hand. */}
          <View style={styles.repeatBlock}>
            <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>Add to</AppText>
            <View style={styles.chipRow}>
              {([1, 2, 7, 'custom'] as const).map((d) => {
                const on = spanDays === d;
                return (
                  <MotionPressable
                    key={String(d)}
                    onPress={() => { haptics.selection(); setSpanDays(d); }}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    style={[
                      styles.dayChip,
                      on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                  >
                    <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }]}>
                      {d === 1 ? 'Just this day' : d === 'custom' ? 'Custom' : `${d} days`}
                    </AppText>
                  </MotionPressable>
                );
              })}
            </View>
            {spanDays === 'custom' ? (
              <View style={{ gap: spacing[2] }}>
                <Meta>{customEnd ? `Until ${customEnd}` : 'Pick the last day'}</Meta>
                <CalendarPicker value={customEnd ?? date} onChange={setCustomEnd} initialMonth={date} />
              </View>
            ) : null}
          </View>

          {/* FR-5.1 recurrence editor, cal.com-shaped: weekly on chosen days
              or every day, for a chosen number of occurrences. */}
          <Pressable
            onPress={() => { haptics.selection(); setRepeatOn((v) => !v); }}
            accessibilityRole="switch"
            accessibilityState={{ checked: repeatOn }}
            style={styles.switchRow}
          >
            <View
              style={[
                styles.checkbox,
                repeatOn
                  ? { backgroundColor: theme.ink, borderColor: theme.ink }
                  : { backgroundColor: 'transparent', borderColor: theme.inkBorder },
              ]}
            >
              {repeatOn ? <Icon name="circle-check" size={14} color={theme.onInverseSurface} /> : null}
            </View>
            <AppText style={{ color: theme.text }}>{t('calendar.repeatWeekly')}</AppText>
          </Pressable>

          {repeatOn ? (
            <View style={styles.repeatBlock}>
              <View style={styles.chipRow}>
                {(['weekly', 'daily'] as const).map((m) => {
                  const on = repeatMode === m;
                  return (
                    <MotionPressable
                      key={m}
                      onPress={() => { haptics.selection(); setRepeatMode(m); }}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      style={[
                        styles.dayChip,
                        on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
                      ]}
                    >
                      <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }]}>
                        {m === 'weekly' ? t('calendar.repeatWeekly') : t('calendar.repeatDaily')}
                      </AppText>
                    </MotionPressable>
                  );
                })}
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
                        accessibilityLabel={t(`calendar.dow.${d}` as Parameters<typeof t>[0])}
                        style={[
                          styles.dayChip,
                          on
                            ? { backgroundColor: theme.ink, borderColor: theme.ink }
                            : { backgroundColor: theme.surface, borderColor: theme.border },
                        ]}
                      >
                        <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }]}>
                          {t(`calendar.dow.${d}` as Parameters<typeof t>[0])}
                        </AppText>
                      </MotionPressable>
                    );
                  })}
                </View>
              ) : null}
              <View style={styles.repeatTimes}>
                <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{t('calendar.repeatTimes')}</AppText>
                <View style={styles.countInput}>
                  <Input
                    value={repeatCount}
                    onChangeText={setRepeatCount}
                    keyboardType="number-pad"
                    accessibilityLabel={t('calendar.repeatTimes')}
                  />
                </View>
              </View>
              <Meta>{t('calendar.repeatHint')}</Meta>
            </View>
          ) : null}

          {/* FR-5.2 reminders: a multi-choice of offsets before the meal. */}
          <View style={styles.repeatBlock}>
            <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('calendar.remindTitle')}</AppText>
            <View style={styles.chipRow}>
              {REMINDER_CHOICES.map((r) => {
                const on = reminderOffsets.includes(r.minutes);
                return (
                  <MotionPressable
                    key={r.minutes}
                    onPress={() => toggleReminder(r.minutes)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={r.label}
                    style={[
                      styles.dayChip,
                      on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { backgroundColor: theme.surface, borderColor: theme.border },
                    ]}
                  >
                    <AppText style={[typeScale.captionStrong, { color: on ? theme.onInverseSurface : theme.textSecondary }]}>{r.label}</AppText>
                  </MotionPressable>
                );
              })}
            </View>
            <Meta>{reminderOffsets.length ? t('calendar.remindHint') : t('calendar.remindNone')}</Meta>
          </View>
          </ScrollView>

          {error ? <LoadError message={error} onRetry={retry} /> : null}
          {loading ? <SkeletonList rows={3} /> : null}

          <Input
            value={query}
            onChangeText={setQuery}
            placeholder={t('library.searchPlaceholder')}
            accessibilityLabel={t('library.searchPlaceholder')}
            icon={<Icon name="search" size={18} color={theme.textSecondary} />}
          />

          <ScrollView style={styles.recipeList} showsVerticalScrollIndicator={false}>
            {recipes.map((r) => (
              <MotionPressable
                key={r.id}
                onPress={() => { haptics.selection(); void choose(r); }}
                disabled={saving !== null}
                accessibilityRole="button"
                accessibilityLabel={`Plan ${r.title}`}
                style={[styles.recipeRow, { backgroundColor: theme.surface, borderColor: theme.border, opacity: saving !== null && saving !== r.id ? 0.5 : 1 }]}
              >
                <AppText variant="titleMedium" numberOfLines={1} style={styles.recipeName}>{r.title}</AppText>
                {saving === r.id ? <Icon name="loader-2" size={18} color={theme.textSecondary} /> : <Icon name="plus" size={18} color={theme.ink} />}
              </MotionPressable>
            ))}
            {!loading && !error && recipes.length === 0 ? (
              <EmptyState
                icon="book-open"
                title={query.trim() ? t('library.noMatch') : 'No recipes to plan yet'}
                actionLabel="Add a recipe"
                onAction={() => { onClose(); router.push('/recipe/edit'); }}
              />
            ) : null}
          </ScrollView>

          <Button label="Cancel" variant="quiet" onPress={onClose} style={styles.sheetAction} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing[3] },
  titleCopy: { flex: 1, gap: spacing[1] },
  viewBar: { gap: spacing[3] },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  pagerButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pagerTitle: { flex: 1, textAlign: 'center' },
  dragHint: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingVertical: spacing[2], paddingHorizontal: spacing[3],
    borderRadius: radius.control, borderWidth: 1, minHeight: 44,
  },
  dragCopy: { flex: 1 },
  dragCancel: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing[2] },

  // Month grid: 7 equal columns, no gaps — the cells tile like a calendar page.
  monthPad: { padding: spacing[2] },
  dowRow: { flexDirection: 'row', alignItems: 'center' },
  dowCell: { width: '14.2857%', alignItems: 'center', paddingVertical: spacing[1] },
  monthRule: { height: 1, marginBottom: spacing[1] },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  monthCell: { width: '14.2857%', minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: spacing[1] },
  dateDisc: {
    width: 28, height: 28, borderRadius: radius.pill, borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 8, justifyContent: 'center' },
  dot: { width: 5, height: 5, borderRadius: radius.pill },

  // Week / day rail: one plate per day, ring for selected, disc for today.
  dayRow: { gap: spacing[2], paddingRight: spacing[1] },
  day: {
    width: 58, height: 82, borderRadius: radius.card,
    alignItems: 'center', justifyContent: 'center', gap: spacing[1],
  },
  dayDisc: { width: 30, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },

  dayHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: spacing[3] },
  emptyArt: { width: '100%', height: 160 },

  slotCard: { overflow: 'hidden' },
  // Day timeline: one ruled hour per row, meals placed on their slot's hour.
  timelineCard: { overflow: 'hidden' },
  hourRow: { flexDirection: 'row', alignItems: 'flex-start', minHeight: 40, paddingRight: spacing[3] },
  hourLabel: { width: 52, paddingTop: spacing[2], paddingLeft: spacing[3] },
  hourBody: { flex: 1, gap: spacing[1], paddingVertical: spacing[1] },
  timelineEntry: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[2],
    paddingHorizontal: spacing[2], paddingVertical: spacing[2],
    borderRadius: radius.control, borderWidth: 1, minHeight: 36,
  },
  slotGlyphSmall: { width: 24, height: 24, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  slotHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing[4], paddingVertical: spacing[3], gap: spacing[3],
  },
  slotTitle: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  slotGlyph: { width: 32, height: 32, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  entry: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3], minHeight: 56,
  },
  entryCopy: { flex: 1, gap: spacing[1] },
  entryMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  moving: { opacity: 0.4 },
  slotEmpty: { paddingHorizontal: spacing[4], paddingBottom: spacing[4] },

  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet,
    borderWidth: 1, borderBottomWidth: 0,
    padding: spacing[4], paddingBottom: spacing[6], gap: spacing[3], maxHeight: '80%',
  },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: radius.pill },
  sheetHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing[3] },
  sheetHeadCopy: { flex: 1, gap: spacing[1] },
  sheetAction: { alignSelf: 'stretch' },
  optionsScroll: { flexShrink: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  repeatBlock: { gap: spacing[3] },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  dayChip: {
    paddingHorizontal: spacing[3], height: 34, borderRadius: radius.control, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  repeatTimes: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  countInput: { width: 72 },
  recipeList: { maxHeight: 340 },
  recipeRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[3], minHeight: 52,
    borderRadius: radius.control, borderWidth: 1, marginBottom: spacing[2],
  },
  recipeName: { flex: 1 },
});
