// ReceiptScanSheet (FR-8.3): receipt-photo pantry entry. Modal that picks or
// captures a grocery-bill photo via expo-image-picker (guarded dynamic import —
// degrade gracefully like the other screens when the native module is absent),
// previews it, then POSTs to /pantry/from-receipt as multipart FormData with
// the bearer token read off the api client's opts (same pattern as
// pantryFromVoice in lib/endpoints.ts). The response's structured line items
// surface in a review list; nothing is written to the pantry until the user
// confirms each item (deferred-resolution doctrine).
//
// The /pantry/from-receipt endpoint may not exist server-side yet — a 404 is
// surfaced as a friendly "not enabled on this deployment" message.
//
// C8 — uses `useTheme()` design tokens instead of hardcoded hex literals so
// dark-mode and brand-palette changes propagate without a per-screen fork.
import { useState } from 'react';
import { Modal, View, Pressable, Image, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { api } from '@/lib/client';
import { appendFile } from '@/lib/formFile';
import { newIdempotencyKey } from '@/lib/idempotency';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';
import SheetClose from '@/components/SheetClose';

interface ReceiptItem {
  name: string;
  quantity: number | null;
  unit: string | null;
  priceInr?: number | null;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Called once the user confirms the reviewed line items. */
  onAccept: (items: ReceiptItem[]) => void;
}

/** Guarded dynamic import — expo-image-picker may be missing from this build. */
async function loadPicker(): Promise<{
  requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }>;
  launchCameraAsync?: () => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
  launchImageLibraryAsync?: () => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
} | null> {
  try {
    return (await import('expo-image-picker' as string)) as unknown as {
      requestCameraPermissionsAsync?: () => Promise<{ granted: boolean }>;
      launchCameraAsync?: () => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
      launchImageLibraryAsync?: () => Promise<{ canceled: boolean; assets?: Array<{ uri: string }> }>;
    };
  } catch {
    return null;
  }
}

/** Multipart upload to /pantry/from-receipt, mirroring the voice flow's
 *  token/baseUrl access via `(api as any).opts` (client owns the session). */
