// PostCard: a single post in a channel feed. Includes author, body, and a
// small footer with reactions + comment count.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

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
        padding: 14,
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
          <Text style={{ color: theme.primaryText, fontSize: 13, fontWeight: '700' }}>
            {authorName.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <Text style={{ color: theme.text, fontSize: 13, fontWeight: '700' }}>{authorName}</Text>
        <Text style={{ color: theme.textSecondary, fontSize: 11 }}>· {timeAgo(createdAt)}</Text>
      </View>
      <Text style={{ color: theme.text, fontSize: 14, lineHeight: 20 }}>{body}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {onLike ? (
          <Pressable
            onPress={onLike}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={isLiked ? 'Unlike' : t('community.like')}
          >
            <Text style={{ color: isLiked ? theme.error : theme.textSecondary, fontSize: 13, fontWeight: '700' }}>
              {isLiked ? '♥' : '♡'} {likeCount}
            </Text>
          </Pressable>
        ) : null}
        {onComment ? (
          <Pressable
            onPress={onComment}
            hitSlop={6}
            accessibilityRole="button"
            accessibilityLabel={t('community.comment')}
          >
            <Text style={{ color: theme.textSecondary, fontSize: 13, fontWeight: '700' }}>
              💬 {commentCount}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </Pressable>
  );
}
