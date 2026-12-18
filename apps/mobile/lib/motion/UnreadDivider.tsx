// UnreadDivider — the "New messages" rule that Slack draws where you left off.
//
// A rule on both sides with the words in the middle, in the action colour so
// it reads as a marker rather than as another hairline. It is a static marker,
// not an entrance: Reduce Motion changes nothing about it, and it carries no
// animation of its own (the list row it sits in owns that).
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from '@/components/AppText';

export default function UnreadDivider({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View
      style={styles.row}
      accessibilityRole="header"
      accessibilityLabel={label}
    >
      <View style={[styles.rule, { backgroundColor: theme.primary }]} />
      <AppText style={[typeScale.captionStrong, { color: theme.primaryText }]}>{label}</AppText>
      <View style={[styles.rule, { backgroundColor: theme.primary }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingVertical: spacing[2] },
  rule: { flex: 1, height: StyleSheet.hairlineWidth },
});
