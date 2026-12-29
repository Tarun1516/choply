// Button — the single press surface for the whole app.
//
// Square plate, 1px border, hard offset shadow. Pressing moves the plate into
// its shadow. One filled red `action` per screen; the variant table (and its
// contrast test) lives in lib/theme/buttonPalette.ts.
import React, { useState } from 'react';
import { StyleSheet, ActivityIndicator, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { buttonPalette, type ButtonVariant } from '@/lib/theme/buttonPalette';
export type { ButtonVariant };
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';

import MotionPressable from '@/lib/motion/MotionPressable';
import { controlShadow } from '@/lib/theme/surfaces';
import { translateLiteral } from '@/lib/i18n';


export interface ButtonProps extends Omit<PressableProps, 'style'> {
  label: string;
  variant?: ButtonVariant;
  loading?: boolean;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  /** Size to the label instead of filling the column. */
  inline?: boolean;
}

export default function Button({
  label, variant = 'action', loading = false, icon, disabled, style, onPress, small, inline, ...props
}: ButtonProps) {
  const theme = useTheme();
  const mode = theme.mode;
  const [held, setHeld] = useState(false);
  // A literal English label still follows the language choice.
  const text = translateLiteral(label);

  const palette = buttonPalette(theme, mode);
  const spec = palette[variant];
  const { bg: baseBg, fg: baseFg, heldBg, rule, raised } = spec;
  const isDisabled = Boolean(disabled);
  const interactive = !isDisabled && !loading;
  // A disabled plate is drawn from the muted surface, never by fading the
  // active colours, so its label stays readable.
  const bg = isDisabled ? theme.surfaceMuted : baseBg;
  const fg = isDisabled ? theme.textSecondary : baseFg;

  const sunk = held && interactive;
  return (
    <View
      style={[
        styles.shell,
        small && styles.shellSmall,
        (inline || small) && styles.shellInline,
        style,
      ]}
      pointerEvents="box-none"
    >
      <MotionPressable
        onPress={(e) => { if (!interactive) return; haptics.impact(); onPress?.(e); }}
        onPressIn={() => setHeld(true)}
        onPressOut={() => setHeld(false)}
        disabled={!interactive}
        scale={1}
        accessibilityRole="button"
        accessibilityLabel={text}
        accessibilityState={{ disabled: !interactive, busy: loading }}
        {...props}
        style={[
          styles.plate,
          small && styles.plateSmall,
          { backgroundColor: sunk ? heldBg : bg, borderColor: rule },
          raised && !isDisabled && !sunk ? controlShadow(mode) : null,
          sunk && raised ? styles.sunk : null,
        ]}
      >
        {loading ? (
          <ActivityIndicator color={fg} size="small" />
        ) : (
          <View style={styles.content}>
            {icon}
            <AppText style={[typeScale.titleMedium, styles.label, { color: fg }]}>{text}</AppText>
          </View>
        )}
      </MotionPressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // The shadow shell. `alignSelf: flex-start` keeps a button from stretching in
  // a column unless the caller asks for it via a width on `style`.
  // A button fills the column it sits in.
  //
  // It used to hug its own left edge (`alignSelf: 'flex-start'`) with a 120pt
  // minimum, which is what made every CTA in the app look off the grid: a
  // 120–180pt plate pinned to the left inside a 358pt content column. Stretch
  // makes the button's edges coincide with the plate edges above it, which is
  // the alignment the eye is actually checking. Rows that place two buttons
  // side by side give each `flex: 1`, and `inline` restores the old behaviour
  // for a button that must hug its label.
  shell: { alignSelf: 'stretch', borderRadius: radius.control },
  shellSmall: { alignSelf: 'flex-start' },
  shellInline: { alignSelf: 'flex-start' },
  plate: {
    minHeight: 48,
    paddingVertical: spacing[2],
    borderWidth: 1,
    minWidth: 120,
    paddingHorizontal: spacing[5],
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunk: { transform: [{ translateX: 2 }, { translateY: 2 }] },
  // 44, not 40: `small` is a density choice, not an accessibility exemption.
  plateSmall: { minHeight: 44, paddingHorizontal: spacing[4], minWidth: 0 },
  content: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], maxWidth: '100%' },
  label: { fontSize: 15, textAlign: 'center', flexShrink: 1 },
});
