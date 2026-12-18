// Platform hand-off picker (FR-4.2 v1 rails): choose which store app opens the
// cart. Checkout always posts mode='deep_link' — spending rails (ondc_init)
// require a confirmed agent run server-side (missing.md A3) and are not
// offered from this screen.
import { Modal, View, Pressable } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import type { CheckoutPlatform } from '@/lib/shoppingApi';
import AppText from '@/components/AppText';
import SheetClose from '@/components/SheetClose';

export const PLATFORMS: CheckoutPlatform[] = ['blinkit', 'zepto', 'instamart', 'bigbasket', 'ondc'];

export function platformLabel(p: CheckoutPlatform): string {
  switch (p) {
    case 'blinkit':
      return t('shopping.platform_blinkit');
    case 'zepto':
      return t('shopping.platform_zepto');
    case 'instamart':
      return t('shopping.platform_instamart');
    case 'bigbasket':
      return t('shopping.platform_bigbasket');
    case 'ondc':
      return t('shopping.platform_ondc');
  }
}

export default function PlatformPicker({
  visible,
  busy,
  onPick,
  onClose,
}: {
  visible: boolean;
  busy: boolean;
  onPick: (p: CheckoutPlatform) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: theme.overlay }} onPress={onClose}>
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: theme.bg,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            padding: 20,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <AppText style={{ ...typeScale.title, color: theme.text, flex: 1 }}>{t('shopping.orderVia')}</AppText>
            <SheetClose onClose={onClose} />
          </View>
          {PLATFORMS.map((p) => (
            <Pressable
              key={p}
              onPress={() => onPick(p)}
              disabled={busy}
              style={{
                padding: 16,
                borderRadius: 10,
                backgroundColor: theme.surface,
                borderWidth: 1,
                borderColor: theme.border,
                opacity: busy ? 0.6 : 1,
              }}
              accessibilityRole="button"
            >
              <AppText style={{ color: theme.text, ...typeScale.body }}>{platformLabel(p)}</AppText>
            </Pressable>
          ))}
          <Pressable onPress={onClose} style={{ alignItems: 'center', paddingVertical: 12 }}>
            <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>{t('common.cancel')}</AppText>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}
