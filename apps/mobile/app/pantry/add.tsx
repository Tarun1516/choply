// Add pantry item (FR-8.3): manual entry + voice mode (STT → structured line
// items → review). Voice rides POST /pantry/from-voice (Sarvam STT + Gemini
// structuring server-side); accepted items are POSTed individually so the plan
// cap meters real additions, not dictation. Receipt-photo mode (ReceiptScanSheet)
// posts /pantry/from-receipt and reuses the same review-and-confirm list.
import { useState } from 'react';
import { View, TextInput, Pressable, Alert, ActivityIndicator, ScrollView } from 'react-native';
import { typeScale } from '@choply/config';
import Icon from '@/components/Icon';
import { router } from 'expo-router';
import { addPantryItem, pantryFromVoice, type PantryInput } from '@/lib/endpoints';
import { track, ANALYTICS_EVENTS } from '@/lib/analytics';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import ReceiptScanSheet from '@/components/ReceiptScanSheet';
import Input from '@/components/Input';
import AppText from '@/components/AppText';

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
  const [receiptVisible, setReceiptVisible] = useState(false);
  // Per-field validation errors (checklist #8) — the field says what to fix.
  const [errors, setErrors] = useState<{ name?: string; quantity?: string }>({});

  const save = async () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = t('pantry.nameRequired');
    if (quantity.trim() && !(Number(quantity) >= 1)) next.quantity = t('pantry.quantityInvalid');
    setErrors(next);
    if (!name.trim() || Object.keys(next).length > 0) return;
    setBusy(true);
    try {
      await addPantryItem({
        name: name.trim(),
        quantity: Number(quantity) || 1,
        unit: unit.trim() || 'pcs',
        quality,
        location,
        mfgDate: mfgDate.trim() || undefined,
        brand: brand.trim() || undefined,
        purchasePriceInr: purchasePrice ? Number(purchasePrice) : undefined,
        expiryDate: expiry.trim() || undefined,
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
    let added = 0;
    try {
      for (const d of items) {
        if (!d.name.trim()) continue;
        await addPantryItem({
          name: d.name.trim(),
          quantity: d.quantity ?? 1,
          unit: d.unit ?? 'pcs',
        });
        added++;
      }
      track(ANALYTICS_EVENTS.inventoryAdded, { mode: 'receipt' });
      Alert.alert(t('pantry.addedTitle'), t('pantry.receiptAdded'));
      router.back();
    } catch (e) {
      Alert.alert(t('pantry.partialSave'), t('pantry.partialSaveBody', { count: added, error: e instanceof Error ? e.message : t('library.unknownError') }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      <AppText style={{ ...typeScale.titleL,}}>{t('pantry.addItemsTitle')}</AppText>
      <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceMuted, borderRadius: 12, padding: 4 }}>
        {(['manual', 'voice'] as const).map((k) => (
          <Pressable
            key={k}
            onPress={() => setMode(k)}
            accessibilityRole="button"
            accessibilityLabel={t(`pantry.${k}` as const)}
            accessibilityState={{ selected: mode === k }}
            style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: mode === k ? theme.surface : 'transparent' }}
          >
            <AppText style={{ fontWeight: '600', textTransform: 'capitalize', color: mode === k ? theme.text : theme.textSecondary }}>{t(`pantry.${k}` as const)}</AppText>
          </Pressable>
        ))}
      </View>

      {/* FR-8.3 receipt-photo entry — sits beside the manual/voice switch */}
      <Pressable
        onPress={() => setReceiptVisible(true)}
        accessibilityRole="button"
        accessibilityLabel={t('pantry.scanReceipt')}
        style={{ padding: 12, borderRadius: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.primary, backgroundColor: theme.primarySoft }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Icon name="receipt-text" size={16} color={theme.primaryText} />
          <AppText style={{ ...typeScale.bodyStrong, color: theme.primaryText }}>{t('pantry.scanReceipt')}</AppText>
        </View>
      </Pressable>

      {mode === 'manual' ? (
        <>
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
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Input
                label={t('pantry.qtyLabel')}
                value={quantity}
                onChangeText={(v) => {
                  setQuantity(v);
                  if (errors.quantity) setErrors((e) => ({ ...e, quantity: undefined }));
                }}
                placeholder={t('pantry.qtyPlaceholder')}
                keyboardType="numeric"
                error={errors.quantity}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Input label={t('pantry.unitLabel')} value={unit} onChangeText={setUnit} placeholder={t('pantry.unitPlaceholder')} />
            </View>
          </View>
          <Input label={t('pantry.expiryLabel')} value={expiry} onChangeText={setExpiry} placeholder={t('pantry.expiryPlaceholder')} helperText={t('pantry.expiryHint')} />
          {/* FR-8.1 quality — drives Herb/Ghee/Chili status semantics. */}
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
                  style={{
                    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999,
                    borderWidth: 1,
                    borderColor: selected ? theme.warning : theme.border,
                    backgroundColor: selected ? theme.surfaceMuted : theme.surface,
                  }}
                >
                  <AppText style={{ color: selected ? theme.warningText : theme.text, ...typeScale.bodyStrong }}>
                    {t(opt.labelKey)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          {/* FR-8.1 storage location. */}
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
                  style={{
                    paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999,
                    borderWidth: 1,
                    borderColor: selected ? theme.ai : theme.border,
                    backgroundColor: selected ? theme.aiSoft : theme.surface,
                  }}
                >
                  <AppText style={{ color: selected ? theme.ai : theme.text, ...typeScale.bodyStrong }}>
                    {t(opt.labelKey)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <TextInput value={mfgDate} onChangeText={setMfgDate} placeholder={t('pantry.mfgDatePlaceholder')} placeholderTextColor={theme.textSecondary} style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]} />
          <TextInput value={brand} onChangeText={setBrand} placeholder={t('pantry.brandPlaceholder')} placeholderTextColor={theme.textSecondary} style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]} />
          <TextInput value={purchasePrice} onChangeText={setPurchasePrice} placeholder={t('pantry.purchasePricePlaceholder')} keyboardType="decimal-pad" placeholderTextColor={theme.textSecondary} style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]} />
          <TextInput value={lowThreshold} onChangeText={setLowThreshold} placeholder={t('pantry.lowThresholdPlaceholder')} keyboardType="numeric" placeholderTextColor={theme.textSecondary} style={[input, { backgroundColor: theme.surface, color: theme.text, borderColor: theme.border }]} />
          <Pressable
            onPress={() => void save()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('pantry.addToPantryAction')}
            style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.primary }}
          >
            {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('pantry.addToPantryAction')}</AppText>}
          </Pressable>
        </>
      ) : (
        <>
          <AppText style={{ color: theme.textSecondary }}>
            {t('pantry.voiceHintLong')}
          </AppText>
          <Pressable
            onPress={() => void startVoice()}
            disabled={listening}
            accessibilityRole="button"
            accessibilityLabel={t('pantry.startDictating')}
            style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.ai }}
          >
            {listening ? <ActivityIndicator color={theme.onAi} /> : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="mic" size={16} color={theme.onAi} />
                <AppText style={{ ...typeScale.bodyStrong, color: theme.onAi }}>{t('pantry.startDictating')}</AppText>
              </View>
            )}
          </Pressable>
          {drafts ? (
            <View style={{ gap: 8 }}>
              <AppText style={{ fontWeight: '600', color: theme.text }}>{t('pantry.reviewCount', { count: drafts.length })}</AppText>
              {drafts.map((d, i) => (
                <View key={`${d.name}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border }}>
                  <AppText style={{ flex: 1, color: theme.text }}>{[d.quantity, d.unit].filter(Boolean).join(' ')} {d.name}</AppText>
                  <Pressable onPress={() => setDrafts((prev) => prev!.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={t('pantry.remove')}>
                    <AppText style={{ color: theme.error, fontWeight: '600' }}>{t('pantry.remove')}</AppText>
                  </Pressable>
                </View>
              ))}
              <Pressable
                onPress={() => void confirmDrafts()}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('pantry.addAll')}
                style={{ padding: 16, borderRadius: 12, alignItems: 'center', backgroundColor: theme.success }}
              >
                {busy ? <ActivityIndicator color={theme.onPrimary} /> : <AppText style={{ color: theme.onPrimary, fontWeight: '700' }}>{t('pantry.addAll')}</AppText>}
              </Pressable>
            </View>
          ) : null}
        </>
      )}

      <ReceiptScanSheet visible={receiptVisible} onClose={() => setReceiptVisible(false)} onAccept={(items) => void acceptReceiptItems(items)} />
    </ScrollView>
  );
}

const input = { borderWidth: 1, borderRadius: 12, padding: 12 };
