// CreatorCard (FR-12.5): presentational list card for the top-creators
// directory. Avatar (image or initials fallback), display name, localized
// badge chips, cooked-times line, and a Follow/Following toggle button —
// the parent owns the optimistic follow state and passes it in via
// `creator.isFollowing`. Tap → profile (parent's onPress).
//
// Presentation — "Paper & Ink". The card is a quiet plate: the portrait or the
// initials disc leads, the name is the only serif line, badges are hairlines.
// Follow is a rule rather than a fill — with a list of creators, a filled plate
// per row would be a wall of ink pretending to be a hierarchy.
import { View, Image, StyleSheet } from 'react-native';
import { typeScale } from '@/lib/theme/type';
import { creatorBadgeLabel, type CreatorBadge, type CreatorSummary } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import Button from '@/components/Button';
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
          style={[styles.badge, { backgroundColor: theme.surface, borderColor: theme.border }]}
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
      style={[
        styles.card,
        { backgroundColor: theme.surface, borderColor: theme.border },
        elevation(1, theme, theme.mode),
      ]}
    >
      {creator.avatarUrl ? (
        <Image
          source={{ uri: creator.avatarUrl }}
          accessibilityLabel={creator.displayName}
          style={styles.avatar}
        />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback, { backgroundColor: theme.surfaceMuted }]}>
          <AppText style={[typeScale.subtitle, { color: theme.text }]}>
            {creator.displayName.slice(0, 1).toUpperCase() || '?'}
          </AppText>
        </View>
      )}

      <View style={styles.body}>
        <AppText variant="titleMedium" numberOfLines={1}>{creator.displayName}</AppText>
        <CreatorBadges badges={creator.badges} />
        <AppText style={[typeScale.caption, { color: theme.textSecondary }]}>
          {t('community.cookedTimes', { count: creator.cookedCount })}
        </AppText>
      </View>

      <Button
        label={creator.isFollowing ? t('community.following') : t('community.follow')}
        variant={creator.isFollowing ? 'quiet' : 'support'}
        small
        disabled={followBusy}
        onPress={onToggleFollow}
      />
    </MotionPressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    paddingHorizontal: spacing[4], paddingVertical: spacing[3],
    borderRadius: radius.card, borderWidth: 1, minHeight: 84,
  },
  avatar: { width: 48, height: 48, borderRadius: radius.pill },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: spacing[1] },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
  badge: { paddingHorizontal: spacing[2], paddingVertical: 2, borderRadius: radius.control, borderWidth: 1 },
});
