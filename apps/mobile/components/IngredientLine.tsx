// IngredientLine: a recipe ingredient row with a checkbox for "got it",
// quantity, unit, and notes.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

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
        gap: 12,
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
            borderRadius: 0,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: isChecked ? theme.success : theme.border,
            backgroundColor: isChecked ? theme.success : 'transparent',
          }}
        >
          {isChecked ? (
            <Icon name="check" size={16} color={theme.onInverseSurface} />
          ) : null}
        </Pressable>
      ) : null}
      <AppText
        style={{
          color: theme.text,
          ...typeScale.body,
          minWidth: 60,
        }}
      >
        {formatQty(quantity)} {unit}
      </AppText>
      <AppText
        style={{
          color: theme.text,
          ...typeScale.body,flex: 1,
          textDecorationLine: isChecked ? 'line-through' : 'none',
        }}
      >
        {name}
        {note ? <AppText style={{ color: theme.textSecondary }}> ({note})</AppText> : null}
      </AppText>
    </View>
  );
}
