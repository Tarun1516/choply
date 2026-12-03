import React from 'react';
import { View, StyleSheet } from 'react-native';
import AppText from './AppText';
import Button from './Button';
import Icon from './Icon';
import Card from './Card';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius } from '@/lib/theme/tokens';

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const theme = useTheme();
  return (
    <Card>
      <View style={styles.row}>
        <View style={[styles.mark, { backgroundColor: theme.errorSoft }]}>
          <Icon name="triangle-alert" size={20} color={theme.error} />
        </View>
        <View style={styles.copy}>
          <AppText variant="titleMedium">Could not load</AppText>
          <AppText tone="secondary" variant="caption">{message}</AppText>
        </View>
        <Button label="Retry" variant="outline" small onPress={onRetry} />
      </View>
    </Card>
  );
}

export function LoadingLine({ label = 'Loading…' }: { label?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.loading}>
      <AppText tone="secondary" variant="caption">{label}</AppText>
      <View style={[styles.skeleton, { backgroundColor: theme.surfaceMuted }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  copy: { flex: 1, gap: 4 },
  loading: { gap: 8, paddingVertical: 12 },
  skeleton: { height: 72, borderRadius: radius.card },
});
