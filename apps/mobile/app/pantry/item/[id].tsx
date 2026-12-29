// Pantry item edit: quantity, unit, quality, mfg/expiry, location, brand,
// price, thresholds (FR-8.1). This screen previously exposed only
// quantity / expiry / lowThreshold — the quality, manufacturing-date, storage
// location, brand and purchase-price fields the PRD names were readable on the
// API but not editable anywhere in the app.
//
// Presentation — "Paper & Ink". A ledger entry being corrected: display heading,
// labelled fields on paper, chips that fill with ink when chosen, then three
// ranks of action — save (filled), use some (ink rule), remove (max-contrast
// rule on the word alone). Destructive intent rides on the label, not on a hue.
import { useCallback, useEffect, useState } from 'react';
import { View, Pressable, Alert, StyleSheet } from 'react-native';
import UneatsTopBar from '@/components/UneatsTopBar';
import { typeScale } from '@/lib/theme/type';
import { router, useLocalSearchParams } from 'expo-router';
import { listPantry, updatePantryItem, consumePantry, deletePantryItem, type PantryInput } from '@/lib/endpoints';
import { enqueueLwwWrite, isOfflineError } from '@/lib/offline';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import Button from '@/components/Button';
import Input from '@/components/Input';
import UnitPicker from '@/components/UnitPicker';
import QuantityField from '@/components/QuantityField';
import DateField from '@/components/DateField';
import { parseDateInput } from '@/lib/dateInput';
import { parseQuantityValue } from '@/lib/recipeDraft';
import Skeleton from '@/components/Skeleton';
import { Meta, Screen } from '@/components/ui';
import { haptics } from '@/lib/haptics';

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
  const [dateError, setDateError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // FR-8.4 — consume an arbitrary quantity, and FR-8.1 remove-from-stock.
  const [consumeAmount, setConsumeAmount] = useState('1');

  useEffect(() => {
    void (async () => {
      try {
        const res = await listPantry('all');
        const item = res.data.find((i) => i.id === id);
        if (item) {
          setQuantity(String(item.quantity.value));
          setUnit(item.quantity.unit ?? 'g');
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
    const expiryIso = expiry.trim() ? parseDateInput(expiry) : null;
    const mfgIso = mfgDate.trim() ? parseDateInput(mfgDate) : null;
    if ((expiry.trim() && !expiryIso) || (mfgDate.trim() && !mfgIso)) {
      setDateError(t('common.invalidDate'));
      return;
    }
    setDateError(null);
    const amount = parseQuantityValue(quantity) ?? 1;
    const patch: Record<string, unknown> = {
      quantity: { value: amount, unit: unit.trim() || 'g' },
      quality,
      location,
      mfgDate: mfgIso,
      brand: brand.trim() || null,
      purchasePriceInr: purchasePrice ? Number(purchasePrice) : null,
      expiryDate: expiryIso,
      lowStockThreshold: lowThreshold ? Number(lowThreshold) : null,
    };
    setBusy(true);
    try {
      await updatePantryItem(id, {
        quantity: amount,
        currentUnit: unit.trim() || 'g',
        quality,
        location,
        mfgDate: mfgIso,
        brand: brand.trim() || null,
        purchasePriceInr: purchasePrice ? Number(purchasePrice) : null,
        expiryDate: expiryIso,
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
      if (item) setQuantity(String(item.quantity.value));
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
      <Screen topInset={false}>
      <UneatsTopBar />
        <Skeleton width="45%" height={30} radius={radius.control} />
        <View style={styles.loadingRow}>
          <Skeleton height={48} radius={radius.control} style={styles.flex} />
          <Skeleton height={48} radius={radius.control} style={styles.flex} />
        </View>
        <Skeleton height={48} radius={radius.control} />
        <Skeleton height={48} radius={radius.control} />
        <Skeleton height={48} radius={radius.control} />
      </Screen>
    );
  }

  return (
    <Screen topInset={false}>
      <UneatsTopBar />
      <View style={styles.heading}>
        <AppText variant="display">{t('pantry.editItem')}</AppText>
        <Meta>{`${quantity} ${unit}${expiry ? `, ${t('pantry.expiryShort', { date: expiry })}` : ''}`}</Meta>
      </View>

      <View style={styles.form}>
        <View style={styles.pair}>
          <View style={styles.flex}>
            <QuantityField
              value={quantity}
              onChange={setQuantity}
              accessibilityLabel={t('pantry.quantity')}
            />
          </View>
          <View style={styles.flex}>
            <UnitPicker
              value={unit}
              onChange={setUnit}
              placeholder={t('pantry.unitPlaceholder')}
              accessibilityLabel={t('pantry.unitPlaceholder')}
            />
          </View>
        </View>

        <View style={styles.group}>
          <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('pantry.qualityFresh')}</AppText>
          <View style={styles.chipRow}>
            {QUALITY_OPTIONS.map((opt) => {
              const selected = quality === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => { haptics.selection(); setQuality(opt.value); }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(opt.labelKey)}
                  style={[
                    styles.chip,
                    selected
                      ? { backgroundColor: theme.ink, borderColor: theme.ink }
                      : { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  {selected ? <Icon name="check" size={14} color={theme.onInverseSurface} /> : null}
                  <AppText style={[typeScale.captionStrong, { color: selected ? theme.onInverseSurface : theme.text }]}>
                    {t(opt.labelKey)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.group}>
          <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('pantry.location')}</AppText>
          <View style={styles.chipRow}>
            {LOCATION_OPTIONS.map((opt) => {
              const selected = location === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => { haptics.selection(); setLocation(opt.value); }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t(opt.labelKey)}
                  style={[
                    styles.chip,
                    selected
                      ? { backgroundColor: theme.ink, borderColor: theme.ink }
                      : { backgroundColor: theme.surface, borderColor: theme.border },
                  ]}
                >
                  {selected ? <Icon name="check" size={14} color={theme.onInverseSurface} /> : null}
                  <AppText style={[typeScale.captionStrong, { color: selected ? theme.onInverseSurface : theme.text }]}>
                    {t(opt.labelKey)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        <DateField label={t('pantry.mfgDate')} value={mfgDate} onChange={setMfgDate} />
        <DateField label={t('pantry.expiryDate')} value={expiry} onChange={setExpiry} />
        {dateError ? <AppText style={[typeScale.caption, { color: theme.error }]}>{dateError}</AppText> : null}
        <Input value={brand} onChangeText={setBrand} placeholder={t('pantry.brandPlaceholder')} accessibilityLabel={t('pantry.brandPlaceholder')} />
        <Input value={purchasePrice} onChangeText={setPurchasePrice} placeholder={t('pantry.purchasePricePlaceholder')} keyboardType="decimal-pad" accessibilityLabel={t('pantry.purchasePricePlaceholder')} />
        <Input value={lowThreshold} onChangeText={setLowThreshold} placeholder={t('pantry.lowStockThreshold')} keyboardType="numeric" accessibilityLabel={t('pantry.lowStockThreshold')} />

        {/* FR-8.4 — consume any quantity (cooking use), not just one unit. */}
        <View style={styles.group}>
          <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('pantry.useSome')}</AppText>
          <View style={styles.pair}>
            <View style={styles.flex}>
              <Input
                value={consumeAmount}
                onChangeText={setConsumeAmount}
                placeholder={t('pantry.quantity')}
                keyboardType="decimal-pad"
                accessibilityLabel={t('pantry.consumeAmount')}
              />
            </View>
            <Button
              label={t('pantry.consume')}
              variant="support"
              small
              disabled={busy}
              onPress={() => void consume()}
            />
          </View>
        </View>
      </View>

      <View style={styles.actions}>
        <Button
          label={t('pantry.saveChanges')}
          variant="action"
          loading={busy}
          disabled={busy}
          onPress={() => void save()}
          style={styles.stretch}
        />

        {/* FR-8.1 — remove from stock entirely (soft delete). */}
        <Button
          label={t('pantry.removeFromStock')}
          variant="danger"
          disabled={busy}
          onPress={remove}
          style={styles.stretch}
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  pair: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  flex: { flex: 1 },
  group: { gap: spacing[2] },
  form: { gap: spacing[3] },
  actions: { gap: spacing[3] },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], height: 38,
    borderRadius: radius.control, borderWidth: 1,
  },
  loadingRow: { flexDirection: 'row', gap: spacing[2] },
  stretch: { alignSelf: 'stretch' },
});
