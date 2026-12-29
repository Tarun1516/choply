// StepRenderer: a single recipe step. Shows the step number, instruction
// text, optional duration, and an optional start-timer affordance.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import Icon from '@/components/Icon';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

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
        borderRadius: 0,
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
          borderRadius: 0,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isCompleted ? theme.success : theme.surfaceMuted,
          borderWidth: 1,
          borderColor: isCompleted ? theme.success : theme.border,
        }}
      >
        {isCompleted ? (
          <Icon name="check" size={16} color={theme.onInverseSurface} />
        ) : (
          <AppText style={{ color: theme.text, ...typeScale.captionStrong }}>{index + 1}</AppText>
        )}
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <AppText
          style={{
            color: theme.text,
            ...typeScale.body,textDecorationLine: isCompleted ? 'line-through' : 'none',
          }}
        >
          {instruction}
        </AppText>
        {durationMinutes ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Icon name="clock" size={16} color={theme.textSecondary} />
            <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{durationMinutes} {t('recipe.minShortLabel')}</AppText>
            {onStartTimer ? (
              <Pressable
                onPress={onStartTimer}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={t('partner.startTimer')}
              >
                <AppText style={{ color: theme.primaryText, ...typeScale.captionStrong,}}>{t('partner.startTimer')}</AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}
