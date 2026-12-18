// The dismiss affordance every bottom sheet shares.
//
// A sheet that rises from the bottom edge covers the content behind it, and on
// iOS/Android the only way out was the backdrop or a hardware back. This is the
// visible way out: a quiet round ✕ in the sheet's top-right corner, at the
// 44pt touch floor, announced as "Close".
//
// Placement is the caller's job (a header Row with the title in flex:1 is the
// house pattern); this owns the look and the accessibility contract so every
// sheet closes the same way.
import { Pressable, StyleSheet } from 'react-native';
import Icon from './Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import { haptics } from '@/lib/haptics';

export default function SheetClose({ onClose, label }: { onClose: () => void; label?: string }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={() => { haptics.selection(); onClose(); }}
      accessibilityRole="button"
      accessibilityLabel={label ?? t('common.close')}
      hitSlop={8}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: theme.surfaceMuted, borderColor: theme.border, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Icon name="x" size={18} color={theme.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
