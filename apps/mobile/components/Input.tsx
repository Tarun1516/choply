import React, { useRef, useState } from 'react';
import { Platform, View, TextInput, StyleSheet, type TextInputProps, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { fontFamily, typeScale } from '@/lib/theme/type';
import { translateLiteral, useAppLanguage } from '@/lib/i18n';

import AppText from './AppText';

interface InputProps extends TextInputProps {
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Typography for the text itself. `style` sizes the BOX; this sizes what is
   *  typed in it, for the rare field that carries a heading voice (a recipe's
   *  name) rather than ordinary form text. */
  inputStyle?: StyleProp<TextStyle>;
  /** Legacy form props (restored screens) — render a labelled field with
   *  optional error/helper captions. */
  label?: string;
  error?: string;
  helperText?: string;
  /** Legacy multiline affordance: grows the field (old screens used tall inputs). */
  multilineHeight?: number;
  /** No box: a single rule underneath. For the field that is the page's own
   *  heading (a recipe's name) and should read as writing, not as a form. */
  bare?: boolean;
}

export default function Input({
  icon, trailing, style, inputStyle, placeholderTextColor, label, error, helperText, multiline, multilineHeight, bare, ...props
}: InputProps) {
  const theme = useTheme();
  const locale = useAppLanguage();
  const borderColor = error ? theme.error : theme.border;

  const placeholder = typeof props.placeholder === 'string' ? translateLiteral(props.placeholder) : props.placeholder;
  const accessibilityLabel = typeof props.accessibilityLabel === 'string'
    ? translateLiteral(props.accessibilityLabel)
    : props.accessibilityLabel;
  // `style` lands on the BOX, not on the text.
  //
  // It used to go to the inner TextInput, so `style={{ flex: 1 }}` — which is
  // how every side-by-side field row asks for an equal column — sized the text
  // inside an auto-width box instead of the box itself. Three fields then grew
  // to their placeholder width and ran off the right edge of every phone.
  // Layout belongs to the wrapper; typography stays on the input.
  //
  // Focus is drawn on the box for the same reason: on web the browser put its
  // default square outline around the inner text element, which sits inset
  // inside the rounded field and read as a stray box inside the input. The
  // field is the focusable surface, so the field carries the ring.
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<TextInput>(null);
  // The whole field is the control: a press anywhere in the rounded box
  // (its 16pt gutter, the icon, the empty space beside a short value) puts
  // the caret in the text, the way a native field behaves. Without this only
  // the text element itself was focusable, and the padding around it read as
  // dead surface.
  //
  // Scoped to web: there the DOM input is a small element inside the padded
  // box. On iOS/Android the TextInput already fills the wrapper, so the native
  // touch path is left exactly as it was.
  const focusInput = () => inputRef.current?.focus();
  const webFocus = Platform.OS === 'web'
    ? {
        onStartShouldSetResponder: () => true,
        onResponderRelease: focusInput,
      }
    : {};
  const field = (
    <View
      style={[styles.wrapper, {
        backgroundColor: theme.input,
        borderColor: focused && !error ? theme.ring : borderColor,
        borderWidth: focused ? 2 : 1,
      }, multiline && { height: multilineHeight ?? 110, alignItems: 'flex-start', paddingTop: spacing[2] },
      bare && {
        backgroundColor: 'transparent', borderRadius: 0, paddingHorizontal: 0,
        borderWidth: 0, borderBottomWidth: focused || error ? 2 : StyleSheet.hairlineWidth,
      }, style]}
      {...webFocus}
    >
      {icon ? <View style={styles.icon} pointerEvents="none">{icon}</View> : null}
      <TextInput
        {...props}
        ref={inputRef}
        style={[
          styles.input,
          { color: theme.text },
          inputStyle,
          // The web draws its own focus ring around this element; the wrapper
          // above is the visible focus state instead.
          { outlineStyle: 'none' } as object,
          locale === 'ta' ? { fontFamily: fontFamily.tamil } : null,
        ]}
        onFocus={(e) => { setFocused(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); props.onBlur?.(e); }}
        placeholder={placeholder}
        accessibilityLabel={accessibilityLabel}
        placeholderTextColor={placeholderTextColor ?? theme.textSecondary}
        // Caret and selection take the action hue in both platforms: the
        // browser's default blue is a colour that exists nowhere in the app.
        selectionColor={theme.primarySoft}
        cursorColor={theme.primary}
        selectionHandleColor={theme.primary}
        multiline={multiline}
      />
      {trailing}
    </View>
  );
  if (!label && !error && !helperText) return field;
  return (
    <View style={{ gap: spacing[1] }}>
      {label ? <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{translateLiteral(label)}</AppText> : null}
      {field}
      {error ? <AppText style={[typeScale.caption, { color: theme.error }]}>{translateLiteral(error)}</AppText>
        : helperText ? <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{translateLiteral(helperText)}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    minHeight: 48, borderRadius: radius.control, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing[3], gap: spacing[2],
  },
  icon: { alignItems: 'center', justifyContent: 'center' },
  // No lineHeight on the input itself: it mis-centres single-line text on Android.
  input: { flex: 1, minWidth: 0, height: '100%', fontFamily: typeScale.body.fontFamily, fontSize: typeScale.body.fontSize },
});
