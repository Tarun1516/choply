import React from 'react';
import {
  View, Pressable, ScrollView, StyleSheet,
  type ViewProps, type ScrollViewProps, type StyleProp, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import AppText from './AppText';
import Icon from './Icon';
import { haptics } from '@/lib/haptics';

/** Screen scaffold: themed background, 16pt gutters, safe-area and dock clearance. */
export function Screen({
  children, scroll = true, contentStyle, style, ...props
}: ViewProps & { scroll?: boolean; contentStyle?: StyleProp<ViewStyle> } & ScrollViewProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const inner = (
    <View style={[styles.screenInner, { paddingTop: Math.max(insets.top, 12) }, contentStyle]}>
      {children}
      <View style={{ height: 92 }} />
    </View>
  );
  if (!scroll) {
    return <View style={[styles.screen, { backgroundColor: theme.bg }, style]} {...props}>{inner}</View>;
  }
  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      {...props}
    >
      {inner}
    </ScrollView>
  );
}

/** Section heading with optional text action on the right. */
export function SectionHeader({ title, action, onAction }: {
  title: string; action?: string; onAction?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{title}</AppText>
      {action && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button" accessibilityLabel={action} hitSlop={8}>
          <AppText style={[typeScale.captionStrong, { color: theme.primary }]}>{action}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 44pt icon button with theme-aware tonal surface. */
export function IconButton({ name, label, onPress, tone = 'quiet', size = 20 }: {
  name: React.ComponentProps<typeof Icon>['name'];
  label: string;
  onPress: () => void;
  tone?: 'quiet' | 'ink' | 'ai' | 'action';
  size?: number;
}) {
  const theme = useTheme();
  const bg = tone === 'ink' ? theme.ink : tone === 'ai' ? theme.aiSoft : tone === 'action' ? theme.primarySoft : theme.surfaceMuted;
  const color = tone === 'ink' ? theme.onInverseSurface : tone === 'ai' ? theme.ai : tone === 'action' ? theme.primaryText : theme.textSecondary;
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: bg, opacity: pressed ? 0.72 : 1 }]}
    >
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

/** Status pill: icon + label, never color alone. */
export function StatusPill({ icon, label, tone = 'neutral' }: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'ai';
}) {
  const theme = useTheme();
  const map = {
    neutral: [theme.surfaceMuted, theme.textSecondary],
    ok: [theme.successSoft, theme.success],
    warn: [theme.warningSoft, theme.warning],
    bad: [theme.errorSoft, theme.error],
    ai: [theme.aiSoft, theme.ai],
  } as const;
  const [bg, color] = map[tone];
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Icon name={icon} size={12} color={color} />
      <AppText style={[typeScale.captionStrong, { color }]}>{label}</AppText>
    </View>
  );
}

/** One-line caption with muted role. */
export function Meta({ children, tabular = false }: { children: React.ReactNode; tabular?: boolean }) {
  const theme = useTheme();
  return (
    <AppText style={[typeScale.caption, { color: theme.textSecondary }, tabular && { fontVariant: ['tabular-nums'] }]}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  screenInner: { paddingHorizontal: spacing[4], gap: spacing[6] },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 32, gap: spacing[3],
  },
  iconButton: {
    width: 44, height: 44, borderRadius: radius.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  pill: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[2], paddingVertical: spacing[1],
    borderRadius: radius.pill, alignSelf: 'flex-start',
  },
});
