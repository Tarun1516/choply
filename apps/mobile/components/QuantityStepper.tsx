// QuantityStepper: minus / value / plus cluster for integer quantities (servings,
// pantry items). Emits the new value on each press; respects min/max bounds.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface QuantityStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Suffix displayed next to the number (e.g. "servings"). */
  suffix?: string;
  /** Optional a11y label; defaults to "Quantity". */
  accessibilityLabel?: string;
}

export default function QuantityStepper({
  value,
  onChange,
  min = 0,
  max = 99,
  step = 1,
  suffix,
  accessibilityLabel,
}: QuantityStepperProps) {
  const theme = useTheme();
  const resolvedAccessibilityLabel = accessibilityLabel ?? t('pantry.quantity');
  const dec = () => onChange(Math.max(min, value - step));
  const inc = () => onChange(Math.min(max, value + step));
  const disabledDec = value <= min;
  const disabledInc = value >= max;

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: theme.surfaceMuted,
        borderRadius: 10,
        padding: 4,
        gap: 4,
        alignSelf: 'flex-start',
      }}
      accessibilityRole="adjustable"
      accessibilityLabel={resolvedAccessibilityLabel}
      accessibilityValue={{ min, max, now: value }}
    >
      <StepButton
        onPress={dec}
        disabled={disabledDec}
        accessibilityLabel={t('common.less')}
        symbol="-"
        theme={theme}
      />
      <View
        style={{
          minWidth: 56,
          alignItems: 'center',
          paddingHorizontal: 8,
        }}
      >
        <AppText style={{ color: theme.text, ...typeScale.titleMedium,}}>
          {value}
          {suffix ? <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}> {suffix}</AppText> : null}
        </AppText>
      </View>
      <StepButton
        onPress={inc}
        disabled={disabledInc}
        accessibilityLabel={t('common.more')}
        symbol="+"
        theme={theme}
      />
    </View>
  );
}

function StepButton({
  onPress,
  disabled,
  accessibilityLabel,
  symbol,
  theme,
}: {
  onPress: () => void;
  disabled: boolean;
  accessibilityLabel: string;
  symbol: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={{
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.surface,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Icon name={symbol === '+' ? 'plus' : 'minus'} size={17} color={theme.text} />
    </Pressable>
  );
}
