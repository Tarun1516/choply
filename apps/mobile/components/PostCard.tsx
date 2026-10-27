// PostCard: a single post in a channel feed. Includes author, body, and a
// small footer with reactions + comment count.
import { Pressable, View } from 'react-native';
import { typeScale } from '@choply/config';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';
import Icon from '@/components/Icon';
import AppText from '@/components/AppText';

export interface PostCardProps {
  id: string;
  authorName: string;
  authorAvatar?: string;
  body: string;
  createdAt: string;
  likeCount?: number;
  commentCount?: number;
  isLiked?: boolean;
  onPress?: () => void;
  onLike?: () => void;
  onComment?: () => void;
}

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export default function PostCard({
  authorName,
  body,
  createdAt,
  likeCount = 0,
  commentCount = 0,
  isLiked = false,
  onPress,
  onLike,
  onComment,
}: PostCardProps) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Post by ${authorName}`}
      style={{
        backgroundColor: theme.surface,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.border,
        padding: 16,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: theme.primarySoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AppText style={{ color: theme.primaryText, ...typeScale.bodyStrong,}}>
            {authorName.slice(0, 1).toUpperCase()}
          </AppText>
        </View>
        <AppText style={{ color: theme.text, ...typeScale.bodyStrong,}}>{authorName}</AppText>
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>· {timeAgo(createdAt)}</AppText>
      </View>
      <AppText style={{ color: theme.text, ...typeScale.body,lineHeight: 20 }}>{body}</AppText>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        {onLike ? (
          <Pressable
            onPress={onLike}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={isLiked ? 'Unlike' : t('community.like')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Icon name="heart" size={16} color={isLiked ? theme.error : theme.textSecondary} filled={isLiked} />
            <AppText style={{ color: isLiked ? theme.error : theme.textSecondary, ...typeScale.bodyStrong,}}>
              {likeCount}
            </AppText>
          </Pressable>
        ) : null}
        {onComment ? (
          <Pressable
            onPress={onComment}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('community.comment')}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="message-circle" size={16} color={theme.textSecondary} />
              <AppText style={{ color: theme.textSecondary, ...typeScale.bodyStrong,}}>
                {commentCount}
              </AppText>
            </View>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}
