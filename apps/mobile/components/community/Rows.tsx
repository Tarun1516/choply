// The list pieces the community's full pages share: a titled block, a
// destination row, and a person with their role.
import React from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '@/components/AppText';
import Icon, { type IconName } from '@/components/Icon';
import ProfileAvatar from '@/components/ProfileAvatar';
import { Meta } from '@/components/ui';
import MotionPressable from '@/lib/motion/MotionPressable';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';

export function Block({ title, count, children }: { title?: string; count?: number; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.block}>
      {title ? (
        <View style={styles.blockHead}>
          <AppText variant="titleMedium" accessibilityRole="header" style={{ flex: 1 }}>{title}</AppText>
          {typeof count === 'number' ? (
            <AppText tabular style={[typeScale.caption, { color: theme.textSecondary }]}>{count}</AppText>
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function NavRow({ icon, label, meta, onPress }: {
  icon: IconName; label: string; meta?: string; onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <MotionPressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={[label, meta].filter(Boolean).join(', ')}
      style={[styles.row, { borderBottomColor: theme.border }]}
    >
      <Icon name={icon} size={18} color={theme.textSecondary} />
      <AppText style={[typeScale.body, { color: theme.text, flex: 1 }]} numberOfLines={1}>{label}</AppText>
      {meta ? <Meta numberOfLines={1}>{meta}</Meta> : null}
      <Icon name="chevron-right" size={14} color={theme.textSecondary} />
    </MotionPressable>
  );
}

export function PersonRow({ name, avatarUrl, meta }: { name: string; avatarUrl: string | null; meta?: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderBottomColor: theme.border }]}>
      <ProfileAvatar uri={avatarUrl} name={name} size={32} />
      <AppText variant="captionStrong" numberOfLines={1} style={{ flex: 1 }}>{name}</AppText>
      {meta ? <Meta>{meta}</Meta> : null}
    </View>
  );
}

/** The square initial that stands for a community. */
export function CommunityTile({ name, size = 52 }: { name: string; size?: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.tile, { width: size, height: size, backgroundColor: theme.ink }]}>
      <AppText style={[size >= 48 ? typeScale.title : typeScale.captionStrong, { color: theme.onInverseSurface }]}>
        {name.slice(0, 1).toUpperCase()}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingTop: spacing[4], gap: spacing[1] },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 48, paddingVertical: spacing[1], borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tile: { borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
});
