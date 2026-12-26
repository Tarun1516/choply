// A quantity field that opens a dialog: three digit wheels (hundreds, tens,
// ones) the way a phone sets an alarm, with a text box above them for anything
// the wheels cannot say, such as 1/2 or 2.5.
import React, { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
import Input from '@/components/Input';
import WheelColumn from '@/components/WheelColumn';
import { digitsFromText, textFromDigits, type Digits } from '@/lib/quantityWheel';
import { parseQuantityValue } from '@/lib/recipeDraft';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { t, translateLiteral } from '@/lib/i18n';

export default function QuantityField({ value, onChange, accessibilityLabel, label, error, style }: {
  /** Printed above the field, to match a labelled Input beside it. */
  label?: string;
  error?: string;
  value: string;
  onChange: (quantity: string) => void;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const digits = digitsFromText(draft);
  const unreadable = draft.trim() !== '' && parseQuantityValue(draft) === undefined;

  const setDigit = (place: 0 | 1 | 2) => (digit: number) => {
    setDraft((current) => {
      const next = digitsFromText(current) as Digits;
      next[place] = digit;
      return textFromDigits(next);
    });
  };

  const done = () => {
    haptics.selection();
    onChange(draft.trim());
    setOpen(false);
  };

  return (
    <View style={[label ? styles.labelled : null, style]}>
      {label ? <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{translateLiteral(label)}</AppText> : null}
      <Pressable
        onPress={() => { haptics.selection(); setDraft(value); setOpen(true); }}
        accessibilityRole="button"
        accessibilityLabel={translateLiteral(accessibilityLabel)}
        accessibilityValue={{ text: value }}
        style={[styles.field, { backgroundColor: theme.surfaceMuted, borderColor: error ? theme.error : theme.border }]}
      >
        <AppText tabular style={[typeScale.body, { color: value ? theme.text : theme.textSecondary }]} numberOfLines={1}>
          {value || translateLiteral('Qty')}
        </AppText>
      </Pressable>
      {error ? <AppText style={[typeScale.caption, { color: theme.error }]}>{translateLiteral(error)}</AppText> : null}

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessibilityLabel={t('common.close')} />
            <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]} accessibilityViewIsModal>
              <AppText variant="titleMedium">{t('recipe.quantityTitle')}</AppText>
              <Input
                value={draft}
                onChangeText={setDraft}
                placeholder={t('recipe.quantityTypeHint')}
                accessibilityLabel={t('recipe.quantityTypeHint')}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={done}
                inputStyle={[typeScale.title, styles.typed]}
                error={unreadable ? t('recipe.quantityUnreadable') : undefined}
              />
              <View style={styles.wheels}>
                <WheelColumn label={t('recipe.hundreds')} value={digits[0]} onChange={setDigit(0)} />
                <WheelColumn label={t('recipe.tens')} value={digits[1]} onChange={setDigit(1)} />
                <WheelColumn label={t('recipe.ones')} value={digits[2]} onChange={setDigit(2)} />
              </View>
              <View style={styles.actions}>
                <Button label={t('common.cancel')} variant="outline" onPress={() => setOpen(false)} style={styles.flex} />
                <Button label={t('common.save')} variant="action" onPress={done} style={styles.flex} />
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  labelled: { gap: spacing[1] },
  field: { minHeight: 48, borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing[3], justifyContent: 'center' },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing[5] },
  dialog: { width: '100%', maxWidth: 360, borderRadius: radius.sheet, borderWidth: 1, padding: spacing[5], gap: spacing[3] },
  typed: { textAlign: 'center' },
  wheels: { flexDirection: 'row', gap: spacing[2] },
  actions: { flexDirection: 'row', gap: spacing[3] },
});
