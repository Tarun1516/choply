// StepRenderer: a single recipe step. Shows the step number, instruction
// text, optional duration, and an optional start-timer affordance.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface StepRendererProps {
  index: number;
  instruction: string;
  durationMinutes?: number;
  isCompleted?: boolean;
  onToggleComplete?: () => void;
  onStartTimer?: () => void;
}

export default function StepRenderer({
  index,
  instruction,
  durationMinutes,
  isCompleted = false,
  onToggleComplete,
  onStartTimer,
}: StepRendererProps) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 12,
        padding: 12,
        borderRadius: 12,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
      }}
      accessibilityLabel={`Step ${index + 1}: ${instruction}`}
    >
      <Pressable
        onPress={onToggleComplete}
        hitSlop={6}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: isCompleted }}
        accessibilityLabel={`Mark step ${index + 1} as complete`}
        style={{
          width: 28,
          height: 28,
          borderRadius: 14,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isCompleted ? theme.success : theme.surfaceMuted,
          borderWidth: 1,
          borderColor: isCompleted ? theme.success : theme.border,
        }}
      >
        {isCompleted ? (
          <Text style={{ color: theme.onPrimary, fontWeight: '700' }}>✓</Text>
        ) : (
          <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>{index + 1}</Text>
        )}
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <Text
          style={{
            color: theme.text,
            fontSize: 14,
            lineHeight: 20,
            textDecorationLine: isCompleted ? 'line-through' : 'none',
          }}
        >
          {instruction}
        </Text>
        {durationMinutes ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>⏱ {durationMinutes} {t('recipe.minShortLabel')}</Text>
            {onStartTimer ? (
              <Pressable
                onPress={onStartTimer}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t('partner.startTimer')}
              >
                <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '700' }}>{t('partner.startTimer')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
