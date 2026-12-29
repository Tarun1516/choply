// Calendar entry detail: servings scale, inventory flags, reminders (FR-5.2/5.3)
// + "Cooked it" post-cook flow (FR-5.4): mark cooked → one-tap pantry decrement.
import { askForReviewAfterCook } from '@/lib/reviewPrompt';
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, Alert, ScrollView, Image, StyleSheet } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { bookMeal, moveCalendarEntry, deleteCalendarEntry, updateCalendarEntryNotes, type MoveScope } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { syncMealReminders } from '@/lib/notifications';
import { fromServerOffset, mealStart, sortReminders, toServerOffset } from '@/lib/reminders';
import ReminderPicker from '@/components/calendar/ReminderPicker';
import { clockLabel, SLOT_DEFAULT_FRAME } from '@/components/TimeRangePicker';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Input from '@/components/Input';
import BottomSheet from '@/components/community/BottomSheet';
import { LoadError } from '@/components/LoadError';
import { SkeletonList } from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { radius, spacing } from '@/lib/theme/tokens';
import { t } from '@/lib/i18n';
import { errorMessage } from '@/lib/useEndpoint';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import CalendarPicker from '@/components/CalendarPicker';

const SLOT_KEYS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
type Slot = (typeof SLOT_KEYS)[number];

interface Entry {
  id: string; recipeId?: string; date: string; slot: string; servings: number;
  startMinute?: number | null; endMinute?: number | null;
  notes?: string | null; title?: string | null; coverUrl?: string | null; inventoryFlags: { kind: string; ingredientName: string }[];
  cooked?: boolean; repeats?: boolean; recipeAvailable?: boolean;
}
interface InventoryCheck { flags: { ingredientName: string; kind: string; have?: { value: number; unit: string }; need: { value: number; unit: string }; expiryDate?: string }[]; shoppingDraftHint: { items: { name: string; quantity: number; unit: string }[] } }
interface Reminders { data: Array<{ id: string; offsetMinutes: number }> }

const slotLabel = (slot: string) => t(`calendar.${slot}` as Parameters<typeof t>[0]);

/** The inventory check's verdict, in the cook's words. */
function flagLabel(kind: string): string {
  if (kind === 'missing') return t('calendar.flagMissing');
  if (kind === 'expired') return t('calendar.flagExpired');
  if (kind === 'insufficient') return t('calendar.flagInsufficient');
  return t('calendar.flagCheck');
}

