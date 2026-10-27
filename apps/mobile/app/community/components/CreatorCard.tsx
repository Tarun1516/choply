// CreatorCard (FR-12.5): presentational list card for the top-creators
// directory. Avatar (image or initials fallback), display name, localized
// badge chips, cooked-times line, and a Follow/Following toggle button —
// the parent owns the optimistic follow state and passes it in via
// `creator.isFollowing`. Tap → profile (parent's onPress).
import { Pressable, View, Image } from 'react-native';
import { typeScale } from '@choply/config';
import { creatorBadgeLabel, type CreatorBadge, type CreatorSummary } from '@/lib/communityApi';
import { t } from '@/lib/i18n';
import { useTheme } from '@/lib/theme/ThemeProvider';
import AppText from '@/components/AppText';

export interface CreatorCardProps {
  creator: CreatorSummary;
  /** Follow request in flight for this creator — disables the toggle. */
  followBusy?: boolean;
  onPress: () => void;
  onToggleFollow: () => void;
}

/** Deterministic circle color per creator (alternates brand tints). */
function avatarTint(id: string): 'primary' | 'ai' {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return (h & 1) === 0 ? 'primary' : 'ai';
}

export function CreatorBadges({ badges }: { badges: CreatorBadge[] }) {
  const theme = useTheme();
  if (badges.length === 0) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {badges.map((b) => (
        <View
          key={b.id}
          style={{ backgroundColor: theme.surfaceMuted, borderColor: theme.border, borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 }}
        >
          <AppText style={{ color: theme.primaryText, ...typeScale.overline,}}>{creatorBadgeLabel(b)}</AppText>
        </View>
      ))}
    </View>
  );
}

export default function CreatorCard({ creator, followBusy = false, onPress, onToggleFollow }: CreatorCardProps) {
  const theme = useTheme();
  const tint = avatarTint(creator.id);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${creator.displayName} — ${t('community.viewProfile')}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 16,
        borderRadius: 14,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
      }}
    >
      {creator.avatarUrl ? (
        <Image
          source={{ uri: creator.avatarUrl }}
          accessibilityLabel={creator.displayName}
          style={{ width: 48, height: 48, borderRadius: 24 }}
        />
      ) : (
        <View
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: tint === 'primary' ? theme.primarySoft : theme.aiSoft,
          }}
        >
          <AppText style={{ color: tint === 'primary' ? theme.primaryText : theme.ai, ...typeScale.liveSubtitle,}}>
            {creator.displayName.slice(0, 1).toUpperCase() || '?'}
          </AppText>
        </View>
      )}

      <View style={{ flex: 1, gap: 4 }}>
        <AppText style={{ color: theme.text, ...typeScale.titleM }} numberOfLines={1}>
          {creator.displayName}
        </AppText>
        <CreatorBadges badges={creator.badges} />
        <AppText style={{ color: theme.textSecondary, ...typeScale.caption }}>{t('community.cookedTimes', { count: creator.cookedCount })}</AppText>
      </View>

      <Pressable
        onPress={onToggleFollow}
        disabled={followBusy}
        accessibilityRole="button"
        accessibilityLabel={creator.isFollowing ? t('community.following') : t('community.follow')}
        style={{
          paddingHorizontal: 16,
          paddingVertical: 8,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: creator.isFollowing ? theme.border : theme.primary,
          backgroundColor: creator.isFollowing ? theme.surfaceMuted : theme.primary,
          opacity: followBusy ? 0.5 : 1,
        }}
      >
        <AppText style={{ ...typeScale.bodyStrong,color: creator.isFollowing ? theme.textSecondary : theme.onPrimary }}>
          {creator.isFollowing ? t('community.following') : t('community.follow')}
        </AppText>
      </Pressable>
    </Pressable>
  );
}
