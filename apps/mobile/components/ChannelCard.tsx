// ChannelCard: a community/recipe-sharing channel. Avatar, name, member count,
// and a CTA to enter the channel.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

export interface ChannelCardProps {
  id: string;
  name: string;
  description?: string;
  memberCount?: number;
  postCount?: number;
  icon?: IconName;
  isPrivate?: boolean;
  onPress?: () => void;
  onJoin?: () => void;
}

export default function ChannelCard({
  name,
  description,
  memberCount,
  postCount,
  icon = 'utensils-crossed',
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
          borderRadius: 10,
          backgroundColor: theme.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={24} color={theme.primaryText} />
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText style={{ color: theme.text, ...typeScale.titleMedium,}} numberOfLines={1}>
            {name}
          </AppText>
          {isPrivate ? (
            <Icon name="lock" size={16} color={theme.textSecondary} />
          ) : null}
        </View>
        {description ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }} numberOfLines={1}>
            {description}
          </AppText>
        ) : null}
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption,marginTop: 4 }}>
          {t('community.members', { count: memberCount ?? 0 })}
          {postCount !== undefined ? ` · ${postCount} posts` : ''}
        </AppText>
      </View>
      {onJoin ? (
        <Pressable
          onPress={onJoin}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${t('community.join')} ${name}`}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 999,
            backgroundColor: theme.primary,
          }}
        >
          <AppText style={{ color: theme.onFilled, ...typeScale.captionStrong }}>{t('community.join')}</AppText>
        </Pressable>
      ) : null}
    </Pressable>
  );
}
