import React from 'react';
import { View, StyleSheet, Image } from 'react-native';
import Icon from './Icon';
import AppText from './AppText';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { typeScale } from '@/lib/theme/type';
import Button from './Button';

interface EmptyStateProps {
  title: string;
  body?: string;
  icon?: React.ComponentProps<typeof import('./Icon').default>['name'];
  /** Optional illustration above the title (legacy screens pass one). */
  image?: React.ComponentProps<typeof Image>['source'];
  actionLabel?: string;
  onAction?: () => void;
}

export default function EmptyState({ title, body, icon = 'chef-hat', image, actionLabel, onAction }: EmptyStateProps) {
  const theme = useTheme();
  return (
    <View style={styles.container}>
      {image ? (
        <Image source={image} style={styles.image} resizeMode="cover" accessibilityIgnoresInvertColors />
      ) : (
        <View style={[styles.mark, { backgroundColor: theme.inkSoft }]}>
          <Icon name={icon} size={26} color={theme.primary} />
        </View>
      )}
      <AppText variant="title" style={[typeScale.title, styles.title]}>{title}</AppText>
      {body ? <AppText variant="body" tone="secondary" style={styles.body}>{body}</AppText> : null}
      {actionLabel && onAction ? <Button label={actionLabel} onPress={onAction} small /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingVertical: 32, alignItems: 'center', gap: 12 },
  mark: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  image: { width: 220, height: 150, borderRadius: 14 },
  title: { textAlign: 'center' },
  body: { textAlign: 'center', maxWidth: 300 },
});
