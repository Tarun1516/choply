import React from 'react';
import {
  View, Pressable, ScrollView, StyleSheet,
  type ViewProps, type ScrollViewProps, type StyleProp, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { gradientDirections, gradients } from '@/lib/theme/surfaces';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { radius, spacing } from '@/lib/theme/tokens';
import { typeScale } from '@/lib/theme/type';
import { useLayout } from '@/lib/theme/layout';
import AppText from './AppText';
import Icon from './Icon';
import { haptics } from '@/lib/haptics';
import MotionPressable from '@/lib/motion/MotionPressable';
import { translateLiteral } from '@/lib/i18n';


/** The floating dock's height (app/(tabs)/_layout.tsx DOCK_HEIGHT). */
const DOCK_PILL_HEIGHT = 60;
/** Breathing room between the dock's top edge and the last control. */
const DOCK_GAP = 16;
/** Space a scrolling screen must leave at the bottom so nothing lands behind
 *  the dock pill. Mirrors the dock's own placement: bottom = max(inset, 12) + 2. */
function dockClearance(bottomInset: number): number {
  return DOCK_PILL_HEIGHT + Math.max(bottomInset, 12) + 2 + DOCK_GAP;
}

/** Screen scaffold: themed background, 16pt gutters, safe-area and dock clearance.
 *
 *  `topInset` — pass `false` when a `<ChoplyTopBar />` is the first child.
 *  The top bar pads the status bar itself; padding here as well pushed every
 *  chrome screen ~44–47pt down on a notched device. */
export function Screen({
  children, scroll = true, contentStyle, style, topInset = true, ...props
}: ViewProps & { scroll?: boolean; contentStyle?: StyleProp<ViewStyle>; topInset?: boolean } & ScrollViewProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const layout = useLayout();
  const inner = (
    <View
      style={[
        styles.screenInner,
        {
          paddingTop: topInset ? Math.max(insets.top, 12) : 0,
          paddingHorizontal: layout.gutter,
          // On a tablet the plate stops widening and centres; the page keeps
          // its phone proportions instead of stretching to the bezel.
          maxWidth: layout.contentMax,
          alignSelf: 'center',
          width: '100%',
        },
        contentStyle,
      ]}
    >
      {children}
      {/* Only the scrolling scaffold owns dock clearance. A scroll={false}
          screen manages its own bottom inset (e.g. the AI composer), and a
          hard-coded 92pt spacer here pushed its input below the fold.
          The height is derived from the dock's real geometry, not a guess:
          the pill is 60pt tall and floats at `max(inset, 12) + 2` from the
          bottom, so a fixed 92 left the last control (Settings' sign-out)
          half-hidden behind it on phones with a home indicator. */}
      {scroll ? <View style={{ height: dockClearance(insets.bottom) }} /> : null}
    </View>
  );
  // The wash sits behind the scroll, not inside it, so it stays put while the
  // content moves — a gradient that scrolls with the page reads as a band.
  const wash = (
    <LinearGradient
      colors={gradients(theme, theme.mode).page}
      {...gradientDirections.toBottom}
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
    />
  );
  if (!scroll) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.bg }, style]} {...props}>
        {wash}
        {/* Non-scrolling screens must still fill the viewport: `inner` is
            content-sized by default so a chat composer with flex:1 gets real
            height instead of collapsing to its content and falling under the
            floating dock. */}
        <View style={styles.fill}>{inner}</View>
      </View>
    );
  }
  return (
    <View style={[styles.screen, { backgroundColor: theme.bg }, style]}>
      {wash}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        {...props}
      >
        {inner}
      </ScrollView>
    </View>
  );
}

/** Section heading with an optional action on the right.
 *
 *  The action is a small filled button in the action hue with a white label
 *  and a plus glyph, not a bare text link: "New" as plain words read as a
 *  caption, and the same shape now appears everywhere a section can gain an
 *  item (channels, direct messages, groups, folders). */
export function SectionHeader({ title, action, onAction }: {
  title: string; action?: string; onAction?: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <AppText style={[typeScale.titleMedium, { color: theme.text }]}>{translateLiteral(title)}</AppText>
      {action && onAction ? (
        <MotionPressable
          onPress={() => { haptics.selection(); onAction(); }}
          accessibilityRole="button"
          accessibilityLabel={translateLiteral(action)}
          hitSlop={8}
          scale={0.96}
          style={[styles.sectionAction, { backgroundColor: theme.primary }]}
        >
          <Icon name="plus" size={14} color={theme.onPrimary} />
          <AppText style={[typeScale.captionStrong, { color: theme.onFilled }]}>{translateLiteral(action)}</AppText>
        </MotionPressable>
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
      accessibilityLabel={translateLiteral(label)}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: bg, opacity: pressed ? 0.72 : 1 }]}
    >
      <Icon name={name} size={size} color={color} />
    </Pressable>
  );
}

/**
 * Status pill: icon + label, never colour alone — which in a monochrome system
 * is the only way state can be read at all.
 *
 * Severity therefore maps to *value*, in the one order that stays honest
 * without hue:
 *   ok      quiet grey fill       — the default state, not worth ink
 *   neutral absent/unknown        — an outline, because nothing is asserted
 *   warn    tinted fill + rule    — raises its hand without shouting
 *   bad     filled ink, white ink — the loudest thing a row can wear
 *   ai      soft wash             — carries the `sparkles`/`brain` glyph
 */
export function StatusPill({ icon, label, tone = 'neutral' }: {
  icon: React.ComponentProps<typeof Icon>['name'];
  label: string;
  tone?: 'neutral' | 'ok' | 'warn' | 'bad' | 'ai';
}) {
  const theme = useTheme();
  const map = {
    neutral: { bg: 'transparent', color: theme.textSecondary, rule: theme.border },
    ok: { bg: theme.surfaceMuted, color: theme.text, rule: 'transparent' },
    warn: { bg: theme.inkSoft, color: theme.text, rule: theme.inkBorder },
    bad: { bg: theme.ink, color: theme.onInverseSurface, rule: 'transparent' },
    ai: { bg: theme.aiSoft, color: theme.text, rule: 'transparent' },
  } as const;
  const t = map[tone];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg, borderColor: t.rule, borderWidth: tone === 'neutral' || tone === 'warn' ? 1 : 0 }]}>
      <Icon name={icon} size={12} color={t.color} />
      <AppText style={[typeScale.captionStrong, { color: t.color }]}>{translateLiteral(label)}</AppText>
    </View>
  );
}

/** One-line caption with muted role. */
export function Meta({ children, tabular = false, numberOfLines }: {
  children: React.ReactNode;
  tabular?: boolean;
  /** Long account emails must truncate instead of widening the row. */
  numberOfLines?: number;
}) {
  const theme = useTheme();
  return (
    <AppText
      numberOfLines={numberOfLines}
      style={[typeScale.caption, { color: theme.textSecondary }, tabular && { fontVariant: ['tabular-nums'] }]}
    >
      {typeof children === 'string' ? translateLiteral(children) : children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  /** Non-scrolling scaffold: fills the viewport so a flex:1 child (chat list,
   *  editor body) gets real height. */
  fill: { flex: 1 },
  scrollContent: { flexGrow: 1 },
  screenInner: { paddingHorizontal: spacing[4], gap: spacing[6] },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    minHeight: 44, gap: spacing[3],
  },
  sectionAction: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[1],
    minHeight: 32, paddingHorizontal: spacing[3],
    borderRadius: radius.pill,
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
