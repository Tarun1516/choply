// CommentItem: a single comment with author, body, time, and an optional
// reply action.
import { Pressable, View } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { useTheme } from '@/lib/theme/ThemeProvider';
import Icon from '@/components/Icon';
import { t } from '@/lib/i18n';
import AppText from '@/components/AppText';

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
        <AppText style={{ color: theme.primaryText, ...typeScale.overline,}}>
          {authorName.slice(0, 1).toUpperCase()}
        </AppText>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <AppText style={{ color: theme.text, ...typeScale.captionStrong,}}>{authorName}</AppText>
          <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>· {timeAgo(createdAt)}</AppText>
        </View>
        <AppText style={{ color: theme.text, ...typeScale.body,lineHeight: 18 }}>{body}</AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          {onLike ? (
            <Pressable onPress={onLike} hitSlop={6} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="heart" size={16} color={isLiked ? theme.error : theme.textSecondary} filled={isLiked} />
              <AppText
                style={{
                  color: isLiked ? theme.error : theme.textSecondary,
                  ...typeScale.overline,
                }}
              >
                {likeCount}
              </AppText>
            </Pressable>
          ) : null}
          {onReply ? (
            <Pressable onPress={onReply} hitSlop={6} accessibilityRole="button">
              <AppText style={{ color: theme.textSecondary, ...typeScale.overline,}}>{t('community.comment')}</AppText>
            </Pressable>
          ) : null}
          {isOwn && onDelete ? (
            <Pressable onPress={onDelete} hitSlop={6} accessibilityRole="button">
              <AppText style={{ color: theme.error, ...typeScale.overline,}}>{t('common.delete')}</AppText>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
