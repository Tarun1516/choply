// WorkspaceCard: a card showing a workspace the user can switch to. Shows the
// workspace name, member count, and the user's role.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon, { type IconName } from '@/components/Icon';
import AppText from '@/components/AppText';
// MemberRow was removed (unused component, P2 cleanup) but it owned this
// type, which WorkspaceCard consumes. Kept here now that it is the only user.
/** A workspace member's role, as the API returns it. */
export type MemberRole = 'owner' | 'admin' | 'editor' | 'member';

export interface WorkspaceCardProps {
  id: string;
  name: string;
  memberCount?: number;
  channelCount?: number;
  userRole?: MemberRole;
  icon?: IconName;
  isActive?: boolean;
  onPress?: () => void;
}

export default function WorkspaceCard({
  name,
  memberCount,
  channelCount,
  userRole,
  icon = 'house',
  isActive = false,
  onPress,
}: WorkspaceCardProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Workspace ${name}${isActive ? ', active' : ''}`}
      accessibilityState={{ selected: isActive }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 16,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: isActive ? theme.primary : theme.border,
        backgroundColor: isActive ? theme.primarySoft : theme.surface,
      }}
    >
      <View
        style={{
          width: 44,
          height: 44,
          borderRadius: 12,
          backgroundColor: theme.surfaceMuted,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name={icon} size={22} color={theme.primaryText} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText style={{ color: theme.text, ...typeScale.titleMedium,}} numberOfLines={1}>
          {name}
        </AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>
          {t('community.members', { count: memberCount ?? 0 })}
          {channelCount !== undefined ? ` · ${channelCount} ${t('community.channels')}` : ''}
        </AppText>
        {userRole ? (
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption,marginTop: 4 }}>
            You: {userRole}
          </AppText>
        ) : null}
      </View>
      {isActive ? (
        <Icon name="check" size={16} color={theme.primary} />
      ) : null}
    </Pressable>
  );
}
