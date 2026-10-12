// Input: labeled text input with themed styling, error state, and optional
// helper text. Uses theme.surfaceMuted for the fill, theme.border for the
// resting border, and theme.error for invalid state.
import { useState } from 'react';
import { Text, TextInput, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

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
  keyboardType?: 'default' | 'email-address' | 'numeric' | 'decimal-pad' | 'phone-pad';
  editable?: boolean;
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
  onBlur,
  onFocus,
  style,
  inputStyle,
  accessibilityLabel,
  testID,
}: InputProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const styles = makeStyles(theme, focused, Boolean(error), Boolean(!editable));
  return (
    <View style={[styles.wrap, style]}>
      <Text style={styles.label}>{label}</Text>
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
        style={[styles.input, multiline ? styles.multiline : null, inputStyle]}
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: !editable }}
        testID={testID}
      />
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : helperText ? (
        <Text style={styles.helper}>{helperText}</Text>
      ) : null}
    </View>
  );
}

function makeStyles(theme: ReturnType<typeof useTheme>, focused: boolean, hasError: boolean, disabled: boolean) {
  const borderColor = hasError ? theme.error : focused ? theme.primary : theme.border;
  return {
    wrap: { gap: 6 },
    label: { color: theme.textSecondary, fontSize: 13, fontWeight: '600' as const },
    input: {
      borderWidth: 1,
      borderColor,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      backgroundColor: theme.surfaceMuted,
      color: theme.text,
      fontSize: 15,
      minHeight: 44,
      opacity: disabled ? 0.6 : 1,
    },
    multiline: { minHeight: 96, textAlignVertical: 'top' as const },
    error: { color: theme.error, fontSize: 12, fontWeight: '600' as const },
    helper: { color: theme.textSecondary, fontSize: 12 },
  };
}
