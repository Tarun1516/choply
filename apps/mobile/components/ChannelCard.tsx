// ChannelCard: a community/recipe-sharing channel. Avatar, name, member count,
// and a CTA to enter the channel.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface ChannelCardProps {
  id: string;
  name: string;
  description?: string;
  memberCount?: number;
  postCount?: number;
  emoji?: string;
  isPrivate?: boolean;
  onPress?: () => void;
  onJoin?: () => void;
}

export default function ChannelCard({
  name,
  description,
  memberCount,
  postCount,
  emoji = '🍽️',
  isPrivate = false,
  onPress,
  onJoin,
}: ChannelCardProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={memberCount ? `${name}, ${t('community.members', { count: memberCount })}` : name}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        backgroundColor: theme.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>
            {name}
          </Text>
          {isPrivate ? (
            <Text style={{ color: theme.textSecondary, fontSize: 12 }}>🔒</Text>
          ) : null}
        </View>
        {description ? (
          <Text style={{ color: theme.textSecondary, fontSize: 12 }} numberOfLines={1}>
            {description}
          </Text>
        ) : null}
        <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 2 }}>
          {t('community.members', { count: memberCount ?? 0 })}
          {postCount !== undefined ? ` · ${postCount} posts` : ''}
        </Text>
      </View>
      {onJoin ? (
        <Pressable
          onPress={onJoin}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${t('community.join')} ${name}`}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 8,
            backgroundColor: theme.primary,
          }}
        >
          <Text style={{ color: theme.onPrimary, fontWeight: '700', fontSize: 12 }}>{t('community.join')}</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}
