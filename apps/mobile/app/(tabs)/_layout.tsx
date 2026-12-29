import React, { useState } from 'react';
import { View, Pressable, StyleSheet, Modal } from 'react-native';
import { Tabs, router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg from 'react-native-svg';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { useLayout } from '@/lib/theme/layout';
import { radius, spacing } from '@/lib/theme/tokens';
import { elevation } from '@/lib/theme/surfaces';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';
import MotionPressable from '@/lib/motion/MotionPressable';
import { DOCK_TABS, DOCK_VIEWBOX, DockGlyphPaths } from '@/components/DockGlyphs';

/**
 * The dock: a square plate with a hard shadow, carrying the five glyphs from
 * `iPhone 17.svg`. `DockGlyphs` holds those exact paths; rendering them in the
 * dock's viewBox puts each glyph where the file puts it. The live tab sits on
 * the sidebar-accent block; the centre add action is a red block.
 */
const SLOTS = [
  { key: 'home', label: 'Home', glyph: 0 },
  { key: 'library', label: 'Saved', glyph: 1 },
  null, // the centre glyph: the add action
  { key: 'pantry', label: 'Pantry', glyph: 3 },
  { key: 'community', label: 'Feed', glyph: 4 },
] as const;

// The SVG's pill: 340 x 60, radius 30 (= pill), five glyph slots.
const DOCK_HEIGHT = 60;
/** Side of the square behind the live tab and the add action. */
const BLOCK = 44;
/** The pill's left edge in the artwork, used to place the tap targets. */
const PILL_X = DOCK_VIEWBOX.x;

export function FloatingDock() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  // The pill is the artwork at 1:1 on a 390pt phone and shrinks on anything
  // narrower. The glyphs scale with it (the Svg fills the pill), so the tap
  // targets must scale too — placing them at the artwork's raw dp put every
  // tab a few points off its glyph on a 320pt device.
  const layout = useLayout();
  const pillWidth = layout.dockWidth;
  const dockScale = pillWidth / DOCK_VIEWBOX.width;
  const tapWidth = Math.max(44, 68 * dockScale);
  const [sheetOpen, setSheetOpen] = useState(false);

  const active = SLOTS.findIndex((s) => {
    if (!s) return false;
    if (s.key === 'home') return pathname === '/home' || pathname === '/(tabs)/home' || pathname === '/';
    return pathname === `/${s.key}` || pathname === `/(tabs)/${s.key}`;
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.dockWrapper, { bottom: Math.max(insets.bottom, 12) + 2 }]}
    >
      <View
        style={[
          styles.dockPill,
          { width: pillWidth, borderColor: theme.border, backgroundColor: theme.sidebar },
          elevation(2, theme, theme.mode),
        ]}
      >
        <View style={styles.dockBlur}>
          {/* Blocks behind the live tab and the add action. */}
          {SLOTS.map((slot, i) => {
            const tab = DOCK_TABS[i];
            const fill = i === 2 ? theme.primary : i === active ? theme.sidebarAccent : null;
            if (!tab || !fill) return null;
            const left = (tab.centreX - PILL_X) * dockScale - BLOCK / 2 - 1;
            return (
              <View
                key={slot?.key ?? 'action'}
                pointerEvents="none"
                style={[styles.block, { left, backgroundColor: fill }]}
              />
            );
          })}
          {/* The five glyphs, verbatim, in the artwork's coordinate space. */}
          {/* Wrapped so the glyphs paint above the positioned blocks on web. */}
          <View pointerEvents="none">
          <Svg
            width="100%"
            height={DOCK_HEIGHT}
            viewBox={`${DOCK_VIEWBOX.x} ${DOCK_VIEWBOX.y} ${DOCK_VIEWBOX.width} ${DOCK_VIEWBOX.height}`}
            pointerEvents="none"
          >
            {DOCK_TABS.map((tab, i) => {
              const tint = i === 2 ? theme.onPrimary : i === active ? theme.sidebarAccentText : theme.sidebarText;
              return <DockGlyphPaths key={tab.name} tab={tab} color={tint} />;
            })}
          </Svg>
          </View>

          {/* Tap targets sit on the glyph centres the artwork defines, so the
              hit area never drifts away from the drawing. */}
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            {SLOTS.map((slot, i) => {
              const tab = DOCK_TABS[i];
              if (!tab) return null;
              const left = (tab.centreX - PILL_X) * dockScale - tapWidth / 2;
              if (!slot) {
                return (
                  <Pressable
                    key="action"
                    onPress={() => { haptics.impact(); setSheetOpen(true); }}
                    accessibilityRole="button"
                    accessibilityLabel="Add recipe or start a session"
                    style={[styles.tapTarget, { left, top: 0, width: tapWidth }]}
                  />
                );
              }
              const selected = i === active;
              return (
                <Pressable
                  key={slot.key}
                  onPress={() => {
                    if (selected) return;
                    haptics.selection();
                    router.navigate(`/(tabs)/${slot.key}` as never);
                  }}
                  accessibilityRole="tab"
                  accessibilityLabel={slot.label}
                  accessibilityState={{ selected }}
                  style={[styles.tapTarget, { left, top: 0, width: tapWidth }]}
                />
              );
            })}
          </View>
        </View>
      </View>

      <ActionSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </View>
  );
}

