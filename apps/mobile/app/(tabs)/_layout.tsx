import React, { useState } from 'react';
import { View, Pressable, StyleSheet, Modal, Dimensions } from 'react-native';
import { Tabs, router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import {
  SvgHomeTab,
  SvgSavedTab,
  SvgAddTab,
  SvgShoppingBagTab,
  SvgCommunityTab,
} from '@/components/SvgIcons';
import { haptics } from '@/lib/haptics';
import { useTheme } from '@/lib/theme/ThemeProvider';
import { palette, radius, spacing } from '@/lib/theme/tokens';
import AppText from '@/components/AppText';
import Icon from '@/components/Icon';

export function FloatingDock() {
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const isDark = theme.mode === 'dark';
  const [sheetOpen, setSheetOpen] = useState(false);

  const isHome = pathname === '/home' || pathname === '/(tabs)/home' || pathname === '/';
  const isLibrary = pathname === '/library' || pathname === '/(tabs)/library';
  const isPantry = pathname === '/pantry' || pathname === '/(tabs)/pantry';
  const isCommunity = pathname === '/community' || pathname === '/(tabs)/community';

  const activeColor = palette.ink;
  const inactiveColor = isDark ? 'rgba(243,235,225,0.42)' : 'rgba(23, 2, 73, 0.36)';

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockWrapper,
        { bottom: Math.max(insets.bottom, 12) + 6 },
      ]}
    >
      {/* 340 x 60 floating glass pill (rx 30) from iPhone 17.svg */}
      <View
        style={[
          styles.dockPill,
          {
            backgroundColor: theme.glassFill,
            borderColor: theme.glassBorder,
            shadowColor: theme.shadow,
          },
        ]}
      >
        <BlurView intensity={isDark ? 40 : 24} tint={isDark ? 'dark' : 'light'} style={styles.dockBlur}>
          <View style={styles.dockInner}>
            {/* 1. Home Tab */}
            <Pressable
              onPress={() => {
                haptics.selection();
                router.navigate('/(tabs)/home');
              }}
              accessibilityRole="button"
              accessibilityLabel="Home"
              accessibilityState={{ selected: isHome }}
              style={({ pressed }) => [styles.tabButton, pressed && styles.tabPressed]}
            >
              <SvgHomeTab
                size={24}
                color={isHome ? activeColor : inactiveColor}
              />
            </Pressable>

            {/* 2. Saved / Library Tab */}
            <Pressable
              onPress={() => {
                haptics.selection();
                router.navigate('/(tabs)/library');
              }}
              accessibilityRole="button"
              accessibilityLabel="Saved Recipes"
              accessibilityState={{ selected: isLibrary }}
              style={({ pressed }) => [styles.tabButton, pressed && styles.tabPressed]}
            >
              <SvgSavedTab
                size={24}
                color={isLibrary ? activeColor : inactiveColor}
              />
            </Pressable>

            {/* 3. Center Add Action (+) Tab */}
            <Pressable
              onPress={() => { haptics.impact(); setSheetOpen(true); }}
              accessibilityRole="button"
              accessibilityLabel="Add recipe or start a session"
              style={({ pressed }) => [styles.tabButton, styles.addButton, pressed && styles.tabPressed]}
            >
              <SvgAddTab size={32} color={activeColor} />
            </Pressable>

            {/* 4. Pantry / Shopping Tab */}
            <Pressable
              onPress={() => {
                haptics.selection();
                router.navigate('/(tabs)/pantry');
              }}
              accessibilityRole="button"
              accessibilityLabel="Pantry and Shopping"
              accessibilityState={{ selected: isPantry }}
              style={({ pressed }) => [styles.tabButton, pressed && styles.tabPressed]}
            >
              <SvgShoppingBagTab
                size={24}
                color={isPantry ? activeColor : inactiveColor}
              />
            </Pressable>

            {/* 5. Community Tab */}
            <Pressable
              onPress={() => {
                haptics.selection();
                router.navigate('/(tabs)/community');
              }}
              accessibilityRole="button"
              accessibilityLabel="Community"
              accessibilityState={{ selected: isCommunity }}
              style={({ pressed }) => [styles.tabButton, pressed && styles.tabPressed]}
            >
              <SvgCommunityTab
                size={24}
                color={isCommunity ? activeColor : inactiveColor}
              />
            </Pressable>
          </View>
        </BlurView>
      </View>

      <Modal
        visible={sheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSheetOpen(false)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheetOpen(false)} accessibilityLabel="Close action sheet">
          <Pressable
            style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border, height: Math.round(Dimensions.get('window').height * 0.5) }]}
            onPress={(e) => e.stopPropagation()}
            accessibilityViewIsModal
          >
            <View style={[styles.sheetHandle, { backgroundColor: theme.border }]} />
            <AppText variant="title">What would you like to do?</AppText>
            <AppText tone="secondary">Add something new, or start cooking with a partner.</AppText>

            <Pressable
              onPress={() => { haptics.selection(); setSheetOpen(false); router.push('/recipe/edit'); }}
              accessibilityRole="button"
              accessibilityLabel="Add recipe"
              style={[styles.sheetOption, { borderColor: theme.border }]}
            >
              <View style={[styles.sheetIcon, { backgroundColor: theme.inkSoft }]}>
                <Icon name="book-open" size={20} color={theme.primary} />
              </View>
              <View style={styles.sheetOptionCopy}>
                <AppText variant="titleMedium">Add recipe</AppText>
                <AppText tone="secondary" variant="caption">Import a link, use a voice note, or write your own</AppText>
              </View>
              <Icon name="chevron-right" size={18} color={theme.textSecondary} />
            </Pressable>

            <Pressable
              onPress={() => { haptics.selection(); setSheetOpen(false); router.push('/partner/setup'); }}
              accessibilityRole="button"
              accessibilityLabel="Start session"
              style={[styles.sheetOption, { borderColor: theme.border }]}
            >
              <View style={[styles.sheetIcon, { backgroundColor: theme.secondarySoft }]}>
                <Icon name="chef-hat" size={20} color={theme.secondaryText} />
              </View>
              <View style={styles.sheetOptionCopy}>
                <AppText variant="titleMedium">Start session</AppText>
                <AppText tone="secondary" variant="caption">Cook hands-free with voice and step guidance</AppText>
              </View>
              <Icon name="chevron-right" size={18} color={theme.textSecondary} />
            </Pressable>

            <Pressable
              onPress={() => setSheetOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              style={styles.sheetCancel}
            >
              <AppText style={{ color: theme.textSecondary, fontWeight: '600' }}>Cancel</AppText>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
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
    width: 340,
    height: 60,
    borderRadius: 30,
    overflow: 'hidden',
    borderWidth: 1,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 4,
  },
  dockBlur: { width: '100%', height: '100%', justifyContent: 'center' },
  dockInner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    paddingHorizontal: 8, height: '100%',
  },
  tabButton: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center' },
  addButton: { alignItems: 'center', justifyContent: 'center' },
  tabPressed: { opacity: 0.6, transform: [{ scale: 0.94 }] },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(20,15,10,0.48)' },
  sheet: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderBottomWidth: 0,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
    gap: spacing[3],
  },
  sheetHandle: {
    alignSelf: 'center', width: 36, height: 4, borderRadius: 2,
    marginBottom: spacing[2],
  },
  sheetOption: {
    flexDirection: 'row', alignItems: 'center', gap: spacing[3],
    minHeight: 76, padding: spacing[3], borderRadius: radius.card, borderWidth: 1,
  },
  sheetIcon: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  sheetOptionCopy: { flex: 1, gap: 4 },
  sheetCancel: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
});

