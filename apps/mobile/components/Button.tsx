// Button — the single press surface for the whole app.
//
// Monochrome changes the hierarchy rule. v2 had two filled plates (espresso and
// saffron) whose jobs were told apart by hue; with hue gone, a second filled
// plate would just be a second lead. So the ramp of emphasis is now **fill →
// border → quiet**, and exactly one control on a screen may be filled:
//
//   action / ink   solid ink plate, paper label        — the lead (one per screen)
//   support        paper plate, ink rule, ink label     — the strong secondary
//   inverse        paper plate for sitting on dark      — inside a hero
//   outline        paper plate, hairline                — ordinary secondary
//   quiet          no border, muted fill                — tertiary, in rows
//   ai             paper plate on a tinted wash         — `sparkles` icon carries AI
//   danger         paper plate, max-contrast rule       — the *word* carries it
//
// Depth comes from a top-lit gradient between two steps of the same ramp plus a
// one-pixel inner highlight: a black plate lit from above reads as a surface, a
// flat black rectangle reads as a hole. The shadow sits on a wrapper View,
// because `overflow: hidden` (needed to clip the gradient) clips iOS's shadow.
//
// Semantics are unchanged: 48pt tall, haptic on press, same props, so every
// existing call site keeps working.
import React, { useState } from 'react';
import { StyleSheet, ActivityIndicator, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { buttonPalette, type ButtonVariant } from '@/lib/theme/buttonPalette';
export type { ButtonVariant };
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { haptics } from '@/lib/haptics';

import MotionPressable from '@/lib/motion/MotionPressable';
import { PRESS_SCALE } from '@/lib/motion/tokens';
import { elevation, gradientDirections, raisedHighlight } from '@/lib/theme/surfaces';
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
  const { bg: baseBg, fg: baseFg, heldBg, rule, ruleWidth, plate } = spec;
  const bordered = variant === 'outline' || Boolean(rule);
  const isDisabled = Boolean(disabled);
  const interactive = !isDisabled && !loading;
  // A disabled plate is drawn from the muted surface ramp, never by fading the
  // active colours: white on a 45%-opacity ember plate measured 1.31:1, which
  // reads as a broken image rather than as a control you cannot press yet.
  const bg = isDisabled ? theme.surfaceMuted : baseBg;
  const fg = isDisabled ? theme.textSecondary : baseFg;

  return (
    <View
      style={[
        styles.shell,
        small && styles.shellSmall,
        (inline || small) && styles.shellInline,
        // Only raised plates cast; outline and quiet sit flush with the page.
        plate || variant === 'outline' ? elevation(1, theme, mode) : null,
        style,
      ]}
      pointerEvents="box-none"
    >
      <MotionPressable
        onPress={(e) => { if (!interactive) return; haptics.impact(); onPress?.(e); }}
        onPressIn={() => setHeld(true)}
        onPressOut={() => setHeld(false)}
        disabled={!interactive}
        scale={PRESS_SCALE}
        accessibilityRole="button"
        accessibilityLabel={text}
        accessibilityState={{ disabled: !interactive, busy: loading }}
        {...props}
        style={[
          styles.plate,
          small && styles.plateSmall,
          { backgroundColor: held ? heldBg : bg },
          bordered ? raisedHighlight(theme, mode) : null,
          // The top edge is named too: raisedHighlight sets borderTopColor, which
          // outranks the shorthand and left a ruled button with no top outline.
          rule ? { borderColor: rule, borderTopColor: rule, borderWidth: ruleWidth ?? 1 } : null,
          // The inner hairline needs the plate's own radius to sit inside it.
          { borderRadius: radius.control },
        ]}
      >
        {/* The gradient IS the plate. A disabled button draws the muted
            surface instead, so the gradient must not paint over it: keeping it
            left a disabled ember button red with a secondary-text label on top
            (the exact unreadable pair the colours above were chosen to avoid). */}
        {plate && !isDisabled ? (
          <LinearGradient
            colors={plate}
            {...gradientDirections.diagonal}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        ) : null}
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
    height: 48,
    minWidth: 120,
    paddingHorizontal: spacing[5],
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  // 44, not 40: `small` is a density choice, not an accessibility exemption.
  plateSmall: { height: 44, paddingHorizontal: spacing[4], minWidth: 0 },
  content: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  label: { fontSize: 15, fontWeight: '600' },
});
