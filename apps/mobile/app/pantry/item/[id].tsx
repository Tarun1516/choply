// Pantry item edit: quantity, unit, quality, mfg/expiry, location, brand,
// price, thresholds (FR-8.1). This screen previously exposed only
// quantity / expiry / lowThreshold — the quality, manufacturing-date, storage
// location, brand and purchase-price fields the PRD names were readable on the
// API but not editable anywhere in the app.
import { useCallback, useEffect, useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator, ScrollView } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
import { listPantry, updatePantryItem, consumePantry, deletePantryItem, type PantryInput } from '@/lib/endpoints';
import { enqueueLwwWrite, isOfflineError } from '@/lib/offline';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

const QUALITY_OPTIONS: {
  value: NonNullable<PantryInput['quality']>;
  labelKey: 'pantry.qualityFresh' | 'pantry.qualityGood' | 'pantry.qualityUseSoon' | 'pantry.qualityPoor';
}[] = [
  { value: 'fresh', labelKey: 'pantry.qualityFresh' },
  { value: 'good', labelKey: 'pantry.qualityGood' },
  { value: 'use_soon', labelKey: 'pantry.qualityUseSoon' },
  { value: 'poor', labelKey: 'pantry.qualityPoor' },
];

const LOCATION_OPTIONS: {
  value: NonNullable<PantryInput['location']>;
  labelKey: 'pantry.locationFridge' | 'pantry.locationPantry' | 'pantry.locationFreezer';
}[] = [
  { value: 'fridge', labelKey: 'pantry.locationFridge' },
  { value: 'pantry', labelKey: 'pantry.locationPantry' },
  { value: 'freezer', labelKey: 'pantry.locationFreezer' },
];

