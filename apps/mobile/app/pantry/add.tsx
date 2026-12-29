// Add pantry item (FR-8.3): manual entry + voice mode (STT → structured line
// items → review). Voice rides POST /pantry/from-voice (Sarvam STT + Gemini
// structuring server-side); accepted items are POSTed individually so the plan
// cap meters real additions, not dictation. Receipt-photo mode (ReceiptScanSheet)
// posts /pantry/from-receipt and reuses the same review-and-confirm list.
//
// Presentation — "Paper & Ink". One form, three states of one idea: anything
// that *writes* the pantry is a filled ink plate (save, dictate, add all) and
// anything that merely switches the method is a rule or a quiet chip. Chip
// selection is an ink fill with a tick, the same "selected" grammar as the dock,
// so nothing about a chosen quality has to be read from a colour.
import { useState } from 'react';
import { View, Pressable, Alert, StyleSheet } from 'react-native';
import ChoplyTopBar from '@/components/ChoplyTopBar';
import { typeScale } from '@/lib/theme/type';
import Icon from '@/components/Icon';
import { router, useLocalSearchParams } from 'expo-router';
import { addPantryItem, pantryFromVoice, type PantryInput } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import ReceiptScanSheet from '@/components/ReceiptScanSheet';
import { decideCard, sendReceipt } from '@/lib/automationsApi';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Input from '@/components/Input';
import UnitPicker from '@/components/UnitPicker';
import QuantityField from '@/components/QuantityField';
import DateField from '@/components/DateField';
import { parseDateInput } from '@/lib/dateInput';
import { parseQuantityValue } from '@/lib/recipeDraft';
import AppText from '@/components/AppText';
import { Screen } from '@/components/ui';
import ScanSheet from '@/components/pantry/ScanSheet';
import { haptics } from '@/lib/haptics';

interface DraftItem { name: string; quantity: number | null; unit: string | null }

/** FR-8.1 — quality + location vocabularies (must match the API enum). */
const QUALITY_OPTIONS: { value: NonNullable<PantryInput['quality']>; labelKey: 'pantry.qualityFresh' | 'pantry.qualityGood' | 'pantry.qualityUseSoon' | 'pantry.qualityPoor' }[] = [
  { value: 'fresh', labelKey: 'pantry.qualityFresh' },
  { value: 'good', labelKey: 'pantry.qualityGood' },
  { value: 'use_soon', labelKey: 'pantry.qualityUseSoon' },
  { value: 'poor', labelKey: 'pantry.qualityPoor' },
];
const LOCATION_OPTIONS: { value: NonNullable<PantryInput['location']>; labelKey: 'pantry.locationFridge' | 'pantry.locationPantry' | 'pantry.locationFreezer' }[] = [
  { value: 'fridge', labelKey: 'pantry.locationFridge' },
  { value: 'pantry', labelKey: 'pantry.locationPantry' },
  { value: 'freezer', labelKey: 'pantry.locationFreezer' },
];

