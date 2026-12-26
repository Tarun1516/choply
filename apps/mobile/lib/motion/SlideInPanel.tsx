// SlideInPanel — a panel that slides in from an edge and dims the page behind
// it, the way Discord's server drawer moves on a phone.
//
// Why not expo-router's Drawer: it needs react-native-gesture-handler, which
// this build does not carry, and it is a LAYOUT (the navigation tree lives
// inside the drawer) rather than a component. The drawer this app needs is an
// overlay over a page that is already routed, so it is built here from
// Reanimated (already a dependency for every press spring) and plain Views.
//
// Motion:
//   • open  — the panel springs in from the edge (no overshoot: a drawer that
//     bounces past its edge reads as broken), the scrim fades up with it
//   • close — a short, eased exit, faster than the entrance: leaving should
//     feel instant, arriving should feel placed
//   • Reduce Motion is honoured: final position and opacity, no travel
//   • the panel is `accessibilityViewIsModal`, so a screen reader stays inside
//     it while it is open
//   • content is unmounted when closed, so a drawer holding a list costs
//     nothing until it is opened
import React, { useEffect, useState } from 'react';
import {
  Modal, Pressable, StyleSheet, useWindowDimensions, View,
} from 'react-native';
import Animated, {
  Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useAccessibilityPrefs } from '@/lib/theme/useAccessibilityPrefs';
import { t } from '@/lib/i18n';

export interface SlideInPanelProps {
  visible: boolean;
  onClose: () => void;
  /** Which edge the panel enters from. Default 'left'. */
  side?: 'left' | 'right';
  /** Panel width in dp; defaults to the viewport minus a 56dp page sliver. */
  width?: number;
  children: React.ReactNode;
}

const CLOSE_MS = 180;
// A grounded spring: stiff enough to settle quickly, high damping so it never
// overshoots the edge.
const OPEN_SPRING = { damping: 22, stiffness: 260, mass: 0.9 } as const;
const CLOSE_EASE = Easing.in(Easing.cubic);

export default function SlideInPanel({ visible, onClose, side = 'left', width, children }: SlideInPanelProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: vw } = useWindowDimensions();
  const { reduceMotion } = useAccessibilityPrefs();
  const panelWidth = width ?? Math.min(vw - 56, 340);
  // Kept mounted through the closing animation so the panel can slide out
  // instead of vanishing on the frame `visible` turns false.
  const [mounted, setMounted] = useState(visible);
  const progress = useSharedValue(0);
  const dir = side === 'left' ? 1 : -1;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      progress.value = reduceMotion ? 1 : withSpring(1, OPEN_SPRING);
    } else if (mounted) {
      if (reduceMotion) {
        progress.value = 0;
        setMounted(false);
        return;
      }
      progress.value = withTiming(0, { duration: CLOSE_MS, easing: CLOSE_EASE });
      const timer = setTimeout(() => setMounted(false), CLOSE_MS);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [visible, reduceMotion, mounted, progress]);

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dir * (1 - progress.value) * panelWidth }],
  }));
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  if (!mounted) return null;

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, scrimStyle]}>
          <Pressable
            style={[styles.fill, { backgroundColor: theme.overlay }]}
            onPress={onClose}
            accessibilityLabel={t('common.close')}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[
            styles.panel,
            panelStyle,
            {
              width: panelWidth,
              [side]: 0,
              paddingTop: Math.max(insets.top, 12),
              paddingBottom: Math.max(insets.bottom, 12),
              backgroundColor: theme.surface,
              borderColor: theme.border,
              // The rule is on the side facing the page, whichever edge the
              // panel entered from.
              borderRightWidth: side === 'left' ? StyleSheet.hairlineWidth : 0,
              borderLeftWidth: side === 'right' ? StyleSheet.hairlineWidth : 0,
            },
          ]}
        >
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
});
