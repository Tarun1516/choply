// CommentItem: a single comment with author, body, time, and an optional
// reply action.
import { Pressable, Text, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { t } from '@/lib/i18n';

export interface CommentItemProps {
  id: string;
  authorName: string;
  body: string;
  createdAt: string;
  likeCount?: number;
  isLiked?: boolean;
  isOwn?: boolean;
  onLike?: () => void;
  onReply?: () => void;
  onDelete?: () => void;
}

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export default function CommentItem({
  authorName,
  body,
  createdAt,
  likeCount = 0,
  isLiked = false,
  isOwn = false,
  onLike,
  onReply,
  onDelete,
}: CommentItemProps) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 8,
      }}
      accessibilityLabel={`Comment by ${authorName}`}
    >
      <View
        style={{
          width: 28,
          height: 28,
          borderRadius: 14,
          backgroundColor: theme.primarySoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: theme.primaryText, fontSize: 11, fontWeight: '700' }}>
          {authorName.slice(0, 1).toUpperCase()}
        </Text>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>{authorName}</Text>
          <Text style={{ color: theme.textSecondary, fontSize: 11 }}>· {timeAgo(createdAt)}</Text>
        </View>
        <Text style={{ color: theme.text, fontSize: 14, lineHeight: 18 }}>{body}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {onLike ? (
            <Pressable onPress={onLike} hitSlop={6} accessibilityRole="button">
              <Text
                style={{
                  color: isLiked ? theme.error : theme.textSecondary,
                  fontSize: 11,
                  fontWeight: '700',
                }}
              >
                {isLiked ? '♥' : '♡'} {likeCount}
              </Text>
            </Pressable>
          ) : null}
          {onReply ? (
            <Pressable onPress={onReply} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: theme.textSecondary, fontSize: 11, fontWeight: '700' }}>{t('community.comment')}</Text>
            </Pressable>
          ) : null}
          {isOwn && onDelete ? (
            <Pressable onPress={onDelete} hitSlop={6} accessibilityRole="button">
              <Text style={{ color: theme.error, fontSize: 11, fontWeight: '700' }}>{t('common.delete')}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