export default function CalendarEntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [entry, setEntry] = useState<Entry | null>(null);
  const [check, setCheck] = useState<InventoryCheck | null>(null);
  const [reminders, setReminders] = useState<Reminders>({ data: [] });
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [servingsDraft, setServingsDraft] = useState<number | null>(null);
  // FR-5.1 — move (date + slot + series scope), delete, and per-slot notes.
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDate, setMoveDate] = useState('');
  const [moveSlot, setMoveSlot] = useState<Slot>('dinner');
  const [moveScope, setMoveScope] = useState<MoveScope>('this');
  const [moving, setMoving] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  // FR-5.1 — put this same meal on more days without re-picking it: the
  // recipe, slot, servings and time frame come from the entry; only the
  // dates are new.
  const [multiOpen, setMultiOpen] = useState(false);
  const [multiDates, setMultiDates] = useState<string[]>([]);
  const [multiBusy, setMultiBusy] = useState(false);

  // FR-5.5: servings editor — PATCH recomputes inventory flags server-side,
  // then the check reloads so flags/shopping hints reflect the new scale.
  const saveServings = useCallback(async (next: number) => {
    if (!id || !entry) return;
    const v = Math.max(1, Math.min(48, Math.round(next)));
    setServingsDraft(v);
    try {
      await api.patch(`/calendar/entries/${id}`, { servings: v });
      setEntry({ ...entry, servings: v });
      const c = await api.get<InventoryCheck>(`/calendar/entries/${id}/inventory-check`);
      setCheck(c);
    } catch (e) {
      Alert.alert(t('calendar.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
      setServingsDraft(null);
    }
  }, [id, entry]);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [e, c, r] = await Promise.all([
        api.get<Entry>(`/calendar/entries/${id}`),
        api.get<InventoryCheck>(`/calendar/entries/${id}/inventory-check`),
        api.get<Reminders>(`/calendar/entries/${id}/reminders`).catch(() => ({ data: [] })),
      ]);
      setEntry(e);
      setCheck(c);
      setReminders(r);
      setMoveDate(e.date.slice(0, 10));
      setMoveSlot((SLOT_KEYS as readonly string[]).includes(e.slot) ? (e.slot as Slot) : 'dinner');
      setNotesDraft(e.notes ?? '');
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // FR-5.1 — move a planned meal to a new date/slot. For a recurring series the
  // server splits scope 'this' | 'following' | 'all'; a one-off moves outright.
  const doMove = useCallback(async () => {
    if (!id || !entry || !moveDate) return;
    setMoving(true);
    try {
      await moveCalendarEntry(id, { date: moveDate, slot: moveSlot, scope: moveScope });
      setMoveOpen(false);
      setEntry({ ...entry, date: moveDate, slot: moveSlot });
      await load();
    } catch (e) {
      Alert.alert(t('calendar.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
    } finally {
      setMoving(false);
    }
  }, [id, entry, moveDate, moveSlot, moveScope, load]);

  // FR-5.1 — per-slot notes on the planned meal.
  const saveNotes = useCallback(async () => {
    if (!id || !entry) return;
    setSavingNotes(true);
    try {
      await updateCalendarEntryNotes(id, notesDraft.trim());
      setEntry({ ...entry, notes: notesDraft.trim() || null });
    } catch (e) {
      Alert.alert(t('calendar.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
    } finally {
      setSavingNotes(false);
    }
  }, [id, entry, notesDraft]);

  // Put this meal on every chosen date. One request per date, sequenced, and
  // each is reported: a partial success must not read as a full one.
  const addToDates = useCallback(async () => {
    if (!entry?.recipeId || multiDates.length === 0) return;
    setMultiBusy(true);
    let added = 0;
    const failed: string[] = [];
    for (const d of multiDates) {
      try {
        await bookMeal({
          recipeId: entry.recipeId,
          date: d,
          slot: entry.slot as Slot,
          servings: entry.servings,
          ...(entry.startMinute != null && entry.endMinute != null
            ? { startMinute: entry.startMinute, endMinute: entry.endMinute }
            : {}),
        });
        added++;
      } catch {
        failed.push(d);
      }
    }
    setMultiBusy(false);
    setMultiOpen(false);
    setMultiDates([]);
    if (failed.length) {
      Alert.alert(
        t('calendar.couldNotUpdate'),
        `${added} added, could not add ${failed.join(', ')}`,
      );
    }
  }, [entry, multiDates]);

  // FR-5.1 — remove the planned meal from the calendar.
  const doDelete = useCallback(() => {
    if (!id) return;
    Alert.alert(t('calendar.deleteEntryTitle'), t('calendar.deleteEntryBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteCalendarEntry(id);
            router.back();
          } catch (e) {
            Alert.alert(t('calendar.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
          }
        },
      },
    ]);
  }, [id]);

  const addToShopping = useCallback(async () => {
    if (!check?.shoppingDraftHint.items.length) return;
    try {
      const r = await api.post<{ cartId: string }>(`/shopping/cart-drafts`, { items: check.shoppingDraftHint.items, pantryAware: false }, `cal-${Date.now()}`);
      // FR-4.2/5.3 — the delta is a real draft cart now: open it (previously an
      // Alert with a raw, untappable cartId).
      router.push(`/shopping/cart/${r.cartId}`);
    } catch (e) { Alert.alert(t('calendar.couldNotCreateDraft'), e instanceof Error ? e.message : 'Unknown'); }
  }, [check]);

  const markCooked = useCallback(async () => {
    if (!id) return;
    Alert.alert(t('calendar.cookedIt'), t('calendar.cookedItBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('calendar.yesCookedIt'),
        onPress: async () => {
          try {
            const r = await api.post<{ cooked: boolean; decremented: number; runOuts?: Array<{ name: string }> }>(`/calendar/entries/${id}/cooked`, {});
            const ranOut = Boolean(r.runOuts && r.runOuts.length > 0);
            Alert.alert(t('calendar.enjoyed'), r.decremented > 0 ? t('calendar.markedCookedUpdated', { count: r.decremented }) : t('calendar.markedCookedNone'));
            // Not on top of bad news: a cook who ran out gets the restock prompt.
            if (!ranOut) void askForReviewAfterCook();
            // NF9 — the reconciliation reports what it emptied, so the cook
            // can restock instead of discovering it at the stove.
            if (r.runOuts && r.runOuts.length > 0) {
              const names = r.runOuts.map((x) => x.name).join(', ');
              Alert.alert(t('calendar.ranOutTitle'), t('calendar.ranOutBody', { items: names }), [
                { text: t('common.later'), style: 'cancel' },
                { text: t('calendar.openPantry'), onPress: () => router.push('/pantry') },
              ]);
            }
            await load();
          } catch (e) {
            Alert.alert(t('calendar.couldNotUpdate'), e instanceof Error ? e.message : 'Unknown');
          }
        },
      },
    ]);
  }, [id, load]);

  // Reminders are chosen as minutes before the meal starts.
  const startMinute = entry?.startMinute
    ?? SLOT_DEFAULT_FRAME[(SLOT_KEYS as readonly string[]).includes(entry?.slot ?? '') ? (entry!.slot as Slot) : 'dinner'].start;
  const before = entry
    ? sortReminders(reminders.data.map((r) => fromServerOffset(entry.date, startMinute, r.offsetMinutes)).filter((m) => m > 0))
    : [];

  const persistReminders = async (minutes: number[]) => {
    if (!id || !entry || saving) return;
    setSaving(true);
    const previous = reminders;
    const data = minutes.map((m) => ({ id: `local-${m}`, offsetMinutes: toServerOffset(entry.date, startMinute, m) }));
    setReminders({ data });
    try {
      await api.put(`/calendar/entries/${id}/reminders`, { reminders: data.map(({ offsetMinutes }) => ({ offsetMinutes })) }, `rem-${id}-${Date.now()}`);
      // Local device-side alarms (FR-5.2: must fire with app killed).
      await syncMealReminders({
        entryId: id,
        recipeTitle: entry.title ?? slotLabel(entry.slot),
        slotLabel: slotLabel(entry.slot),
        mealDates: [mealStart(entry.date, startMinute)],
        offsetMinutes: minutes,
      });
    } catch (e) {
      setReminders(previous);
      Alert.alert(t('calendar.remindersNotSaved'), e instanceof Error ? e.message : t('common.unknown'));
    } finally {
      setSaving(false);
    }
  };

  if (!entry) {
    return (
      <Screen topInset={false}>
        <UneatsTopBar />
        {loadError ? <LoadError message={loadError} onRetry={() => void load()} /> : <SkeletonList rows={4} />}
      </Screen>
    );
  }

  const title = entry.title ?? t('calendar.recipe');
  const servings = servingsDraft ?? entry.servings;
  const day = new Date(`${entry.date.slice(0, 10)}T00:00:00`);
  const dayLabel = day.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const notesDirty = notesDraft.trim() !== (entry.notes ?? '');
  const flags = check?.flags ?? [];
  const toBuy = check?.shoppingDraftHint.items.length ?? 0;
  const rule = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border };

  return (
    <Screen topInset={false}>
      <UneatsTopBar />

      {/* What is being cooked, and when: the dish leads, the date is a
          sentence under it rather than a code beside it. */}
      <View style={styles.hero}>
        {entry.coverUrl ? (
          <Image source={{ uri: entry.coverUrl }} style={styles.cover} accessibilityIgnoresInvertColors />
        ) : null}
        <AppText variant="display">{title}</AppText>
        <AppText variant="body" tone="secondary">
          {`${slotLabel(entry.slot)}, ${dayLabel}, ${clockLabel(startMinute)}`}
        </AppText>
        {entry.recipeAvailable === false ? (
          <Meta>{t('calendar.recipeUnavailable')}</Meta>
        ) : entry.recipeId ? (
          <Pressable
            onPress={() => router.push(`/recipe/${entry.recipeId}`)}
            accessibilityRole="link"
            accessibilityLabel={t('calendar.viewRecipe')}
            hitSlop={8}
            style={styles.link}
          >
            <AppText variant="captionStrong" style={{ color: theme.primaryText }}>{t('calendar.viewRecipe')}</AppText>
            <Icon name="chevron-right" size={14} color={theme.primaryText} />
          </Pressable>
        ) : null}
      </View>

      {/* The plan itself, as one ruled list. */}
      <Card padded={false}>
        <View style={styles.row}>
          <AppText variant="body" style={styles.rowLabel}>{t('calendar.servingsLabel')}</AppText>
          <Pressable
            onPress={() => void saveServings(servings - 1)}
            disabled={servings <= 1}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.fewerServings')}
            style={[styles.step, { borderColor: theme.border, opacity: servings <= 1 ? 0.4 : 1 }]}
          >
            <Icon name="minus" size={18} color={theme.text} />
          </Pressable>
          <AppText variant="titleMedium" style={styles.count}>{servings}</AppText>
          <Pressable
            onPress={() => void saveServings(servings + 1)}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.moreServings')}
            style={[styles.step, { borderColor: theme.border }]}
          >
            <Icon name="plus" size={18} color={theme.text} />
          </Pressable>
        </View>
        <PlanRow icon="calendar-days" label={t('calendar.changeDate')} onPress={() => setMoveOpen(true)} divider={rule} />
        <PlanRow icon="plus" label={t('calendar.addToMoreDays')} onPress={() => { setMultiDates([]); setMultiOpen(true); }} divider={rule} />
      </Card>

      <View style={styles.section}>
        <AppText variant="titleMedium">{t('calendar.ingredientsTitle')}</AppText>
        <Card padded={false}>
          {flags.length === 0 ? (
            <View style={styles.row}>
              <Icon name="check-circle" size={20} color={theme.success} />
              <AppText variant="body" style={styles.rowLabel}>{t('calendar.allIngredientsFresh')}</AppText>
            </View>
          ) : flags.map((f, i) => {
            // Missing is something to buy (yellow); expired is something wrong (red).
            const missing = f.kind === 'missing';
            const color = missing ? theme.missingText : f.kind === 'expired' ? theme.error : theme.warningText;
            return (
              <View key={f.ingredientName} style={[styles.row, i > 0 && rule]}>
                <Icon name={missing ? 'basket' : f.kind === 'expired' ? 'circle-minus' : 'triangle-alert'} size={20} color={color} />
                <AppText variant="body" style={styles.rowLabel}>{f.ingredientName}</AppText>
                <AppText
                  variant="captionStrong"
                  style={[{ color }, missing && [styles.missingChip, { backgroundColor: theme.missingSoft, borderColor: theme.missing }]]}
                >
                  {flagLabel(f.kind)}
                </AppText>
              </View>
            );
          })}
          {toBuy > 0 ? <PlanRow icon="shopping-bag" label={t('calendar.addMissingToShoppingCount', { count: toBuy })} onPress={() => void addToShopping()} divider={rule} /> : null}
        </Card>
      </View>

      <View style={styles.section}>
        <AppText variant="titleMedium">{t('calendar.remindersLabel')}</AppText>
        <ReminderPicker value={before} onChange={(next) => void persistReminders(next)} />
      </View>

      <View style={styles.section}>
        <AppText variant="titleMedium">{t('calendar.notesLabel')}</AppText>
        <Input
          value={notesDraft}
          onChangeText={setNotesDraft}
          placeholder={t('calendar.notesPlaceholder')}
          accessibilityLabel={t('calendar.notesLabel')}
          multiline
          multilineHeight={88}
        />
        {/* Offered only when there is something to save. */}
        {notesDirty ? (
          <Button label={savingNotes ? t('common.saving') : t('common.save')} variant="outline" small loading={savingNotes} onPress={() => void saveNotes()} style={styles.saveNotes} />
        ) : null}
      </View>

      {/* The screen's one filled plate. */}
      {entry.cooked ? (
        <View style={styles.cooked}>
          <Icon name="check-circle" size={20} color={theme.success} />
          <AppText variant="captionStrong">{t('calendar.cooked')}</AppText>
        </View>
      ) : (
        <Button label={t('calendar.iCookedThisToday')} onPress={() => void markCooked()} />
      )}
      <Pressable onPress={doDelete} accessibilityRole="button" accessibilityLabel={t('calendar.removeFromCalendar')} style={styles.remove}>
        <Icon name="trash" size={18} color={theme.error} />
        <AppText variant="captionStrong" style={{ color: theme.error }}>{t('calendar.removeFromCalendar')}</AppText>
      </Pressable>

      <BottomSheet visible={moveOpen} onClose={() => setMoveOpen(false)} title={t('calendar.changeDate')}>
        <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetBody}>
          <CalendarPicker value={moveDate} initialMonth={entry.date.slice(0, 10)} onChange={setMoveDate} />
          <Meta>{t('calendar.slotLabel')}</Meta>
          <View style={styles.chips}>
            {SLOT_KEYS.map((key) => <Choice key={key} label={slotLabel(key)} on={moveSlot === key} onPress={() => setMoveSlot(key)} />)}
          </View>
          {entry.repeats ? (
            <>
              <Meta>{t('calendar.moveScopeLabel')}</Meta>
              <View style={styles.chips}>
                {(['this', 'following', 'all'] as const).map((key) => (
                  <Choice key={key} label={t(`calendar.scope.${key}` as Parameters<typeof t>[0])} on={moveScope === key} onPress={() => setMoveScope(key)} />
                ))}
              </View>
            </>
          ) : null}
        </ScrollView>
        <Button label={moving ? t('common.saving') : t('calendar.moveConfirm')} loading={moving} disabled={moving || !moveDate} onPress={() => void doMove()} />
      </BottomSheet>

      <BottomSheet visible={multiOpen} onClose={() => setMultiOpen(false)} title={t('calendar.addToMoreDays')}>
        <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetBody}>
          <Meta>{t('calendar.sameTimeOn', { slot: slotLabel(entry.slot), time: clockLabel(startMinute) })}</Meta>
          <CalendarPicker
            value=""
            selected={multiDates}
            initialMonth={entry.date.slice(0, 10)}
            onChange={(iso) => setMultiDates((prev) => (prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso].sort()))}
          />
        </ScrollView>
        <Button
          label={multiDates.length ? t('calendar.addCountDays', { count: multiDates.length }) : t('calendar.tapDaysToAdd')}
          loading={multiBusy}
          disabled={multiBusy || multiDates.length === 0}
          onPress={() => void addToDates()}
        />
      </BottomSheet>
    </Screen>
  );
}

