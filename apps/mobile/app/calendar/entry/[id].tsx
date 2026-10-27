// Calendar entry detail: servings scale, inventory flags, reminders (FR-5.2/5.3)
// + "Cooked it" post-cook flow (FR-5.4): mark cooked → one-tap pantry decrement.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, ActivityIndicator, Alert, ScrollView, TextInput } from 'react-native';
import { typeScale } from '@choply/config';
import { useLocalSearchParams, router } from 'expo-router';
import { api } from '@/lib/client';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { syncMealReminders, cancelMealReminders } from '@/lib/notifications';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

interface Entry { id: string; date: string; slot: string; servings: number; recipeTitle?: string; inventoryFlags: { kind: string; ingredientName: string }[] }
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
    } catch {}
  }, [id]);
  useEffect(() => { void load(); }, [load]);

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
            const r = await api.post<{ cooked: boolean; decremented: number }>(`/calendar/entries/${id}/cooked`, {});
            Alert.alert(t('calendar.enjoyed'), r.decremented > 0 ? t('calendar.markedCookedUpdated', { count: r.decremented }) : t('calendar.markedCookedNone'));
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
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <AppText style={{ ...typeScale.titleL, color: theme.text }}>{entry.recipeTitle ?? slotLabel(entry.slot)} · {entry.date}</AppText>
      <AppText style={{ color: theme.textSecondary }}>{slotLabel(entry.slot)} · {entry.servings} {t('calendar.servings')}</AppText>

      {/* FR-5.5 serving-aware scaling on existing entries */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
        <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.servingsLabel')}</AppText>
        <Pressable
          onPress={() => void saveServings((servingsDraft ?? entry.servings) - 1)}
          accessibilityRole="button"
          accessibilityLabel="fewer servings"
          style={{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg, paddingHorizontal: 12, paddingVertical: 8 }}
        >
          <AppText style={{ fontWeight: '700', color: theme.text }}>−</AppText>
        </Pressable>
        <AppText style={{ fontWeight: '700', minWidth: 24, textAlign: 'center', color: theme.text }}>{servingsDraft ?? entry.servings}</AppText>
        <Pressable
          onPress={() => void saveServings((servingsDraft ?? entry.servings) + 1)}
          accessibilityRole="button"
          accessibilityLabel="more servings"
          style={{ borderRadius: 999, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.bg, paddingHorizontal: 12, paddingVertical: 8 }}
        >
          <AppText style={{ fontWeight: '700', color: theme.text }}>+</AppText>
        </Pressable>
      </View>

      <View style={{ gap: 8 }}>
        <AppText style={{ fontWeight: '600', color: theme.text }}>{t('calendar.inventoryFlags')}</AppText>
        {check?.flags?.length ? (
          <>
            {check.flags.map((f) => (
              <View key={f.ingredientName} style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 12, backgroundColor: f.kind === 'missing' || f.kind === 'expired' ? theme.error + '18' : theme.warning + '22', borderWidth: 1, borderColor: f.kind === 'missing' || f.kind === 'expired' ? theme.error : theme.warning }}>
                <AppText style={{ fontWeight: '600', color: theme.text }}>{f.ingredientName}</AppText>
                <AppText style={{ color: f.kind === 'missing' ? theme.error : f.kind === 'expired' ? theme.error : theme.warningText }}>{f.kind}</AppText>
              </View>
            ))}
            <Pressable onPress={addToShopping} style={{ padding: 12, borderRadius: 999, alignItems: 'center', backgroundColor: theme.ai }}>
              <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('calendar.addMissingToShoppingCount', { count: check.shoppingDraftHint.items.length })}</AppText>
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
            <View key={r.offsetMinutes} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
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
            <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{saving ? t('common.saving') : t('calendar.addReminder')}</AppText>
          </Pressable>
        </View>
      </View>

      <Pressable onPress={markCooked} style={{ padding: 12, borderRadius: 999, alignItems: 'center', backgroundColor: theme.primary }}>
        <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('calendar.iCookedThisToday')}</AppText>
      </Pressable>
      <Pressable onPress={() => router.back()} style={{ padding: 12, alignItems: 'center' }}>
        <AppText style={{ color: theme.textSecondary }}>{t('common.back')}</AppText>
      </Pressable>
    </ScrollView>
  );
}
