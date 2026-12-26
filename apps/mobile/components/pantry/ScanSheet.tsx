// Scan a product, in a sheet over the pantry: up to six photos of one pack
// (front, label, date stamp) are read together on the server, which writes the
// pantry item. What was read is shown straight away, with a way to fill the
// expiry date, edit or remove it.
//
// The sheet stays mounted while closed, so photos (or a scan still being read)
// are there when the cook opens it again.
import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming, cancelAnimation } from 'react-native-reanimated';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import BottomSheet from '@/components/community/BottomSheet';
import DateField from '@/components/DateField';
import Icon, { type IconName } from '@/components/Icon';
import UnitIcon from '@/components/UnitIcon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { deletePantryItem, scanProduct, updatePantryItem, type PantryItem } from '@/lib/endpoints';
import { parseDateInput } from '@/lib/dateInput';
import { newIdempotencyKey } from '@/lib/idempotency';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t } from '@/lib/i18n';

const MAX_PHOTOS = 6;
const LOCATION_KEYS = { fridge: 'pantry.locationFridge', pantry: 'pantry.locationPantry', freezer: 'pantry.locationFreezer' } as const;

type Result = { item: PantryItem; expiryEstimated: boolean };

export default function ScanSheet({ visible, onClose, onChanged }: {
  visible: boolean;
  onClose: () => void;
  /** The pantry was written to (added, dated or removed): fetch it again. */
  onChanged?: () => void;
}) {
  const theme = useTheme();
  const [photos, setPhotos] = useState<string[]>([]);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState('');
  const [saving, setSaving] = useState(false);
  // One key per set of photos: a retry after a dropped connection cannot add the
  // same product twice.
  const attempt = useRef<string | null>(null);

  const changePhotos = (next: (prev: string[]) => string[]) => {
    attempt.current = null;
    setError(null);
    setPhotos(next);
  };

  const add = async (camera: boolean) => {
    setError(null);
    haptics.selection();
    try {
      if (camera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) { setError(t('pantry.scanNeedCamera')); return; }
      }
      // Compressed: the date stamp stays legible and six photos fit one upload.
      const picked = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5 })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'], quality: 0.5,
            allowsMultipleSelection: true, selectionLimit: MAX_PHOTOS - photos.length,
          });
      if (picked.canceled) return;
      changePhotos((prev) => [...prev, ...picked.assets.map((a) => a.uri)].slice(0, MAX_PHOTOS));
    } catch {
      setError(t('pantry.scanLibraryFailed'));
    }
  };

  const scan = async () => {
    if (!photos.length || reading) return;
    setReading(true);
    setError(null);
    attempt.current ??= newIdempotencyKey();
    try {
      const found = await scanProduct(photos, attempt.current);
      haptics.success();
      setResult(found);
      setExpiry('');
      onChanged?.();
    } catch (e) {
      const status = (e as { status?: number }).status;
      // A server answer is stored against the key, so the next try needs a new one.
      if (status !== undefined) attempt.current = null;
      setError(status === 409 ? t('pantry.scanAlreadyAdded') : e instanceof Error ? e.message : t('pantry.scanFailed'));
    } finally {
      setReading(false);
    }
  };

  const startOver = () => {
    setResult(null);
    setExpiry('');
    changePhotos(() => []);
  };

  // A finished scan is done with; unscanned photos wait for the next open.
  const close = () => {
    if (result) startOver();
    else setError(null);
    onClose();
  };

  const remove = async () => {
    if (!result) return;
    setSaving(true);
    try {
      await deletePantryItem(result.item.id);
      setResult(null);
      setError(null);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setSaving(false);
    }
  };

  const saveExpiry = async () => {
    const iso = parseDateInput(expiry);
    if (!result || !iso) { setError(t('common.invalidDate')); return; }
    setSaving(true);
    try {
      await updatePantryItem(result.item.id, { expiryDate: iso });
      setError(null);
      setResult({ item: { ...result.item, expiryDate: iso }, expiryEstimated: false });
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setSaving(false);
    }
  };

  const edit = () => {
    if (!result) return;
    const id = result.item.id;
    close();
    router.push(`/pantry/item/${id}`);
  };

  const errorLine = error ? (
    <View style={styles.errorRow} accessibilityLiveRegion="polite" accessibilityRole="alert">
      <Icon name="triangle-alert" size={18} color={theme.error} />
      <AppText style={[typeScale.body, styles.flex, { color: theme.error }]}>{error}</AppText>
    </View>
  ) : null;

  return (
    <BottomSheet visible={visible} onClose={close} title={result ? t('pantry.scanAdded') : t('pantry.scanTitle')}>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.stack} keyboardShouldPersistTaps="handled">
        {result ? (
          <View style={styles.stack} accessibilityLiveRegion="polite">
            <View style={[styles.result, { borderColor: theme.border }]}>
              {photos[0] ? <Image source={{ uri: photos[0] }} style={styles.resultPhoto} accessibilityIgnoresInvertColors /> : null}
              <View style={styles.resultCopy}>
                <View style={styles.amount}>
                  <Icon name="circle-check" size={18} color={theme.success} />
                  <AppText variant="titleMedium" style={styles.flex}>{result.item.name}</AppText>
                </View>
                <View style={styles.amount}>
                  <UnitIcon unit={result.item.quantity.unit} size={16} />
                  <AppText tabular style={[typeScale.body, { color: theme.text }]}>
                    {result.item.quantity.value} {result.item.quantity.unit},
                  </AppText>
                  <AppText style={[typeScale.body, { color: theme.textSecondary }]}>
                    {t(LOCATION_KEYS[result.item.location as keyof typeof LOCATION_KEYS] ?? 'pantry.locationPantry')}
                  </AppText>
                </View>
                {result.item.brand ? <AppText variant="caption" tone="secondary">{result.item.brand}</AppText> : null}
                {result.item.expiryDate ? (
                  <AppText tabular style={[typeScale.titleMedium, { color: theme.text }]}>
                    {t('pantry.expiryShort', { date: result.item.expiryDate })}
                  </AppText>
                ) : null}
              </View>
            </View>
            {result.item.expiryDate && result.expiryEstimated ? (
              <AppText variant="caption" tone="secondary">{t('pantry.scanEstimated')}</AppText>
            ) : null}
            {!result.item.expiryDate ? (
              <View style={styles.stack}>
                <AppText variant="body" tone="secondary">{t('pantry.scanNoExpiry')}</AppText>
                <DateField label={t('pantry.expiryDate')} value={expiry} onChange={setExpiry} />
                <Button label={t('pantry.scanSaveExpiry')} variant="support" loading={saving} disabled={saving || !expiry.trim()} onPress={() => void saveExpiry()} />
              </View>
            ) : null}
            {errorLine}
            <Button label={t('pantry.scanAnother')} variant="action" icon={<Icon name="camera" size={18} color={theme.onPrimary} />} onPress={startOver} />
            <Button label={t('pantry.scanEdit')} variant="outline" onPress={edit} />
            <Button label={t('pantry.scanUndo')} variant="quiet" disabled={saving} onPress={() => void remove()} />
          </View>
        ) : (
          <>
            {photos.length ? (
              <>
                <View style={styles.grid}>
                  {photos.map((uri, i) => (
                    <View key={`${uri.slice(-40)}-${i}`} style={[styles.thumb, { borderColor: theme.border, backgroundColor: theme.surfaceMuted }]}>
                      <Image source={{ uri }} style={StyleSheet.absoluteFill} />
                      {reading ? <Sweep /> : (
                        <Pressable
                          onPress={() => changePhotos((prev) => prev.filter((_, j) => j !== i))}
                          accessibilityRole="button"
                          accessibilityLabel={t('pantry.scanRemovePhoto', { n: i + 1 })}
                          style={styles.removeHit}
                        >
                          <View style={[styles.removeDot, { backgroundColor: theme.ink }]}>
                            <Icon name="x" size={14} color={theme.onInverseSurface} />
                          </View>
                        </Pressable>
                      )}
                    </View>
                  ))}
                </View>
                <AppText variant="caption" tone="secondary" tabular>
                  {reading ? t('pantry.scanReading') : t('pantry.scanPhotoCount', { count: photos.length, max: MAX_PHOTOS })}
                </AppText>
              </>
            ) : (
              <AppText variant="body" tone="secondary">{t('pantry.scanBody')}</AppText>
            )}

            {errorLine}

            {photos.length < MAX_PHOTOS && !reading ? (
              <View style={styles.pair}>
                <Source icon="camera" label={t('pantry.scanTakePhoto')} onPress={() => void add(true)} />
                <Source icon="image" label={t('pantry.scanChoosePhotos')} onPress={() => void add(false)} />
              </View>
            ) : null}

            {photos.length ? (
              <Button label={t('pantry.scanAdd')} variant="action" loading={reading} disabled={reading} onPress={() => void scan()} />
            ) : null}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

/** One of the two ways in: a large rounded tile under the thumb. */
function Source({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.source, { backgroundColor: theme.surfaceMuted, borderColor: theme.border }]}
    >
      <Icon name={icon} size={24} color={theme.text} />
      <AppText variant="captionStrong" style={styles.sourceLabel}>{label}</AppText>
    </MotionPressable>
  );
}