/** One tappable line of a plate: what it does, and a chevron. */
function PlanRow({ icon, label, onPress, divider }: { icon: IconName; label: string; onPress: () => void; divider: object }) {
  const theme = useTheme();
  return (
    <MotionPressable onPress={() => { haptics.selection(); onPress(); }} accessibilityRole="button" accessibilityLabel={label} style={[styles.row, divider]}>
      <Icon name={icon} size={20} color={theme.textSecondary} />
      <AppText variant="body" style={styles.rowLabel}>{label}</AppText>
      <Icon name="chevron-right" size={18} color={theme.textSecondary} />
    </MotionPressable>
  );
}

function Choice({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={[styles.choice, on ? { backgroundColor: theme.ink, borderColor: theme.ink } : { borderColor: theme.border }]}
    >
      <AppText variant="captionStrong" style={{ color: on ? theme.onInverseSurface : theme.text }}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { gap: spacing[1] },
  cover: { width: '100%', height: 176, borderRadius: radius.card, marginBottom: spacing[2] },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', minHeight: 32 },
  section: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 56, paddingHorizontal: spacing[4] },
  missingChip: { paddingHorizontal: spacing[2], paddingVertical: 2, borderRadius: radius.control, borderWidth: 1, overflow: 'hidden' },
  rowLabel: { flex: 1 },
  step: { width: 40, height: 40, borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  count: { minWidth: 28, textAlign: 'center', fontVariant: ['tabular-nums'] },
  saveNotes: { alignSelf: 'flex-end' },
  cooked: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2], minHeight: 48 },
  remove: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2], minHeight: 48 },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetBody: { gap: spacing[3] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  choice: { minHeight: 40, paddingHorizontal: spacing[3], borderRadius: radius.pill, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});

/** The n days after `iso`, inclusive of it (2 → the day itself and the next). */
function nextDays(iso: string, n: number): string[] {
  const out: string[] = [];
  const [y, m, d] = iso.split('-').map(Number);
  for (let i = 0; i < n; i++) {
    const dt = new Date(Date.UTC(y!, (m ?? 1) - 1, d ?? 1));
    dt.setUTCDate(dt.getUTCDate() + i);
    out.push(dt.toISOString().slice(0, 10));
  }
  return out;
}
