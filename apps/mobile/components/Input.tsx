import React from 'react';
import { View, TextInput, StyleSheet, type TextInputProps } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from './AppText';

interface InputProps extends TextInputProps {
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
  /** Legacy form props (restored screens) — render a labelled field with
   *  optional error/helper captions. */
  label?: string;
  error?: string;
  helperText?: string;
  /** Legacy multiline affordance: grows the field (old screens used tall inputs). */
  multilineHeight?: number;
}

export default function Input({
  icon, trailing, style, placeholderTextColor, label, error, helperText, multiline, multilineHeight, ...props
}: InputProps) {
  const theme = useTheme();
  const borderColor = error ? theme.error : theme.border;
  // `style` lands on the BOX, not on the text.
  //
  // It used to go to the inner TextInput, so `style={{ flex: 1 }}` — which is
  // how every side-by-side field row asks for an equal column — sized the text
  // inside an auto-width box instead of the box itself. Three fields then grew
  // to their placeholder width and ran off the right edge of every phone.
  // Layout belongs to the wrapper; typography stays on the input.
  const field = (
    <View style={[styles.wrapper, { backgroundColor: theme.surfaceMuted, borderColor }, multiline && { height: multilineHeight ?? 110, alignItems: 'flex-start', paddingTop: spacing[2] }, style]}>
      {icon ? <View style={styles.icon}>{icon}</View> : null}
      <TextInput
        style={[styles.input, { color: theme.text }]}
        placeholderTextColor={placeholderTextColor ?? theme.textSecondary}
        multiline={multiline}
        {...props}
      />
      {trailing}
    </View>
  );
  if (!label && !error && !helperText) return field;
  return (
    <View style={{ gap: spacing[1] }}>
      {label ? <AppText style={[typeScale.captionStrong, { color: theme.textSecondary }]}>{label}</AppText> : null}
      {field}
      {error ? <AppText style={[typeScale.caption, { color: theme.error }]}>{error}</AppText>
        : helperText ? <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>{helperText}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    height: 48, borderRadius: radius.control, borderWidth: 1,
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: spacing[3], gap: spacing[2],
  },
  icon: { alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, height: '100%', ...typeScale.body },
});