/** The add sheet: two choices, side by side, equal width.
 *
 *  They used to be two full-width rows stacked with the header between them,
 *  which read as a menu rather than a choice. Two columns put the pair in one
 *  glance — the same reason a camera app puts "Photo" and "Video" next to each
 *  other. */
function ActionSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const theme = useTheme();
  const options = [
    {
      icon: 'book-open' as const,
      title: 'Add recipe',
      body: 'Import a link, record a voice note, or write your own',
      href: '/recipe/edit',
      tint: theme.primary,
      ink: theme.onPrimary,
    },
    {
      icon: 'chef-hat' as const,
      title: 'Start session',
      body: 'Cook hands-free with voice and step guidance',
      href: '/partner/setup',
      tint: theme.secondary,
      ink: theme.onSecondary,
    },
  ];

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.sheetBackdrop, { backgroundColor: theme.overlay }]} onPress={onClose} accessibilityLabel="Close action sheet">
        <Pressable
          style={[
            styles.sheet,
            { backgroundColor: theme.popover, borderColor: theme.border },
            elevation(3, theme, theme.mode),
          ]}
          onPress={(e) => e.stopPropagation()}
          accessibilityViewIsModal
        >
          <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
          <View style={styles.sheetHead}>
            <AppText variant="title">What&rsquo;s cooking?</AppText>
            <AppText tone="secondary" variant="caption">Add something new, or cook with a partner.</AppText>
          </View>

          <View style={styles.sheetRow}>
            {options.map((opt) => (
              <MotionPressable
                key={opt.title}
                onPress={() => { haptics.selection(); onClose(); router.push(opt.href as never); }}
                accessibilityRole="button"
                accessibilityLabel={opt.title}
                style={[
                  styles.sheetOption,
                  { borderColor: theme.border, backgroundColor: theme.bg },
                  elevation(1, theme, theme.mode),
                ]}
              >
                <View style={[styles.sheetIcon, { backgroundColor: opt.tint }]}>
                  <Icon name={opt.icon} size={22} color={opt.ink} />
                </View>
                <AppText variant="titleMedium" style={styles.sheetOptionTitle}>{opt.title}</AppText>
                <AppText tone="secondary" variant="caption" style={styles.sheetOptionBody} numberOfLines={2}>
                  {opt.body}
                </AppText>
              </MotionPressable>
            ))}
          </View>

          <MotionPressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cancel" style={styles.sheetCancel}>
            <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>Cancel</AppText>
          </MotionPressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: { display: 'none' }, // Using persistent floating dock
      }}
      tabBar={() => null}
    >
      <Tabs.Screen name="home" options={{ title: 'Home' }} />
      <Tabs.Screen name="library" options={{ title: 'Library' }} />
      <Tabs.Screen name="pantry" options={{ title: 'Pantry' }} />
      <Tabs.Screen name="community" options={{ title: 'Community' }} />
      <Tabs.Screen name="calendar" options={{ title: 'Calendar' }} />
      <Tabs.Screen name="ai" options={{ title: 'AI' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  dockWrapper: {
    position: 'absolute', left: 0, right: 0,
    alignItems: 'center', justifyContent: 'center', zIndex: 999,
  },
  dockPill: {
    // 340 is the reference geometry; `layout.dockWidth` caps it to the viewport
    // so the outer tabs survive on a 320pt device.
    height: DOCK_HEIGHT,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  dockBlur: { width: '100%', height: '100%', justifyContent: 'center' },
  tapTarget: { position: 'absolute', height: DOCK_HEIGHT },
  block: { position: 'absolute', top: (DOCK_HEIGHT - BLOCK) / 2 - 1, width: BLOCK, height: BLOCK },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  sheetHead: { gap: 2 },
  sheetHandle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 0, marginBottom: spacing[2] },
  sheetRow: { flexDirection: 'row', alignItems: 'stretch', gap: spacing[3] },
  sheetOption: {
    flex: 1, alignItems: 'center', justifyContent: 'flex-start',
    gap: spacing[1], paddingVertical: spacing[4], paddingHorizontal: spacing[3],
    minHeight: 132, borderRadius: radius.card, borderWidth: 1,
  },
  sheetOptionTitle: { textAlign: 'center', marginTop: spacing[1] },
  sheetOptionBody: { textAlign: 'center' },
  sheetIcon: { width: 40, height: 40, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  sheetCancel: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
});