async function postReceiptPhoto(uri: string): Promise<ReceiptItem[]> {
  const opts = (api as unknown as { opts: { getToken: () => Promise<string | null>; baseUrl: string } }).opts;
  const bearer = await opts.getToken();
  const form = new FormData();
  await appendFile(form, 'image', uri, 'receipt.jpg');
  const res = await fetch(`${opts.baseUrl}/pantry/from-receipt`, {
    method: 'POST',
    // No Content-Type: fetch writes it, with the boundary the server needs.
    headers: {
      'Idempotency-Key': newIdempotencyKey(),
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: form,
  });
  if (res.status === 404) throw new Error(t('pantry.receiptNotEnabled'));
  if (!res.ok) throw new Error(t('pantry.receiptScanFailed'));
  const body = (await res.json()) as { items?: ReceiptItem[] };
  return Array.isArray(body.items) ? body.items : [];
}

export default function ReceiptScanSheet({ visible, onClose, onAccept }: Props) {
  const theme = useTheme();
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [items, setItems] = useState<ReceiptItem[] | null>(null);

  // C8 — build styles from the live theme so dark mode and brand-palette
  // changes flow through automatically.
  const styles = makeStyles(theme);

  const reset = () => {
    setPhotoUri(null);
    setItems(null);
    setReading(false);
  };

  const close = () => {
    reset();
    onClose();
  };

  const pick = async (camera: boolean) => {
    const picker = await loadPicker();
    if (!picker?.launchCameraAsync || !picker.launchImageLibraryAsync) {
      Alert.alert(t('pantry.cameraUnavailable'), t('pantry.cameraUnavailableBody'));
      return;
    }
    if (camera) {
      const perm = await picker.requestCameraPermissionsAsync?.();
      if (perm && !perm.granted) return;
    }
    const result = camera ? await picker.launchCameraAsync!() : await picker.launchImageLibraryAsync!();
    if (!result.canceled && result.assets?.[0]?.uri) {
      setPhotoUri(result.assets[0].uri);
      setItems(null);
    }
  };

  const read = async () => {
    if (!photoUri || reading) return;
    setReading(true);
    try {
      const found = await postReceiptPhoto(photoUri);
      if (found.length === 0) {
        Alert.alert(t('pantry.receiptScanFailed'), t('pantry.noItemsFound'));
        return;
      }
      setItems(found);
    } catch (e) {
      Alert.alert(t('pantry.receiptScanFailed'), e instanceof Error ? e.message : t('library.unknownError'));
    } finally {
      setReading(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={close}>
      <View style={styles.sheet}>
        <View style={styles.header}>
          <AppText style={styles.title}>{t('pantry.receiptSheetTitle')}</AppText>
          <SheetClose onClose={close} />
        </View>
        <AppText style={styles.hint}>{t('pantry.receiptSheetHint')}</AppText>

        {photoUri && !items ? (
          <Image source={{ uri: photoUri }} style={styles.preview} resizeMode="contain" accessibilityLabel={t('pantry.receiptSheetTitle')} />
        ) : null}

        {items ? (
          <>
            <AppText style={styles.reviewTitle}>{t('pantry.reviewCount', { count: items.length })}</AppText>
            {items.map((d, i) => (
              <View key={`${d.name}-${i}`} style={styles.row}>
                <AppText style={styles.rowText}>{[d.quantity, d.unit].filter(Boolean).join(' ')} {d.name}</AppText>
                <Pressable onPress={() => setItems((prev) => prev!.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={t('pantry.remove')}>
                  <AppText style={styles.remove}>{t('pantry.remove')}</AppText>
                </Pressable>
              </View>
            ))}
            <Pressable
              onPress={() => items && onAccept(items)}
              disabled={reading}
              accessibilityRole="button"
              accessibilityLabel={t('pantry.addAll')}
              // Sage is a fill/mark, never a plate for white text (1.9:1) —
              // the deep sage is the readable step of the same family.
              style={[styles.primaryBtn, { backgroundColor: theme.successText }]}
            >
              <AppText style={styles.primaryBtnText}>{t('pantry.addAll')}</AppText>
            </Pressable>
          </>
        ) : (
          <>
            {photoUri ? (
              <Pressable onPress={() => void read()} disabled={reading} accessibilityRole="button" accessibilityLabel={t('pantry.readReceipt')} style={[styles.primaryBtn, { backgroundColor: theme.primary }]}>
                {reading ? <ActivityIndicator color={theme.onFilled} /> : <AppText style={[styles.primaryBtnText, { color: theme.onFilled }]}>{t('pantry.readReceipt')}</AppText>}
              </Pressable>
            ) : (
              <>
                <Pressable onPress={() => void pick(true)} accessibilityRole="button" accessibilityLabel={t('pantry.takePhoto')} style={[styles.primaryBtn, { backgroundColor: theme.primary }]}>
                  <AppText style={styles.primaryBtnText}>{t('pantry.takePhoto')}</AppText>
                </Pressable>
                <Pressable onPress={() => void pick(false)} accessibilityRole="button" accessibilityLabel={t('pantry.pickPhoto')} style={styles.secondaryBtn}>
                  <AppText style={styles.secondaryBtnText}>{t('pantry.pickPhoto')}</AppText>
                </Pressable>
              </>
            )}
          </>
        )}
      </View>
    </Modal>
  );
}

/** Theme-aware styles (C8). All hex literals were extracted to design tokens. */
function makeStyles(theme: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    sheet: { flex: 1, backgroundColor: theme.bg, padding: 20, gap: 12 },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { ...typeScale.title, color: theme.text },
    close: { ...typeScale.subtitle,color: theme.textSecondary, paddingHorizontal: 4 },
    hint: { color: theme.textSecondary },
    preview: { flex: 1, borderRadius: 0, backgroundColor: theme.text },
    reviewTitle: { fontWeight: '600', color: theme.text },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 0, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.border },
    rowText: { flex: 1, color: theme.text },
    remove: { color: theme.error, fontWeight: '600' },
    primaryBtn: { padding: 16, borderRadius: 0, alignItems: 'center' },
    primaryBtnText: { color: theme.onFilled, fontWeight: '600' },
    secondaryBtn: { padding: 16, borderRadius: 0, alignItems: 'center', borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
    secondaryBtnText: { fontWeight: '600', color: theme.text },
  });
}
