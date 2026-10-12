// ChannelHeader: header strip for a channel screen. Shows channel name,
// member count, and an action button (settings/join/leave).
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface ChannelHeaderProps {
  name: string;
  description?: string;
  memberCount?: number;
  isMember?: boolean;
  emoji?: string;
  onActionPress?: () => void;
  actionLabel?: string;
}

export default function ChannelHeader({
  name,
  description,
  memberCount,
  isMember = false,
  emoji = '🍽️',
  onActionPress,
  actionLabel,
}: ChannelHeaderProps) {
  const theme = useTheme();
  const label = actionLabel ?? (isMember ? t('community.leave') : t('community.join'));
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 12,
        backgroundColor: theme.surface,
        borderBottomWidth: 1,
        borderBottomColor: theme.border,
      }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: 12,
          backgroundColor: theme.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 24 }}>{emoji}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 16, fontWeight: '700' }} numberOfLines={1}>
          {name}
        </Text>
        {description ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>
            {description}
          </Text>
        ) : null}
        {memberCount !== undefined ? (
          <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
            {t('community.members', { count: memberCount ?? 0 })}
          </Text>
        ) : null}
      </View>
      {onActionPress ? (
        <Pressable
          onPress={onActionPress}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: isMember ? theme.surfaceMuted : theme.primary,
            borderWidth: 1,
            borderColor: isMember ? theme.border : theme.primary,
          }}
        >
          <Text
            style={{
              color: isMember ? theme.text : theme.onPrimary,
              fontWeight: '700',
              fontSize: 12,
            }}
          >
            {label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