export default function PantryItemScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('g');
  const [quality, setQuality] = useState<NonNullable<PantryInput['quality']>>('fresh');
  const [location, setLocation] = useState<NonNullable<PantryInput['location']>>('pantry');
  const [mfgDate, setMfgDate] = useState('');
  const [expiry, setExpiry] = useState('');
  const [brand, setBrand] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [lowThreshold, setLowThreshold] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  // FR-8.4 — consume an arbitrary quantity, and FR-8.1 remove-from-stock.
  const [consumeAmount, setConsumeAmount] = useState('1');

  useEffect(() => {
    void (async () => {
      try {
        const res = await listPantry('all');
        const item = res.data.find((i) => i.id === id);
        if (item) {
          setQuantity(String(item.quantity));
          setUnit(item.unit ?? 'g');
          if (item.quality) setQuality(item.quality as NonNullable<PantryInput['quality']>);
          if (item.location) setLocation(item.location as NonNullable<PantryInput['location']>);
          setMfgDate(item.mfgDate ?? '');
          setExpiry(item.expiryDate ?? '');
          setBrand(item.brand ?? '');
          setPurchasePrice(item.purchasePriceInr != null ? String(item.purchasePriceInr) : '');
          setLowThreshold(item.lowThreshold ? String(item.lowThreshold) : '');
        }
      } finally {
        setLoaded(true);
      }
    })();
  }, [id]);

  const save = useCallback(async () => {
    if (!id) return;
    const patch: Record<string, unknown> = {
      quantity: { value: Number(quantity) || 1, unit: unit.trim() || 'g' },
      quality,
      location,
      mfgDate: mfgDate.trim() || null,
      brand: brand.trim() || null,
      purchasePriceInr: purchasePrice ? Number(purchasePrice) : null,
      expiryDate: expiry.trim() || null,
      lowStockThreshold: lowThreshold ? Number(lowThreshold) : null,
    };
    setBusy(true);
    try {
      await updatePantryItem(id, {
        quantity: Number(quantity) || 1,
        currentUnit: unit.trim() || 'g',
        quality,
        location,
        mfgDate: mfgDate.trim() || null,
        brand: brand.trim() || null,
        purchasePriceInr: purchasePrice ? Number(purchasePrice) : null,
        expiryDate: expiry.trim() || null,
        lowThreshold: lowThreshold ? Number(lowThreshold) : null,
      });
      router.back();
    } catch (e) {
      // FR-1.8: queue the field-level edit and leave cheerfully; it replays on
      // reconnect. Only genuine offline failures queue — a 400/403 surfaces.
      if (isOfflineError(e)) {
        await enqueueLwwWrite({
          entity: `pantry_items:${id}`,
          fields: patch,
          updatedAt: Date.now(),
          path: `/pantry/items/${id}`,
        });
        Alert.alert(t('pantry.savedOfflineTitle'), t('pantry.savedOfflineBody'));
        router.back();
      } else {
        Alert.alert(t('pantry.couldNotSave'), e instanceof Error ? e.message : 'Unknown error');
      }
    } finally {
      setBusy(false);
    }
  }, [id, quantity, unit, quality, location, mfgDate, brand, purchasePrice, expiry, lowThreshold]);

  // FR-8.4: decrement by the amount actually used, then reload the row.
  const consume = useCallback(async () => {
    const amount = Number(consumeAmount);
    if (!id || !Number.isFinite(amount) || amount <= 0) return;
    setBusy(true);
    try {
      await consumePantry(id, amount, unit.trim() || 'g');
      const res = await listPantry('all');
      const item = res.data.find((i) => i.id === id);
      if (item) setQuantity(String(item.quantity));
      Alert.alert(t('pantry.consumedTitle'), t('pantry.consumedBody', { amount, unit: unit.trim() || 'g' }));
    } catch (e) {
      Alert.alert(t('pantry.couldNotSave'), e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }, [id, consumeAmount, unit]);

  // FR-8.1: remove the item from stock entirely (soft delete server-side).
  const remove = useCallback(() => {
    if (!id) return;
    Alert.alert(t('pantry.removeFromStock'), t('pantry.removeFromStockBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await deletePantryItem(id);
            router.back();
          } catch (e) {
            Alert.alert(t('pantry.couldNotSave'), e instanceof Error ? e.message : 'Unknown error');
            setBusy(false);
          }
        },
      },
    ]);
  }, [id]);

  if (!loaded) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={theme.primary} />
      </View>
    );
  }

  const chipBase = { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1 } as const;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <AppText style={{ ...typeScale.title, color: theme.text }}>{t('pantry.editItem')}</AppText>

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={quantity}
          onChangeText={setQuantity}
          placeholder={t('pantry.quantity')}
          keyboardType="numeric"
          style={[input, { flex: 1, backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
        />
        <TextInput
          value={unit}
          onChangeText={setUnit}
          placeholder={t('pantry.unitPlaceholder')}
          style={[input, { flex: 1, backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
        />
      </View>

      <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong,}}>{t('pantry.qualityFresh')}</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {QUALITY_OPTIONS.map((opt) => {
          const selected = quality === opt.value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => setQuality(opt.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={t(opt.labelKey)}
              style={[chipBase, { borderColor: selected ? theme.warning : theme.border, backgroundColor: selected ? theme.surfaceMuted : theme.surface }]}
            >
              <AppText style={{ color: selected ? theme.warningText : theme.text, ...typeScale.body }}>{t(opt.labelKey)}</AppText>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {LOCATION_OPTIONS.map((opt) => {
          const selected = location === opt.value;
          return (
            <Pressable
              key={opt.value}
              onPress={() => setLocation(opt.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={t(opt.labelKey)}
              style={[chipBase, { borderColor: selected ? theme.ai : theme.border, backgroundColor: selected ? theme.aiSoft : theme.surface }]}
            >
              <AppText style={{ color: selected ? theme.ai : theme.text, ...typeScale.body }}>{t(opt.labelKey)}</AppText>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        value={mfgDate}
        onChangeText={setMfgDate}
        placeholder={t('pantry.mfgDatePlaceholder')}
        style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
      />
      <TextInput
        value={expiry}
        onChangeText={setExpiry}
        placeholder={t('pantry.expiryDatePlaceholder')}
        style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
      />
      <TextInput
        value={brand}
        onChangeText={setBrand}
        placeholder={t('pantry.brandPlaceholder')}
        style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
      />
      <TextInput
        value={purchasePrice}
        onChangeText={setPurchasePrice}
        placeholder={t('pantry.purchasePricePlaceholder')}
        keyboardType="decimal-pad"
        style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
      />
      <TextInput
        value={lowThreshold}
        onChangeText={setLowThreshold}
        placeholder={t('pantry.lowStockThreshold')}
        keyboardType="numeric"
        style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
      />

      {/* FR-8.4 — consume any quantity (cooking use), not just one unit. */}
      <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong }}>{t('pantry.useSome')}</AppText>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          value={consumeAmount}
          onChangeText={setConsumeAmount}
          placeholder={t('pantry.quantity')}
          keyboardType="decimal-pad"
          accessibilityLabel={t('pantry.consumeAmount')}
          style={[input, { flex: 1, backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]}
        />
        <Pressable
          onPress={() => void consume()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t('pantry.consume')}
          style={{ paddingHorizontal: 20, paddingVertical: 12, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.ai }}
        >
          <AppText style={{ color: theme.onAi, fontWeight: '700' }}>{t('pantry.consume')}</AppText>
        </Pressable>
      </View>

      <Pressable
        onPress={() => void save()}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={t('pantry.saveChanges')}
        style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
      >
        {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('pantry.saveChanges')}</AppText>}
      </Pressable>

      {/* FR-8.1 — remove from stock entirely (soft delete). */}
      <Pressable
        onPress={remove}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={t('pantry.removeFromStock')}
        style={{ padding: 14, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.error }}
      >
        <AppText style={{ color: theme.error, fontWeight: '700' }}>{t('pantry.removeFromStock')}</AppText>
      </Pressable>
    </ScrollView>
  );
}

const input = { borderWidth: 1, borderRadius: 12, padding: 12 } as const;