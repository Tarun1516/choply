// AgentCard: a card showing an AI agent (name, description, run state).
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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
        padding: 14,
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
        <Text style={{ fontSize: 18 }}>🤖</Text>
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>
            {name}
          </Text>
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
          <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={2}>
            {description}
          </Text>
        ) : null}
        {lastRunAt ? (
          <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 2 }}>
            {t('recipe.lastCooked', { date: lastRunAt })}
          </Text>
        ) : null}
      </View>
      {onToggle ? (
        <Pressable
          onPress={onToggle}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={state === 'paused' ? `Resume ${name}` : `Pause ${name}`}
        >
          <Text style={{ color: theme.textSecondary, fontSize: 16, fontWeight: '700' }}>
            {state === 'paused' ? '▶' : '⏸'}
          </Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}
