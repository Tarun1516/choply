// Input: labeled text input with themed styling, error state, optional leading
// icon and clear action. Uses theme.surfaceMuted for the fill, theme.border for
// the resting border, and theme.error for invalid state (docs/11 §6.4).
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Pressable, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { radius, typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { SYSTEM_FONT } from '@/lib/theme/fonts';
import Icon from './Icon';
import AppText from '@/components/AppText';

export interface InputProps {
  label: string;
  value: string;
  onChangeText: (next: string) => void;
  placeholder?: string;
  error?: string | null;
  helperText?: string;
  secureTextEntry?: boolean;
  multiline?: boolean;
  numberOfLines?: number;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  keyboardType?: 'default' | 'email-address' | 'numeric' | 'decimal-pad' | 'phone-pad' | 'url';
  editable?: boolean;
  leadingIcon?: ReactNode;
  onBlur?: () => void;
  onFocus?: () => void;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export default function Input({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  helperText,
  secureTextEntry,
  multiline,
  numberOfLines,
  autoCapitalize,
  keyboardType,
  editable = true,
  leadingIcon,
  onBlur,
  onFocus,
  style,
  inputStyle,
  accessibilityLabel,
  testID,
}: InputProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const styles = makeStyles(theme, focused, Boolean(error), Boolean(!editable), Boolean(multiline));
  return (
    <View style={[styles.wrap, style]}>
      <AppText style={styles.label}>{label}</AppText>
      <View style={styles.field}>
        {leadingIcon ? <View style={styles.leading}>{leadingIcon}</View> : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.textSecondary}
          secureTextEntry={secureTextEntry}
          multiline={multiline}
          numberOfLines={numberOfLines}
          autoCapitalize={autoCapitalize}
          keyboardType={keyboardType}
          editable={editable}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          style={[styles.input, inputStyle]}
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityState={{ disabled: !editable }}
          testID={testID}
        />
        {editable && value.length > 0 ? (
          <Pressable
            onPress={() => onChangeText('')}
            hitSlop={8}
            style={styles.clear}
            accessibilityRole="button"
            accessibilityLabel="Clear"
          >
            <Icon name="x" size={16} color={theme.textSecondary} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <View style={styles.messageRow}>
          <Icon name="octagon-alert" size={12} color={theme.error} />
          <AppText style={styles.error}>{error}</AppText>
        </View>
      ) : helperText ? (
        <AppText style={styles.helper}>{helperText}</AppText>
      ) : null}
    </View>
  );
}

function makeStyles(
  theme: ReturnType<typeof useTheme>,
  focused: boolean,
  hasError: boolean,
  disabled: boolean,
  multiline: boolean,
) {
  const borderColor = hasError ? theme.error : focused ? theme.primary : theme.border;
  return {
    wrap: { gap: 4 },
    label: { ...typeScale.captionStrong, color: theme.textSecondary },
    field: {
      flexDirection: 'row' as const,
      alignItems: multiline ? ('flex-start' as const) : ('center' as const),
      borderWidth: focused || hasError ? 1.5 : 1,
      borderColor,
      borderRadius: radius.sm,
      paddingHorizontal: 12,
      paddingVertical: multiline ? 10 : 0,
      backgroundColor: theme.surfaceMuted,
      ...(multiline ? { minHeight: 96 } : { height: 48 }),
      opacity: disabled ? 0.6 : 1,
    },
    leading: { marginEnd: 8 },
    input: {
      ...typeScale.bodyL,
      fontFamily: SYSTEM_FONT,
      flex: 1,
      color: theme.text,
      paddingVertical: 0,
      alignSelf: 'stretch' as const,
      ...(multiline
        ? { minHeight: 76, textAlignVertical: 'top' as const }
        : { textAlignVertical: 'center' as const }),
    },
    clear: { marginStart: 8 },
    messageRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4 },
    error: { ...typeScale.captionStrong, color: theme.error, flexShrink: 1 },
    helper: { ...typeScale.caption, color: theme.textSecondary },
  };
}
