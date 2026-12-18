// CreatorCard (FR-12.5): presentational row for the top-creators directory.
// Avatar (image or initials fallback), display name, localized badge chips,
// cooked-times line, and a Follow/Following toggle — the parent owns the
// optimistic follow state and passes it in via `creator.isFollowing`.
// Tap → profile (parent's onPress).
//
// Presentation: Slack's people directory. A row, not a card: avatar, name and
// one caption line, then the follow control. Rows are separated by a hairline
// (the list draws it), so the directory reads as one roster.
import { View, Image, StyleSheet } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { creatorBadgeLabel, type CreatorBadge, type CreatorSummary } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';

export interface CreatorCardProps {
  creator: CreatorSummary;
  /** Follow request in flight for this creator — disables the toggle. */
  followBusy?: boolean;
  onPress: () => void;
  onToggleFollow: () => void;
}

export function CreatorBadges({ badges }: { badges: CreatorBadge[] }) {
  const theme = useTheme();
  if (badges.length === 0) return null;
  return (
    <View style={styles.badgeRow}>
      {badges.map((b) => (
        <View
          key={b.id}
          style={[styles.badge, { backgroundColor: theme.surfaceMuted }]}
        >
          <AppText style={[typeScale.overline, { color: theme.textSecondary }]}>{creatorBadgeLabel(b)}</AppText>
        </View>
      ))}
    </View>
  );
}

export default function CreatorCard({ creator, followBusy = false, onPress, onToggleFollow }: CreatorCardProps) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={`${creator.displayName} — ${t('community.viewProfile')}`}
      style={styles.row}
    >
      {creator.avatarUrl ? (
        <Image
          source={{ uri: creator.avatarUrl }}
          accessibilityLabel={creator.displayName}
          style={styles.avatar}
        />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: theme.primarySoft }]}>
          <AppText style={[typeScale.subtitle, { color: theme.primaryText }]}>
            {creator.displayName.slice(0, 1).toUpperCase() || '?'}
          </AppText>
        </View>
      )}

      <View style={styles.body}>
        <AppText variant="captionStrong" numberOfLines={1}>{creator.displayName}</AppText>
        <View style={styles.metaLine}>
          <CreatorBadges badges={creator.badges} />
          <AppText style={[typeScale.caption, { color: theme.textSecondary }]} numberOfLines={1}>
            {t('community.cookedTimes', { count: creator.cookedCount })}
          </AppText>
        </View>
      </View>

      {/* Follow is a quiet outline, never a filled plate per row: a roster of
          filled buttons would outrank every name on it. */}
      <MotionPressable
        onPress={() => { haptics.selection(); onToggleFollow(); }}
        disabled={followBusy}
        accessibilityRole="button"
        accessibilityState={{ selected: creator.isFollowing, disabled: followBusy }}
        accessibilityLabel={creator.isFollowing ? t('community.following') : t('community.follow')}
        style={[
          styles.follow,
          creator.isFollowing
            ? { borderColor: 'transparent' }
            : { borderColor: theme.border },
        ]}
      >
        <Icon name={creator.isFollowing ? 'check' : 'plus'} size={14} color={creator.isFollowing ? theme.textSecondary : theme.text} />
        <AppText style={[typeScale.captionStrong, { color: creator.isFollowing ? theme.textSecondary : theme.text }]}>
          {creator.isFollowing ? t('community.following') : t('community.follow')}
        </AppText>
      </MotionPressable>
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[2], paddingVertical: spacing[2], minHeight: 56,
  },
  avatar: { width: 40, height: 40, borderRadius: radius.pill },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 2 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], flexWrap: 'wrap' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  badge: { paddingHorizontal: spacing[2], paddingVertical: 1, borderRadius: radius.control },
  follow: {
    flexDirection: 'row', alignItems: 'center', gap: 2,
    minHeight: 32, paddingHorizontal: spacing[2], borderRadius: radius.control, borderWidth: 1,
  },
});