/** A reading line that passes over each photo while the server looks at it. */
function Sweep() {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const at = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    at.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => cancelAnimation(at);
  }, [at, reduced]);
  const line = useAnimatedStyle(() => ({ top: `${at.value * 96}%` }));
  if (reduced) return null;
  return <Animated.View pointerEvents="none" style={[styles.sweep, { backgroundColor: theme.primary }, line]} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scroll: { flexGrow: 0 },
  stack: { gap: spacing[3] },
  pair: { flexDirection: 'row', gap: spacing[3] },
  source: {
    flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[2],
    minHeight: 96, paddingHorizontal: spacing[2], borderRadius: radius.sheet, borderWidth: 1,
  },
  sourceLabel: { textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  thumb: { width: '31%', aspectRatio: 1, borderRadius: radius.control, borderWidth: 1, overflow: 'hidden' },
  removeHit: { position: 'absolute', top: 0, right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  removeDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  sweep: { position: 'absolute', left: 0, right: 0, height: 3 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  result: { flexDirection: 'row', gap: spacing[3], padding: spacing[3], borderRadius: radius.card, borderWidth: 1 },
  resultPhoto: { width: 80, height: 80, borderRadius: radius.control },
  resultCopy: { flex: 1, gap: spacing[1] },
  amount: { flexDirection: 'row', alignItems: 'center', gap: spacing[1], flexWrap: 'wrap' },
});
