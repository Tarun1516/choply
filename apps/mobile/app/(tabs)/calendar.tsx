import React, { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, RefreshControl, Modal, TextInput } from 'react-native';
import { router } from 'expo-router';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import AppText from '@/components/AppText';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { Screen, SectionHeader, Meta, StatusPill } from '@/components/ui';
import { LoadError, LoadingLine } from '@/components/LoadError';
import { listCalendar, listRecipes, bookMeal, buildRrule, moveCalendarEntry, type CalendarEntry, type RecipeSummary } from '@/lib/endpoints';
import {
  addDays, groupByDay, isoDay, monthGrid, parseDay, stepAnchor, viewRange, viewTitle, weekDays,
  type CalendarViewMode, type DayCell,
} from '@/lib/calendarView';
import { syncMealReminders } from '@/lib/notifications';
import { useEndpoint, errorMessage } from '@/lib/useEndpoint';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { radius, spacing } from '@/lib/theme/tokens';

type SlotKey = 'breakfast' | 'lunch' | 'dinner' | 'snack';
const SLOTS: Array<{ key: SlotKey; label: string; icon: 'croissant' | 'cooking-pot' | 'utensils-crossed' | 'cookie' }> = [
  { key: 'breakfast', label: 'Breakfast', icon: 'croissant' },
  { key: 'lunch', label: 'Lunch', icon: 'cooking-pot' },
  { key: 'dinner', label: 'Dinner', icon: 'utensils-crossed' },
  { key: 'snack', label: 'Snack', icon: 'cookie' },
];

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
    <Screen
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => { setRefreshing(true); retry(); setTimeout(() => setRefreshing(false), 200); }}
          tintColor={theme.primary}
        />
      }
    >
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">{t('calendar.title')}</AppText>
        <Meta>{t('calendar.subtitle')}</Meta>
      </View>

      {error ? <LoadError message={error} onRetry={retry} /> : null}
      {loading ? <LoadingLine label={t('common.loading')} /> : null}
      {actionError ? <LoadError message={actionError} onRetry={() => setActionError(null)} /> : null}

      {/* FR-5.1 — month / week / day segmented control + pager. */}
      <View style={styles.viewBar}>
        <View style={styles.segmented}>
          {(['month', 'week', 'day'] as const).map((m) => (
            <Pressable
              key={m}
              onPress={() => setMode(m)}
              accessibilityRole="tab"
              accessibilityState={{ selected: mode === m }}
              accessibilityLabel={t(`calendar.${m}` as Parameters<typeof t>[0])}
              style={[styles.segment, { backgroundColor: mode === m ? theme.ink : 'transparent' }]}
            >
              <AppText variant="captionStrong" style={{ color: mode === m ? theme.onInverseSurface : theme.textSecondary }}>
                {t(`calendar.${m}` as Parameters<typeof t>[0])}
              </AppText>
            </Pressable>
          ))}
        </View>
        <View style={styles.pager}>
          <Pressable
            onPress={() => { const next = stepAnchor(anchor, mode, -1); setAnchor(next); }}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.previous')}
            hitSlop={8}
            style={{ padding: 6 }}
          >
            <Icon name="chevron-left" size={18} color={theme.textSecondary} />
          </Pressable>
          <AppText variant="titleMedium" numberOfLines={1} style={styles.pagerTitle}>{viewTitle(anchor, mode)}</AppText>
          <Pressable
            onPress={() => { const next = stepAnchor(anchor, mode, 1); setAnchor(next); }}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.next')}
            hitSlop={8}
            style={{ padding: 6 }}
          >
            <Icon name="chevron-right" size={18} color={theme.textSecondary} />
          </Pressable>
        </View>
      </View>

      {dragging ? (
        <View style={[styles.dragHint, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}>
          <Icon name="arrow-up-right" size={16} color={theme.primary} />
          <AppText variant="caption" style={{ color: theme.primary }}>
            {t('calendar.dragHint', { title: dragging.title || t('calendar.recipe') })}
          </AppText>
          <Pressable onPress={() => setDragging(null)} hitSlop={8}><AppText variant="captionStrong" style={{ color: theme.primary }}>{t('common.cancel')}</AppText></Pressable>
        </View>
      ) : null}

      {mode === 'month' ? (
        <View style={styles.monthGrid}>
          {cells.map((c) => {
            const dayEntries = byDay.get(c.iso) ?? [];
            const isSel = c.iso === activeIso;
            return (
              <Pressable
                key={c.iso}
                onPress={() => pickDay(c.iso)}
                accessibilityRole="button"
                accessibilityLabel={`${c.iso}${dayEntries.length ? `, ${dayEntries.length} meals` : ''}`}
                accessibilityState={{ selected: isSel }}
                style={[
                  styles.monthCell,
                  {
                    borderColor: isSel ? theme.ink : theme.border,
                    backgroundColor: isSel ? theme.surfaceMuted : c.outside ? theme.bg : theme.surface,
                    opacity: c.outside ? 0.5 : 1,
                  },
                ]}
              >
                <View style={[styles.monthDate, c.isToday && { backgroundColor: theme.primary }]}>
                  <AppText variant="captionStrong" style={{ color: c.isToday ? theme.onPrimary : theme.text }}>{c.date}</AppText>
                </View>
                {dayEntries.slice(0, 2).map((e) => (
                  <View key={e.id} style={[styles.monthDot, { backgroundColor: theme.secondary }]} />
                ))}
                {dayEntries.length > 2 ? <AppText variant="caption" style={{ color: theme.textSecondary }}>+{dayEntries.length - 2}</AppText> : null}
              </Pressable>
            );
          })}
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.dayRow}>
          {cells.map((c) => {
            const isSel = c.iso === activeIso;
            return (
              <Pressable
                key={c.iso}
                onPress={() => pickDay(c.iso)}
                accessibilityRole="button"
                accessibilityLabel={`${c.iso}`}
                accessibilityState={{ selected: isSel }}
                style={({ pressed }) => [
                  styles.day,
                  {
                    borderColor: isSel ? theme.ink : theme.border,
                    backgroundColor: isSel ? theme.ink : theme.surface,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <AppText variant="caption" style={{ color: isSel ? theme.onInverseSurface : theme.textSecondary }}>
                  {parseDay(c.iso).toLocaleDateString(undefined, { weekday: 'short' })}
                </AppText>
                <AppText variant="titleMedium" style={{ color: isSel ? theme.onInverseSurface : theme.text }}>{c.date}</AppText>
                {(byDay.get(c.iso)?.length ?? 0) > 0 ? (
                  <View style={[styles.dot, { backgroundColor: isSel ? theme.onInverseSurface : theme.primary }]} />
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      <SectionHeader title={activeIso === isoDay(today) ? t('calendar.cookToday') : viewTitle(activeDay, 'day')} />
      {SLOTS.map((slot) => {
        const slotEntries = (entries ?? []).filter((e: CalendarEntry) =>
          e.slot.toLowerCase() === slot.key && e.date.slice(0, 10) === activeIso,
        );
        return (
          <Card key={slot.key}>
            <View style={styles.slotHead}>
              <View style={styles.slotTitle}>
                <Icon name={slot.icon} size={18} color={theme.textSecondary} />
                <AppText variant="titleMedium">{slot.label}</AppText>
              </View>
              <Pressable
                onPress={() => { setActionError(null); setBookingSlot(slot.key); }}
                accessibilityRole="button"
                accessibilityLabel={`Plan ${slot.label}`}
                hitSlop={8}
                style={{ padding: 6 }}
              >
                <Icon name="plus" size={18} color={theme.primary} />
              </Pressable>
            </View>
            {slotEntries.length ? slotEntries.map((e) => (
              <Pressable
                key={e.id}
                onPress={() => router.push(`/calendar/entry/${e.id}`)}
                onLongPress={() => setDragging(e)}
                delayLongPress={350}
                accessibilityRole="button"
                accessibilityLabel={`${e.title || t('calendar.planned')} — ${t('calendar.openEntry')}`}
                accessibilityHint={t('calendar.longPressHint')}
                style={({ pressed }) => [styles.entry, pressed && { opacity: 0.7 }, movingId === e.id && { opacity: 0.4 }]}
              >
                <View style={{ flex: 1, gap: 4 }}>
                  <AppText variant="body">{e.title || t('calendar.planned')}</AppText>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Meta tabular>{`${e.servings} ${t('calendar.servings')}`}</Meta>
                    {(e.inventoryFlags ?? []).slice(0, 3).map((f, i) => (
                      <StatusPill
                        key={i}
                        icon={f.kind === 'expired' ? 'octagon-alert' : f.kind === 'missing' || f.kind === 'insufficient' ? 'circle-minus' : 'triangle-alert'}
                        label={`${f.ingredientName}: ${f.kind}`}
                        tone={f.kind === 'expired' ? 'bad' : 'warn'}
                      />
                    ))}
                  </View>
                </View>
                <Icon name="chevron-right" size={16} color={theme.textSecondary} />
              </Pressable>
            )) : <Meta>{t('calendar.empty')}</Meta>}
          </Card>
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
  const load = useCallback(() => listRecipes(), []);
  const { data, loading, error, retry } = useEndpoint(load);
  const recipes = (data?.data ?? []) as RecipeSummary[];
  const [saving, setSaving] = useState<string | null>(null);
  // FR-5.1 recurrence: a compact RRULE (weekly on selected days, N times).
  const [repeatOn, setRepeatOn] = useState(false);
  const [repeatDays, setRepeatDays] = useState<Array<'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'>>([]);
  const [repeatCount, setRepeatCount] = useState('4');

  const choose = async (recipe: RecipeSummary) => {
    if (!slot) return;
    setSaving(recipe.id);
    try {
      const recurrence = repeatOn && repeatDays.length > 0
        ? { rule: buildRrule({ freq: 'WEEKLY', byDay: repeatDays, count: Number(repeatCount) || 4 }) }
        : undefined;
      const entry = await bookMeal({
        recipeId: recipe.id,
        date,
        slot,
        servings: recipe.servings ?? 2,
        ...(recurrence ? { recurrence } : {}),
      });
      // FR-5.2: schedule the default local reminders (morning-of 08:00 +
      // 60 min before) on-device so they fire even when the app is killed.
      const booked = (entry as { id?: string }).id;
      if (booked) {
        const [y, m, d] = date.split('-').map(Number);
        void syncMealReminders({
          entryId: booked,
          recipeTitle: recipe.title,
          slotLabel: slot,
          mealDate: new Date(y!, (m ?? 1) - 1, d ?? 1, 12, 0),
          offsetMinutes: [480, 60],
        }).catch(() => undefined);
      }
      onBooked();
    } catch (e) { onError(errorMessage(e)); }
    finally { setSaving(null); }
  };

  return (
    <Modal visible={slot !== null} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close booking sheet">
        <Pressable style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]} onPress={(e) => e.stopPropagation()}>
          <View style={[styles.handle, { backgroundColor: theme.border }]} />
          <AppText variant="title">Plan {slot}</AppText>
          <Meta>{date}</Meta>
          {/* FR-5.1 recurrence editor: repeat weekly on chosen days, N times. */}
          <Pressable onPress={() => setRepeatOn((v) => !v)} accessibilityRole="switch" accessibilityState={{ checked: repeatOn }} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 20, height: 20, borderRadius: 5, borderWidth: 1.5, borderColor: repeatOn ? theme.primary : theme.border, backgroundColor: repeatOn ? theme.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {repeatOn ? <Icon name="circle-check" size={12} color={theme.onPrimary} /> : null}
            </View>
            <AppText style={{ color: theme.text }}>{t('calendar.repeatWeekly')}</AppText>
          </Pressable>
          {repeatOn ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const).map((d) => {
                  const on = repeatDays.includes(d);
                  return (
                    <Pressable
                      key={d}
                      onPress={() => setRepeatDays((prev) => (on ? prev.filter((x) => x !== d) : [...prev, d]))}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={t(`calendar.dow.${d}` as Parameters<typeof t>[0])}
                      style={[styles.sortChip, { borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primarySoft : theme.surface }]}
                    >
                      <AppText variant="caption" style={{ color: on ? theme.primary : theme.textSecondary }}>{t(`calendar.dow.${d}` as Parameters<typeof t>[0])}</AppText>
                    </Pressable>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppText style={{ color: theme.textSecondary }}>{t('calendar.repeatTimes')}</AppText>
                <TextInput
                  value={repeatCount}
                  onChangeText={setRepeatCount}
                  keyboardType="number-pad"
                  accessibilityLabel={t('calendar.repeatTimes')}
                  style={{ width: 64, borderWidth: 1, borderColor: theme.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, color: theme.text, backgroundColor: theme.bg }}
                />
              </View>
            </View>
          ) : null}
          {error ? <LoadError message={error} onRetry={retry} /> : null}
          {loading ? <LoadingLine label="Loading recipes…" /> : null}
          <ScrollView style={styles.recipeList}>
            {recipes.map((r) => (
              <Pressable
                key={r.id}
                onPress={() => choose(r)}
                accessibilityRole="button"
                accessibilityLabel={`Plan ${r.title}`}
                style={({ pressed }) => [styles.recipeRow, { borderColor: theme.border, opacity: pressed ? 0.7 : 1 }]}
              >
                <AppText variant="titleMedium" numberOfLines={1} style={styles.recipeName}>{r.title}</AppText>
                {saving === r.id ? <Icon name="loader-2" size={16} color={theme.primary} /> : <Icon name="plus" size={16} color={theme.primary} />}
              </Pressable>
            ))}
            {!loading && !error && recipes.length === 0 ? (
              <View style={styles.empty}>
                <AppText tone="secondary">No recipes to plan yet</AppText>
                <Button label="Add a recipe" variant="action" small onPress={onClose} />
              </View>
            ) : null}
          </ScrollView>
          <Button label="Cancel" variant="quiet" onPress={onClose} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  heading: { gap: 8 },
  viewBar: { gap: 10 },
  segmented: { flexDirection: 'row', alignSelf: 'flex-start', padding: 3, borderRadius: 999, borderWidth: 1 },
  segment: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pagerTitle: { flex: 1, textAlign: 'center' },
  dragHint: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: radius.md, borderWidth: 1 },
  sortChip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  monthGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  monthCell: { width: '13.4%', minHeight: 62, borderRadius: 10, borderWidth: 1, padding: 4, gap: 3, alignItems: 'center' },
  monthDate: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  monthDot: { width: 6, height: 6, borderRadius: 3 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dayRow: { gap: 8, paddingRight: 4 },
  day: { width: 56, height: 68, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  slotHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  slotTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entry: { paddingTop: 12, gap: 4 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,15,10,0.48)' },
  sheet: { borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, borderWidth: 1, borderBottomWidth: 0, padding: spacing[4], gap: spacing[3], maxHeight: '70%' },
  handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2 },
  recipeList: { maxHeight: 360 },
  recipeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: radius.card, borderWidth: 1, marginBottom: 8 },
  recipeName: { flex: 1 },
  empty: { padding: 20, alignItems: 'center', gap: 12 },
});
