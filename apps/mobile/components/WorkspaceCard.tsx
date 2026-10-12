// WorkspaceCard: a card showing a workspace the user can switch to. Shows the
// workspace name, member count, and the user's role.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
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
  emoji?: string;
  isActive?: boolean;
  onPress?: () => void;
}

export default function WorkspaceCard({
  name,
  memberCount,
  channelCount,
  userRole,
  emoji = '🏠',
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
        padding: 14,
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
        <Text style={{ fontSize: 22 }}>{emoji}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>
          {name}
        </Text>
        <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
          {t('community.members', { count: memberCount ?? 0 })}
          {channelCount !== undefined ? ` · ${channelCount} ${t('community.channels')}` : ''}
        </Text>
        {userRole ? (
          <Text style={{ color: theme.textSecondary, fontSize: 11, marginTop: 2 }}>
            You: {userRole}
          </Text>
        ) : null}
      </View>
      {isActive ? (
        <Text style={{ color: theme.primary, fontWeight: '700' }}>✓</Text>
      ) : null}
    </Pressable>
  );
}
