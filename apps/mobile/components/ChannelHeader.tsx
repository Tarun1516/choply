// ChannelHeader: header strip for a channel screen. Shows channel name,
// member count, and an action button (settings/join/leave).
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';

export interface ChannelHeaderProps {
  name: string;
  description?: string;
  memberCount?: number;
  isMember?: boolean;
  icon?: IconName;
  onActionPress?: () => void;
  actionLabel?: string;
}

export default function ChannelHeader({
  name,
  description,
  memberCount,
  isMember = false,
  icon = 'utensils-crossed',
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
          borderRadius: 10,
          backgroundColor: theme.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={24} color={theme.primaryText} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, ...typeScale.titleMedium,}} numberOfLines={1}>
          {name}
        </AppText>
        {description ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }} numberOfLines={1}>
            {description}
          </AppText>
        ) : null}
        {memberCount !== undefined ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
            {t('community.members', { count: memberCount ?? 0 })}
          </AppText>
        ) : null}
      </View>
      {onActionPress ? (
        <Pressable
          onPress={onActionPress}
          accessibilityRole="button"
          accessibilityLabel={label}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 999,
            backgroundColor: isMember ? theme.surfaceMuted : theme.primary,
            borderWidth: 1,
            borderColor: isMember ? theme.border : theme.primary,
          }}
        >
          <AppText
            style={{
              // A filled plate always carries white; the muted "Leave" plate
              // keeps body ink.
              color: isMember ? theme.text : theme.onFilled,
              ...typeScale.captionStrong,}}
          >
            {label}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}