export default function PantryAddScreen() {
  const theme = useTheme();
  const [mode, setMode] = useState<'manual' | 'voice'>('manual');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('pcs');
  const [expiry, setExpiry] = useState('');
  const [lowThreshold, setLowThreshold] = useState('');
  // FR-8.1 — the pantry screen previously captured only name/qty/unit/expiry,
  // so quality, manufacturing date, storage location, brand and purchase price
  // (the inputs that drive the Ghee/Chili status colours and the Budget Agent)
  // were unreachable from the app even though the API and schema accept them.
  const [quality, setQuality] = useState<PantryInput['quality']>('fresh');
  const [location, setLocation] = useState<PantryInput['location']>('pantry');
  const [mfgDate, setMfgDate] = useState('');
  const [brand, setBrand] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  // Voice-review state
  const [listening, setListening] = useState(false);
  const [drafts, setDrafts] = useState<DraftItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  // FR-8.3 receipt-photo entry
  const { receipt } = useLocalSearchParams<{ receipt?: string }>();
  const [receiptVisible, setReceiptVisible] = useState(receipt === '1');
  const [scanVisible, setScanVisible] = useState(false);
  // Per-field validation errors (checklist #8) — the field says what to fix.
  const [errors, setErrors] = useState<{ name?: string; quantity?: string; date?: string }>({});

  const save = async () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = t('pantry.nameRequired');
    const amount = quantity.trim() ? parseQuantityValue(quantity) : 1;
    if (amount === undefined || !(amount > 0)) next.quantity = t('pantry.quantityInvalid');
    const expiryIso = expiry.trim() ? parseDateInput(expiry) : undefined;
    const mfgIso = mfgDate.trim() ? parseDateInput(mfgDate) : undefined;
    if (expiryIso === null || mfgIso === null) next.date = t('common.invalidDate');
    setErrors(next);
    if (!name.trim() || Object.keys(next).length > 0) return;
    setBusy(true);
    try {
      await addPantryItem({
        name: name.trim(),
        quantity: amount ?? 1,
        unit: unit.trim() || 'pcs',
        quality,
        location,
        mfgDate: mfgIso ?? undefined,
        brand: brand.trim() || undefined,
        purchasePriceInr: purchasePrice ? Number(purchasePrice) : undefined,
        expiryDate: expiryIso ?? undefined,
        lowThreshold: lowThreshold ? Number(lowThreshold) : undefined,
      });
      track(ANALYTICS_EVENTS.inventoryAdded, { mode: 'manual' });
      router.back();
    } catch (e) {
      Alert.alert(t('pantry.couldNotConsume'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setBusy(false);
    }
  };

  /** expo-audio records a clip; the API does STT + structuring. */
  const startVoice = async () => {
    setListening(true);
    try {
      const Audio = (await import('expo-audio' as string).catch(() => null)) as null | {
        requestRecordingPermissionsAsync?: () => Promise<{ granted: boolean }>;
        createRecorder?: () => unknown;
        AudioModule?: { createRecordingAdapter?: () => unknown };
        RecordingAdapter?: { prepare: (opts: unknown) => Promise<void>; start: () => Promise<void>; stop: () => Promise<{ uri?: string; durationMs?: number }> };
      };
      if (!Audio) throw new Error('Voice capture requires expo-audio in this build.');

      const perm = await Audio.requestRecordingPermissionsAsync?.();
      if (perm && !perm.granted) throw new Error('Microphone permission denied — enable it in Settings.');

      const adapterCtor = (Audio.AudioModule && typeof Audio.AudioModule.createRecordingAdapter === 'function')
        ? Audio.AudioModule.createRecordingAdapter()
        : (typeof Audio.createRecorder === 'function' ? Audio.createRecorder() : null);
      const adapter = (adapterCtor as undefined | { prepare: (opts: unknown) => Promise<void>; start: () => Promise<void>; stop: () => Promise<{ uri?: string; durationMs?: number }> });
      if (!adapter) throw new Error('No expo-audio recorder API available in this build.');

      await adapter.prepare({ extension: '.m4a', sampleRate: 16000, numberOfChannels: 1 } as never);
      await adapter.start();
      // Capture a 6-second voice note (long enough for ~10 line items).
      await new Promise((r) => setTimeout(r, 6000));
      const rec = await adapter.stop();
      const uri = rec && typeof rec.uri === 'string' ? rec.uri : null;
      if (!uri) throw new Error('Recorder produced no audio file.');

      const drafts = await pantryFromVoice(uri);
      const list = Array.isArray(drafts?.items) ? drafts.items : [];
      setDrafts(
        list.length > 0
          ? list.map((i) => ({ name: String(i.name), quantity: i.quantity ?? null, unit: i.unit ?? null }))
          : null,
      );
    } catch (e) {
      Alert.alert(t('pantry.voiceUnavailable'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setListening(false);
    }
  };

  /** Review-and-confirm for structured drafts (deferred resolution doctrine:
   *  the AI never silently writes pantry rows). */
  const confirmDrafts = async () => {
    if (!drafts?.length) return;
    setBusy(true);
    let added = 0;
    try {
      for (const d of drafts) {
        if (!d.name.trim()) continue;
        await addPantryItem({
          name: d.name.trim(),
          quantity: d.quantity ?? 1,
          unit: d.unit ?? 'pcs',
        });
        added++;
      }
      track(ANALYTICS_EVENTS.inventoryAdded, { mode: 'voice' });
      Alert.alert(
        t('pantry.addedTitle'),
        added === 1 ? t('pantry.itemsFiled', { count: added }) : t('pantry.itemsFiledPlural', { count: added }),
      );
      router.back();
    } catch (e) {
      Alert.alert(t('pantry.partialSave'), t('pantry.partialSaveBody', { count: added, error: e instanceof Error ? e.message : t('library.unknownError') }));
    } finally {
      setBusy(false);
    }
  };

  /** Accepted receipt line items go through the same per-item POST path. */
  const acceptReceiptItems = async (items: DraftItem[]) => {
    setReceiptVisible(false);
    setBusy(true);
    try {
      // The receipt agent adds estimated expiry dates and records the spend;
      // the list was confirmed in the sheet, so it is applied at once.
      const { card } = await sendReceipt(items);
      if (!card) return;
      if (card.status === 'pending') await decideCard(card.id, 'approve');
      track(ANALYTICS_EVENTS.inventoryAdded, { mode: 'receipt' });
      Alert.alert(t('pantry.addedTitle'), `${card.summary} You can undo this on the Agents screen.`);
      router.back();
    } catch (e) {
      Alert.alert(t('pantry.partialSave'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen topInset={false}>
      <ChoplyTopBar />
      <View style={styles.heading}>
        <AppText variant="display">{t('pantry.addItemsTitle')}</AppText>
      </View>

      {/* Method switch. Kept as two pressables (not a SegmentedControl) so the
          roles and labels the screen already announced stay identical. */}
      <View style={[styles.switchTrack, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}>
        {(['manual', 'voice'] as const).map((k) => {
          const on = mode === k;
          return (
            <Pressable
              key={k}
              onPress={() => { haptics.selection(); setMode(k); }}
              accessibilityRole="button"
              accessibilityLabel={t(`pantry.${k}` as const)}
              accessibilityState={{ selected: on }}
              style={[styles.switchItem, on && { backgroundColor: theme.ink }]}
            >
              <AppText
                style={[
                  typeScale.captionStrong,
                  styles.capitalize,
                  { color: on ? theme.onInverseSurface : theme.textSecondary },
                ]}
              >
                {t(`pantry.${k}` as const)}
              </AppText>
            </Pressable>
          );
        })}
      </View>

      <Button
        label={t('pantry.scanEntry')}
        variant="outline"
        icon={<Icon name="camera" size={20} color={theme.text} />}
        onPress={() => setScanVisible(true)}
      />
      <ScanSheet visible={scanVisible} onClose={() => setScanVisible(false)} />

      {/* FR-8.3 receipt-photo entry — sits beside the manual/voice switch */}
      <Pressable
        onPress={() => { haptics.selection(); setReceiptVisible(true); }}
        accessibilityRole="button"
        accessibilityLabel={t('pantry.scanReceipt')}
        style={[styles.receiptPlate, { backgroundColor: theme.surface, borderColor: theme.border }, elevation(1, theme, theme.mode)]}
      >
        <Icon name="receipt-text" size={20} color={theme.ink} />
        <AppText style={[typeScale.body, { color: theme.text }]}>{t('pantry.scanReceipt')}</AppText>
        <Icon name="chevron-right" size={18} color={theme.textSecondary} />
      </Pressable>

      {mode === 'manual' ? (
        <View style={styles.form}>
          <Input
            label={t('pantry.itemNameLabel')}
            value={name}
            onChangeText={(v) => {
              setName(v);
              if (errors.name) setErrors((e) => ({ ...e, name: undefined }));
            }}
            placeholder={t('pantry.itemNamePlaceholder')}
            error={errors.name}
          />
          <View style={styles.pair}>
            <View style={styles.flex}>
              <QuantityField
                label={t('pantry.qtyLabel')}
                accessibilityLabel={t('pantry.qtyLabel')}
                value={quantity}
                onChange={(v) => {
                  setQuantity(v);
                  if (errors.quantity) setErrors((e) => ({ ...e, quantity: undefined }));
                }}
                error={errors.quantity}
              />
            </View>
            <View style={styles.flex}>
              <UnitPicker
                label={t('pantry.unitLabel')}
                value={unit}
                onChange={setUnit}
                placeholder={t('pantry.unitPlaceholder')}
                accessibilityLabel={t('pantry.unitLabel')}
              />
            </View>
          </View>
          <DateField label={t('pantry.expiryLabel')} value={expiry} onChange={setExpiry} />

          {/* FR-8.1 quality — the selected chip is a filled ink plate with a tick. */}
          <View style={styles.group}>
            <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{t('pantry.quality')}</AppText>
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

          {/* FR-8.1 storage location. */}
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
          <Input value={brand} onChangeText={setBrand} placeholder={t('pantry.brandPlaceholder')} accessibilityLabel={t('pantry.brandPlaceholder')} />
          <Input value={purchasePrice} onChangeText={setPurchasePrice} placeholder={t('pantry.purchasePricePlaceholder')} keyboardType="decimal-pad" accessibilityLabel={t('pantry.purchasePricePlaceholder')} />
          <Input value={lowThreshold} onChangeText={setLowThreshold} placeholder={t('pantry.lowThresholdPlaceholder')} keyboardType="numeric" accessibilityLabel={t('pantry.lowThresholdPlaceholder')} />

          {errors.date ? <AppText style={[typeScale.caption, { color: theme.error }]}>{errors.date}</AppText> : null}
          <Button
            label={t('pantry.addToPantryAction')}
            variant="action"
            loading={busy}
            disabled={busy}
            onPress={() => void save()}
            style={styles.stretch}
          />
        </View>
      ) : (
        <View style={styles.form}>
          <AppText variant="body" tone="secondary">
            {t('pantry.voiceHintLong')}
          </AppText>
          <Button
            label={t('pantry.startDictating')}
            variant="action"
            loading={listening}
            disabled={listening}
            icon={<Icon name="mic" size={18} color={theme.onPrimary} />}
            onPress={() => void startVoice()}
            style={styles.stretch}
          />
          {drafts ? (
            <View style={styles.group}>
              <AppText variant="titleMedium">{t('pantry.reviewCount', { count: drafts.length })}</AppText>
              {drafts.map((d, i) => (
                <Card key={`${d.name}-${i}`} level={1} style={styles.draft}>
                  <AppText style={[styles.flex, { color: theme.text }]} numberOfLines={2}>
                    {[d.quantity, d.unit].filter(Boolean).join(' ')} {d.name}
                  </AppText>
                  <Pressable
                    onPress={() => setDrafts((prev) => prev!.filter((_, j) => j !== i))}
                    accessibilityRole="button"
                    accessibilityLabel={t('pantry.remove')}
                    style={styles.draftRemove}
                    hitSlop={8}
                  >
                    <Icon name="x" size={14} color={theme.error} />
                    <AppText style={[typeScale.captionStrong, { color: theme.error }]}>{t('pantry.remove')}</AppText>
                  </Pressable>
                </Card>
              ))}
              <Button
                label={t('pantry.addAll')}
                variant="support"
                loading={busy}
                disabled={busy}
                onPress={() => void confirmDrafts()}
                style={styles.stretch}
              />
            </View>
          ) : null}
        </View>
      )}

      <ReceiptScanSheet visible={receiptVisible} onClose={() => setReceiptVisible(false)} onAccept={(items) => void acceptReceiptItems(items)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: spacing[1] },
  switchTrack: {
    flexDirection: 'row', padding: 4,
    borderRadius: radius.control, borderWidth: 1,
  },
  switchItem: {
    flex: 1, minHeight: 44, borderRadius: radius.control,
    alignItems: 'center', justifyContent: 'center',
  },
  capitalize: { textTransform: 'capitalize' },
  receiptPlate: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], minHeight: 52,
    borderRadius: radius.card, borderWidth: 1,
  },
  pair: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  group: { gap: spacing[2] },
  form: { gap: spacing[3] },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[3], height: 38,
    borderRadius: radius.control, borderWidth: 1,
  },
  draft: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  draftRemove: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], minHeight: 44 },
  stretch: { alignSelf: 'stretch' },
});
