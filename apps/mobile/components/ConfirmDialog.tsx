// ConfirmDialog: generic yes/no confirmation sheet. Used for destructive
// actions (delete, leave workspace, cancel subscription).
import { Modal, Pressable, TextInput, View } from 'react-native';
import { typeScale, fontFamily } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t, translateLiteral } from '@/lib/i18n';
import Button from './Button';
import AppText from '@/components/AppText';

export type ConfirmTone = 'default' | 'danger';

export interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
  onConfirm: () => void;
  onCancel: () => void;
  /** When true, the confirm action is disabled until `confirmText` matches. */
  requireTyped?: string;
  confirmText?: string;
  onChangeConfirmText?: (text: string) => void;
}

export default function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  tone = 'default',
  onConfirm,
  onCancel,
  requireTyped,
  confirmText,
  onChangeConfirmText,
}: ConfirmDialogProps) {
  const theme = useTheme();
  const canConfirm = requireTyped ? confirmText === requireTyped : true;
  const resolvedConfirmLabel = confirmLabel ?? t('common.confirm');
  const resolvedCancelLabel = cancelLabel ?? t('common.cancel');

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onCancel}>
      <Pressable
        style={{
          flex: 1,
          backgroundColor: theme.overlay,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
        }}
        onPress={onCancel}
        accessibilityLabel={t('common.close')}
      >
        <Pressable
          onPress={(e) => e.stopPropagation()}
          style={{
            width: '100%',
            maxWidth: 360,
            backgroundColor: theme.bg,
            borderRadius: 0,
            padding: 20,
            gap: 12,
          }}
        >
          <AppText style={{ color: theme.text, ...typeScale.titleMedium,}}>{title}</AppText>
          {message ? (
            <AppText style={{ color: theme.textSecondary, ...typeScale.body,lineHeight: 20 }}>{message}</AppText>
          ) : null}
          {requireTyped ? (
            <View style={{ gap: 8 }}>
              <AppText style={{ color: theme.textSecondary, ...typeScale.captionStrong,}}>
                {translateLiteral(`Type ${requireTyped} to confirm`)}
              </AppText>
              <TextInput
                value={confirmText ?? ''}
                onChangeText={onChangeConfirmText}
                autoCapitalize="none"
                autoCorrect={false}
                style={[{ fontFamily: fontFamily.system }, {
                  borderWidth: 1,
                  borderColor: theme.border,
                  borderRadius: 0,
                  paddingHorizontal: 12,
                  paddingVertical: 12,
                  backgroundColor: theme.surfaceMuted,
                  color: theme.text,
                  ...typeScale.body,}]}
                accessibilityLabel={t('common.confirm')}
              />
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
            <Button label={resolvedCancelLabel} onPress={onCancel} variant="quiet" style={{ flex: 1 }} />
            <Button
              label={resolvedConfirmLabel}
              onPress={onConfirm}
              disabled={!canConfirm}
              variant={tone === 'danger' ? 'danger' : 'action'}
              style={{ flex: 1 }}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
