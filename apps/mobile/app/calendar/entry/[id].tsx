// Calendar entry detail: servings scale, inventory flags, reminders (FR-5.2/5.3)
// + "Cooked it" post-cook flow (FR-5.4): mark cooked → one-tap pantry decrement.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ActivityIndicator, Alert, ScrollView, TextInput, Modal } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { moveCalendarEntry, deleteCalendarEntry, updateCalendarEntryNotes, type MoveScope } from '@/lib/endpoints';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { syncMealReminders, cancelMealReminders } from '@/lib/notifications';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

const SLOT_KEYS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
type Slot = (typeof SLOT_KEYS)[number];

interface Entry { id: string; date: string; slot: string; servings: number; notes?: string | null; recipeTitle?: string; inventoryFlags: { kind: string; ingredientName: string }[] }
interface InventoryCheck { flags: { ingredientName: string; kind: string; have?: { value: number; unit: string }; need: { value: number; unit: string }; expiryDate?: string }[]; shoppingDraftHint: { items: { name: string; quantity: number; unit: string }[] } }
interface Reminders { data: Array<{ id: string; offsetMinutes: number }> }

const slotLabel = (slot: string) => t(`calendar.${slot}` as Parameters<typeof t>[0]);

export default function CalendarEntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [entry, setEntry] = useState<Entry | null>(null);
  const [check, setCheck] = useState<InventoryCheck | null>(null);
  const [reminders, setReminders] = useState<Reminders>({ data: [] });
  const [newOffset, setNewOffset] = useState('60');
  const [saving, setSaving] = useState(false);
  const [servingsDraft, setServingsDraft] = useState<number | null>(null);
  // FR-5.1 — move (date + slot + series scope), delete, and per-slot notes.
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDate, setMoveDate] = useState('');
  const [moveSlot, setMoveSlot] = useState<Slot>('dinner');
  const [moveScope, setMoveScope] = useState<MoveScope>('this');
  const [moving, setMoving] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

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
    } catch {}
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
            Alert.alert(t('calendar.enjoyed'), r.decremented > 0 ? t('calendar.markedCookedUpdated', { count: r.decremented }) : t('calendar.markedCookedNone'));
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

  const persistReminders = useCallback(async (offsets: number[]) => {
    if (!id || !entry) return;
    setSaving(true);
    try {
      await api.put(`/calendar/entries/${id}/reminders`, { reminders: offsets.map((offsetMinutes) => ({ offsetMinutes })) }, `rem-${id}-${Date.now()}`);
      // Local device-side alarms (FR-5.2: must fire with app killed).
      await syncMealReminders({
        entryId: id,
        recipeTitle: entry.recipeTitle ?? slotLabel(entry.slot),
        slotLabel: slotLabel(entry.slot),
        mealDate: new Date(`${entry.date}T00:00:00`),
        offsetMinutes: offsets,
      });
      setReminders({ data: offsets.map((offsetMinutes, i) => ({ id: `local-${i}`, offsetMinutes })) });
    } catch (e) {
      Alert.alert(t('calendar.remindersNotSaved'), e instanceof Error ? e.message : 'Unknown');
    } finally {
      setSaving(false);
    }
  }, [id, entry]);

  const addReminder = useCallback(() => {
    const offset = Number(newOffset);
    if (!Number.isFinite(offset) || offset <= 0) return;
    if (reminders.data.length >= 3) {
      Alert.alert(t('calendar.freePlanLimit'), t('calendar.freePlanLimitBody'));
      return;
    }
    const next = [...reminders.data.map((r) => r.offsetMinutes), offset].sort((a, b) => b - a);
    void persistReminders(next);
    setNewOffset('60');
  }, [newOffset, reminders.data, persistReminders]);

  const removeReminder = useCallback((offset: number) => {
    const next = reminders.data.filter((r) => r.offsetMinutes !== offset).map((r) => r.offsetMinutes);
    void persistReminders(next);
    void cancelMealReminders(id!);
  }, [id, reminders.data, persistReminders]);

  if (!entry) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={theme.primary} /></View>;

  return (
    <View style={{ flex: 1 }}>
      <ChoplyTopBar />
      <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        <AppText style={{ ...typeScale.title, color: theme.text }}>{entry.recipeTitle ?? slotLabel(entry.slot)} · {entry.date}</AppText>
        <AppText style={{ color: theme.textSecondary }}>{slotLabel(entry.slot)} · {entry.servings} {t('calendar.servings')}</AppText>

        {/* FR-5.5 serving-aware scaling on existing entries */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.servingsLabel')}</AppText>
          <Pressable
            onPress={() => void saveServings((servingsDraft ?? entry.servings) - 1)}
            accessibilityRole="button"
            accessibilityLabel="fewer servings"
            style={{ borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <AppText style={{ fontWeight: '600', color: theme.text }}>−</AppText>
          </Pressable>
          <AppText style={{ fontWeight: '600', minWidth: 24, textAlign: 'center', color: theme.text }}>{servingsDraft ?? entry.servings}</AppText>
          <Pressable
            onPress={() => void saveServings((servingsDraft ?? entry.servings) + 1)}
            accessibilityRole="button"
            accessibilityLabel="more servings"
            style={{ borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg, paddingHorizontal: 12, paddingVertical: 8 }}
          >
            <AppText style={{ fontWeight: '600', color: theme.text }}>+</AppText>
          </Pressable>
        </View>

        <View style={{ gap: 8 }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.inventoryFlags')}</AppText>
          {check?.flags?.length ? (
            <>
              {check.flags.map((f) => (
                <View key={f.ingredientName} style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 10, backgroundColor: f.kind === 'missing' || f.kind === 'expired' ? theme.error + '18' : theme.warning + '22', borderWidth: 1, borderColor: f.kind === 'missing' || f.kind === 'expired' ? theme.error : theme.warning }}>
                  <AppText style={{ fontWeight: '600', color: theme.text }}>{f.ingredientName}</AppText>
                  <AppText style={{ color: f.kind === 'missing' ? theme.error : f.kind === 'expired' ? theme.error : theme.warningText }}>{f.kind}</AppText>
                </View>
              ))}
              <Pressable onPress={addToShopping} style={{ padding: 12, borderRadius: 10, alignItems: 'center', backgroundColor: theme.ai }}>
                <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('calendar.addMissingToShoppingCount', { count: check.shoppingDraftHint.items.length })}</AppText>
              </Pressable>
            </>
          ) : (
            <AppText style={{ color: theme.success }}>{t('calendar.allIngredientsFresh')}</AppText>
          )}
        </View>

        <View style={{ gap: 8 }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.remindersLabel')}</AppText>
          {reminders.data.length === 0 ? (
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('calendar.noRemindersSet')}</AppText>
          ) : (
            reminders.data.map((r) => (
              <View key={r.offsetMinutes} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
                <AppText style={{ color: theme.text }}>{r.offsetMinutes >= 12 * 60 ? t('calendar.dayOf0800') : t('calendar.minBefore', { count: r.offsetMinutes })}</AppText>
                <Pressable onPress={() => removeReminder(r.offsetMinutes)} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                  <AppText style={{ color: theme.error }}>{t('calendar.remove')}</AppText>
                </Pressable>
              </View>
            ))
          )}
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <TextInput
              value={newOffset}
              onChangeText={setNewOffset}
              keyboardType="number-pad"
              placeholder={t('calendar.minutesBeforePlaceholder')}
              placeholderTextColor={theme.textSecondary}
              style={{ flex: 1, borderWidth: 1, borderColor: theme.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, color: theme.text, backgroundColor: theme.surface }}
            />
            <Pressable onPress={addReminder} disabled={saving} style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 10, backgroundColor: theme.primary }}>
              <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{saving ? t('common.saving') : t('calendar.addReminder')}</AppText>
            </Pressable>
          </View>
        </View>

        {/* FR-5.1 — notes per slot. */}
        <View style={{ gap: 8 }}>
          <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.notesLabel')}</AppText>
          <TextInput
            value={notesDraft}
            onChangeText={setNotesDraft}
            placeholder={t('calendar.notesPlaceholder')}
            placeholderTextColor={theme.textSecondary}
            multiline
            accessibilityLabel={t('calendar.notesLabel')}
            style={{ minHeight: 64, textAlignVertical: 'top', borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 12, color: theme.text, backgroundColor: theme.surface }}
          />
          <Pressable onPress={() => void saveNotes()} disabled={savingNotes} style={{ alignSelf: 'flex-start', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: theme.surfaceMuted, borderWidth: 1, borderColor: theme.border }}>
            <AppText style={{ color: theme.text, fontWeight: '600' }}>{savingNotes ? t('common.saving') : t('common.save')}</AppText>
          </Pressable>
        </View>

        <Pressable onPress={markCooked} style={{ padding: 12, borderRadius: 10, alignItems: 'center', backgroundColor: theme.primary }}>
          <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{t('calendar.iCookedThisToday')}</AppText>
        </Pressable>

        {/* FR-5.1 — move to another date/slot, or remove the plan. */}
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable
            onPress={() => setMoveOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.moveEntry')}
            style={{ flex: 1, padding: 12, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}
          >
            <AppText style={{ color: theme.text, fontWeight: '600' }}>{t('calendar.moveEntry')}</AppText>
          </Pressable>
          <Pressable
            onPress={doDelete}
            accessibilityRole="button"
            accessibilityLabel={t('calendar.deleteEntry')}
            style={{ flex: 1, padding: 12, borderRadius: 10, alignItems: 'center', borderWidth: 1, borderColor: theme.error }}
          >
            <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('calendar.deleteEntry')}</AppText>
          </Pressable>
        </View>

        <Pressable onPress={() => router.back()} style={{ padding: 12, alignItems: 'center' }}>
          <AppText style={{ color: theme.textSecondary }}>{t('common.back')}</AppText>
        </Pressable>

        <Modal visible={moveOpen} transparent animationType="slide" onRequestClose={() => setMoveOpen(false)}>
          <Pressable style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000066' }} onPress={() => setMoveOpen(false)}>
            <Pressable
              style={{ backgroundColor: theme.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 12, borderWidth: 1, borderColor: theme.border }}
              onPress={(e) => e.stopPropagation()}
            >
              <AppText style={{ ...typeScale.title, color: theme.text }}>{t('calendar.moveEntry')}</AppText>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('calendar.moveDateLabel')}</AppText>
              <TextInput
                value={moveDate}
                onChangeText={setMoveDate}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={theme.textSecondary}
                accessibilityLabel={t('calendar.moveDateLabel')}
                style={{ borderWidth: 1, borderColor: theme.border, borderRadius: 10, padding: 12, color: theme.text, backgroundColor: theme.bg }}
              />
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('calendar.slotLabel')}</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {SLOT_KEYS.map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => setMoveSlot(s)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: moveSlot === s }}
                    style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: moveSlot === s ? theme.primary : theme.border, backgroundColor: moveSlot === s ? theme.primarySoft : theme.bg }}
                  >
                    <AppText style={{ color: moveSlot === s ? theme.primary : theme.textSecondary, fontWeight: '600' }}>{slotLabel(s)}</AppText>
                  </Pressable>
                ))}
              </View>
              <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('calendar.moveScopeLabel')}</AppText>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {(['this', 'following', 'all'] as const).map((s) => (
                  <Pressable
                    key={s}
                    onPress={() => setMoveScope(s)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: moveScope === s }}
                    style={{ flex: 1, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: moveScope === s ? theme.ai : theme.border, backgroundColor: moveScope === s ? theme.aiSoft : theme.bg, alignItems: 'center' }}
                  >
                    <AppText style={{ color: moveScope === s ? theme.ai : theme.textSecondary, fontWeight: '600' }}>{t(`calendar.scope.${s}` as Parameters<typeof t>[0])}</AppText>
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => void doMove()} disabled={moving || !moveDate} style={{ padding: 14, borderRadius: 10, alignItems: 'center', backgroundColor: moving ? theme.surfaceMuted : theme.primary, opacity: moveDate ? 1 : 0.5 }}>
                <AppText style={{ color: theme.onPrimary, fontWeight: '600' }}>{moving ? t('common.saving') : t('calendar.moveConfirm')}</AppText>
              </Pressable>
            </Pressable>
          </Pressable>
        </Modal>
      </ScrollView>
    </View>
  );
}
