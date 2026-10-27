// AgentCard: a card showing an AI agent (name, description, run state).
import { Pressable, View } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export type AgentState = 'idle' | 'running' | 'paused' | 'error';

export interface AgentCardProps {
  id: string;
  name: string;
  description?: string;
  state: AgentState;
  lastRunAt?: string;
  onPress?: () => void;
  onToggle?: () => void;
}

const STATE_COLORS: Record<AgentState, string> = {
  idle: 'success',
  running: 'primary',
  paused: 'warning',
  error: 'error',
};

export default function AgentCard({
  name,
  description,
  state,
  lastRunAt,
  onPress,
  onToggle,
}: AgentCardProps) {
  const theme = useTheme();
  const dotKey = STATE_COLORS[state] as keyof typeof theme;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Agent ${name}, ${state}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 16,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
        backgroundColor: theme.surface,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          backgroundColor: theme.aiSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="bot" size={20} color={theme.ai} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}} numberOfLines={1}>
            {name}
          </AppText>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: theme[dotKey] as string,
            }}
          />
        </View>
        {description ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }} numberOfLines={2}>
            {description}
          </AppText>
        ) : null}
        {lastRunAt ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption,marginTop: 4 }}>
            {t('recipe.lastCooked', { date: lastRunAt })}
          </AppText>
        ) : null}
      </View>
      {onToggle ? (
        <Pressable
          onPress={onToggle}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={state === 'paused' ? `Resume ${name}` : `Pause ${name}`}
        >
          <Icon name={state === 'paused' ? 'play' : 'pause'} size={16} color={theme.textSecondary} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}
