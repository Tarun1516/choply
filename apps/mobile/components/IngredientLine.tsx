// IngredientLine: a recipe ingredient row with a checkbox for "got it",
// quantity, unit, and notes.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export interface IngredientLineProps {
  name: string;
  quantity: number;
  unit: string;
  note?: string;
  isChecked?: boolean;
  onToggle?: () => void;
}

function formatQty(q: number): string {
  if (Number.isInteger(q)) return String(q);
  return q.toFixed(2).replace(/\.?0+$/, '');
}

export default function IngredientLine({
  name,
  quantity,
  unit,
  note,
  isChecked = false,
  onToggle,
}: IngredientLineProps) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 8,
      }}
      accessibilityLabel={`${formatQty(quantity)} ${unit} ${name}${note ? `, ${note}` : ''}`}
    >
      {onToggle ? (
        <Pressable
          onPress={onToggle}
          hitSlop={6}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isChecked }}
          accessibilityLabel={`Mark ${name} as gathered`}
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: isChecked ? theme.success : theme.border,
            backgroundColor: isChecked ? theme.success : 'transparent',
          }}
        >
          {isChecked ? (
            <Text style={{ color: theme.onPrimary, fontSize: 14, fontWeight: '700' }}>✓</Text>
          ) : null}
        </Pressable>
      ) : null}
      <Text
        style={{
          color: theme.text,
          fontSize: 14,
          fontWeight: '600',
          minWidth: 60,
        }}
      >
        {formatQty(quantity)} {unit}
      </Text>
      <Text
        style={{
          color: theme.text,
          fontSize: 14,
          flex: 1,
          textDecorationLine: isChecked ? 'line-through' : 'none',
        }}
      >
        {name}
        {note ? <Text style={{ color: theme.textSecondary }}> ({note})</Text> : null}
      </Text>
    </View>
  );
}
